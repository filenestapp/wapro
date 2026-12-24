// Run with node --test tests/publicConfigChanges.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ChangedMeanwhile, ItemRefused, TitleTaken, accessOf, addItem, readConfig, replaceAccess, replaceItem, replaceList, sameValue, saveChange,
} from '../src/pages/publicConfigChanges.ts';

/** MySQL gives the keys of an object back by length, then by letter. */
const stored = value => {
  if (Array.isArray(value)) return value.map(stored);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([key, entry]) => [key, stored(entry)]));
};
const store = (config = {}) => ({
  config,
  writes: 0,
  async getTenantPublicConfig() { return structuredClone(this.config); },
  async updateTenantPublicConfig(tenantId, config) { this.writes += 1; this.config = stored(JSON.parse(JSON.stringify(config))); },
});
const template = { template: 'Hi', id: 'a', content: 'Hello', isActive: true, extra: { zebra: 1, a: [{ y: 1, b: 2 }] } };

test('the order of keys does not matter, the order of a list does', () => {
  assert.ok(sameValue(template, stored(template)));
  assert.notDeepEqual(Object.keys(template), Object.keys(stored(template)));
  assert.ok(sameValue({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(!sameValue({ a: [1, 2] }, { a: [2, 1] }));
  assert.ok(!sameValue({ a: 1 }, { a: '1' }));
  assert.ok(!sameValue({ a: 1 }, { a: 1, b: null }));
});

test('an entry can be changed again right after it was saved', async () => {
  const server = store();
  await saveChange(server, 1, addItem('messageTemplates', template));
  const second = { ...template, content: 'Second' };
  await saveChange(server, 1, replaceItem('messageTemplates', template, second));
  const shown = await saveChange(server, 1, replaceItem('messageTemplates', second, { ...second, isActive: false }));
  await saveChange(server, 1, replaceList('messageTemplates', shown.messageTemplates, [template, { id: 'b', template: 'B' }]));
  const last = await saveChange(server, 1, replaceItem('messageTemplates', template, null));
  assert.deepEqual(last.messageTemplates.map(item => item.id), ['b']);
  assert.equal(server.writes, 5);
});

test('a change keeps what others saved, and never replaces their version of the same part', async () => {
  const server = store({ enabled: true, allowedIps: ['10.0.0.1'], messageTemplates: [template], tasks: [{ id: 't', title: 'T' }] });
  const page = readConfig(await server.getTenantPublicConfig());
  server.config.messageTemplates[0].content = 'By somebody else';
  await saveChange(server, 1, replaceItem('tasks', page.tasks[0], null));
  assert.equal(server.config.messageTemplates[0].content, 'By somebody else');
  assert.deepEqual(server.config.allowedIps, ['10.0.0.1']);

  const writes = server.writes;
  for (const change of [
    replaceItem('messageTemplates', page.messageTemplates[0], null),
    replaceList('messageTemplates', page.messageTemplates, []),
  ]) await assert.rejects(saveChange(server, 1, change), ChangedMeanwhile);
  assert.equal(server.writes, writes);
});

test('the access form is not saved over a newer one', async () => {
  const server = store({ enabled: true });
  const page = accessOf(readConfig(await server.getTenantPublicConfig()));
  for (const change of [{ allowedIps: ['10.0.0.0/24'] }, { allowedContactIds: ['6580000100'] }, { enabled: false }]) {
    server.config = { enabled: true, ...change };
    await assert.rejects(saveChange(server, 1, replaceAccess(page, { ...page, enabled: false })), ChangedMeanwhile);
    assert.deepEqual(server.config, { enabled: true, ...change });
  }
  server.config = { enabled: true, tasks: [{ id: 't' }] };
  const saved = await saveChange(server, 1, replaceAccess(page, { ...page, allowedIps: ['10.0.0.1'] }));
  assert.deepEqual(accessOf(saved), { enabled: true, allowedContactIds: [], allowedIps: ['10.0.0.1'] });
  assert.deepEqual(server.config.tasks, [{ id: 't' }]);
});

test('settings that cannot be shown are not saved over', async () => {
  const server = store({ tasks: { id: 't' } });
  await assert.rejects(saveChange(server, 1, addItem('messageTemplates', template)));
  assert.equal(server.writes, 0);
});

test('a refusal names the entry', async () => {
  const flows = [{ id: 'f1', name: 'One' }, { id: 'f2', name: 'Two (new)' }];
  const refuse = message => {
    const server = store({ flows, plugins: [{ id: 'p', name: 'P' }] });
    server.updateTenantPublicConfig = async () => { throw new Error(message); };
    return saveChange(server, 1, addItem('tasks', { id: 't' }));
  };
  await assert.rejects(refuse('Flow 2 (Two (new)) is not a team action of this workspace'), error =>
    error instanceof ItemRefused && error.kind === 'flows' && error.item.id === 'f2' && /team action/.test(error.reason.message));
  await assert.rejects(refuse('Plugin 1 needs an actionId'), error => error instanceof ItemRefused && error.kind === 'plugins' && error.item.id === 'p');
  for (const message of ['Flow 9 is not a team action', 'Flows must be a JSON array', 'Tenant not found']) {
    await assert.rejects(refuse(message), error => !(error instanceof ItemRefused) && error.message === message);
  }
});

test('saving again after a lost answer changes nothing twice', async () => {
  const server = store();
  for (let i = 0; i < 2; i += 1) await saveChange(server, 1, addItem('messageTemplates', template));
  assert.equal(server.config.messageTemplates.length, 1);
  const next = { ...template, content: 'Next' };
  for (let i = 0; i < 2; i += 1) await saveChange(server, 1, replaceItem('messageTemplates', template, next));
  for (let i = 0; i < 2; i += 1) await saveChange(server, 1, replaceList('messageTemplates', [next], [next, { id: 'b' }]));
  assert.deepEqual(server.config.messageTemplates.map(item => [item.id, item.content]), [['a', 'Next'], ['b', undefined]]);
});

test('a conflict brings the newest settings', async () => {
  const server = store({ messageTemplates: [{ ...template, content: 'Theirs' }] });
  await assert.rejects(saveChange(server, 1, replaceItem('messageTemplates', template, null)), error =>
    error instanceof ChangedMeanwhile && error.latest.messageTemplates[0].content === 'Theirs');
});

test('two knowledge entries cannot have the same question', async () => {
  const hours = { id: 'a', title: 'Opening hours', answer: '9-6' };
  const refunds = { id: 'b', title: 'Refunds', answer: 'Within 7 days' };
  const server = store({ knowledgeBase: [hours, refunds] });
  const taken = ' opening  HOURS';
  for (const change of [
    addItem('knowledgeBase', { id: 'c', title: taken, answer: '10-7' }),
    replaceItem('knowledgeBase', refunds, { ...refunds, title: taken }),
  ]) {
    await assert.rejects(saveChange(server, 1, change), error =>
      error instanceof TitleTaken && sameValue(error.latest.knowledgeBase, [hours, refunds]));
  }
  assert.equal(server.writes, 0);

  // The entry itself is no other one, also when saving is tried again. Two entries of another kind can have the same name.
  const next = { ...hours, title: taken, answer: '10-7' };
  await saveChange(server, 1, replaceItem('knowledgeBase', hours, next));
  await saveChange(server, 1, addItem('knowledgeBase', next));
  await saveChange(server, 1, addItem('tasks', { id: 't', title: 'Call' }));
  await saveChange(server, 1, addItem('tasks', { id: 'u', title: 'Call' }));
  assert.deepEqual(server.config.knowledgeBase.map(item => item.answer), ['10-7', 'Within 7 days']);
  assert.equal(server.config.tasks.length, 2);
});
