// Run with node --test tests/publicConfigItems.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  answersWithFlow, applyFields, flowTypeOf, hasOtherAudience, isAddressEntry, isSpecialContent, itemKinds, newId, repeatedIds, repeatedTitles, toFields, toItems, toUserEntry, usedActions, withIds,
} from '../src/pages/publicConfigItems.ts';

const samples = {
  messageTemplates: { id: 'a', template: 'Hi', subject: 'Hi', content: 'Hello', isActive: false, workflowId: 'w', version: 3 },
  knowledgeBase: { id: 'b', title: 'Hours', answer: '9-6', tags: ['x'], answerType: 'text', extra: { a: 1 } },
  tasks: { id: 'c', title: 'Call', completed: false, dueDate: '2026-12-24T01:00:00.000Z', contactIds: ['1'], autoExecute: true },
  flows: {
    id: 'd', name: 'F', description: '', label: 'frontend', icon: 'Zap', checked: 1,
    action: { customMessage: 'Hi', contactFilters: { selectedTags: ['VIP'], birthdayFilter: 'today' }, schedule: { enabled: true } },
  },
  plugins: { id: 'e', name: 'P', actionId: 'act_1', syncActionId: 'act_2', scope: 'all', position: 'below-name', enabled: true, icon: 'Zap' },
};

test('an entry saved without a change stays the same', () => {
  for (const kind of itemKinds) assert.deepEqual(applyFields(kind, samples[kind], toFields(kind, samples[kind]), 'new'), samples[kind], kind);
});

test('new IDs do not need a page with HTTPS', t => {
  t.mock.method(crypto, 'randomUUID', () => { throw new TypeError('crypto.randomUUID is not a function'); });
  const ids = Array.from({ length: 100 }, newId);
  assert.equal(new Set(ids).size, 100);
  for (const id of ids) assert.match(id, /^shared-[0-9a-f]{32}$/);
});

test('an entry without an ID gets one, other names of the ID are used', () => {
  assert.equal(applyFields('tasks', { title: 'x' }, { name: 'x' }, 'new').id, 'new');
  assert.equal(applyFields('tasks', { todoId: 'old', title: 'x' }, { name: 'x' }, 'new').id, 'old');
  // The message of a to-do and the action of a plugin are not their own IDs.
  assert.equal(applyFields('tasks', { messageId: 'm', title: 'x' }, { name: 'x' }, 'new').id, 'new');
  assert.equal(applyFields('plugins', { name: 'P', actionId: 'act_1' }, { name: 'Q', actionId: 'act_1' }, 'new').id, 'P');
});

test('entries written as JSON get an ID that stays', () => {
  let count = 0;
  const newId = () => `new${++count}`;
  const saved = withIds('tasks', [{ title: 'a' }, { id: 'b', title: 'b' }, { todoId: 'c' }, { title: 'd' }], newId);
  assert.deepEqual(saved.map(item => item.id), ['new1', 'b', 'c', 'new2']);
  assert.deepEqual(withIds('tasks', saved, newId), saved);
});

test('settings of a flow can be the text of an object', () => {
  const flow = { id: 'f', name: 'F', action: '{"actionId":"act_1","contextCount":5,"nextWorkflowId":"n"}' };
  assert.equal(flowTypeOf(flow), 'action');
  assert.deepEqual(usedActions('flows', flow), ['act_1']);
  assert.deepEqual(applyFields('flows', flow, { ...toFields('flows', flow), actionId: 'act_2' }, 'x').action, { actionId: 'act_2', contextCount: 5, nextWorkflowId: 'n' });
});

test('changing what a flow does removes the settings of the former kind', () => {
  const toMessage = applyFields('flows', { id: 'f', action: { actionId: 'act_1', contextCount: 5 } }, { name: 'F', flowType: 'message', content: ' Hi ', inChat: true }, 'x');
  assert.deepEqual(toMessage.action, { customMessage: 'Hi', contactFilters: { selectedTags: [] } });
  const toAction = applyFields('flows', samples.flows, { name: 'F', flowType: 'action', actionId: 'act_1' }, 'x');
  assert.deepEqual(toAction.action, { contextCount: 0, schedule: { enabled: true }, actionId: 'act_1' });
  assert.equal(toAction.label, 'backend');
});

test('a chart keeps its steps', () => {
  const chart = { id: 'g', name: 'G', action: { workflowGraph: { nodes: [{ type: 'start' }] } } };
  assert.deepEqual(applyFields('flows', chart, { ...toFields('flows', chart), name: 'New' }, 'x').action, chart.action);
});

test('conditions that the form does not show are noticed', () => {
  assert.equal(hasOtherAudience(samples.flows), true);
  assert.equal(hasOtherAudience({ action: { contactFilters: { selectedTags: ['a'], selectedLabels: [], minAge: '' } } }), false);
});

test('a flow made in the extension without conditions goes to everyone', () => {
  const source = readFileSync(new URL('../../extension/src/pages/Workflows/components/FlowEditor.jsx', import.meta.url), 'utf8');
  const empty = new Function(`return ${/const EMPTY_FILTERS = (\{[^}]*\});/.exec(source)[1]}`)();
  assert.ok(empty.birthdayDays && empty.cedDays);
  const flow = filters => ({ action: { customMessage: 'Hi', contactFilters: { ...empty, ...filters } } });
  assert.equal(hasOtherAudience(flow({})), false);
  for (const filters of [{ birthdayFilter: 'custom' }, { cedFilter: 'custom' }, { minAge: 18 }, { selectedLabels: ['1'] }]) {
    assert.equal(hasOtherAudience(flow(filters)), true, JSON.stringify(filters));
  }
});

test('the own text replaces what others changed the entry to meanwhile', () => {
  const chart = { id: 'd', name: 'F', action: { workflowGraph: { nodes: [] } } };
  assert.equal(flowTypeOf(applyFields('flows', chart, toFields('flows', samples.flows), 'x')), 'message');
  assert.equal(flowTypeOf(applyFields('flows', chart, { name: 'F', flowType: 'action', actionId: 'act_1' }, 'x')), 'action');

  const flowAnswer = { id: 'b', title: 'Hours', answer: '', answerType: 'workflow', workflowId: 'w' };
  const own = applyFields('knowledgeBase', flowAnswer, toFields('knowledgeBase', samples.knowledgeBase), 'x');
  assert.deepEqual(own, { id: 'b', title: 'Hours', answer: '9-6', answerType: 'text', workflowId: '', tags: ['x'] });
  // Devices can still have the flow of a deleted entry with the same title.
  assert.equal(applyFields('knowledgeBase', {}, { name: 'Hours', content: '9-6' }, 'x').workflowId, '');
  assert.deepEqual(applyFields('knowledgeBase', flowAnswer, toFields('knowledgeBase', flowAnswer), 'x'), { ...flowAnswer, tags: [] });
  // The form did not show the answer of a flow, so it does not replace the new text of others.
  assert.equal(applyFields('knowledgeBase', samples.knowledgeBase, toFields('knowledgeBase', flowAnswer), 'x').answer, '9-6');
});

test('only lists of entries are read', () => {
  assert.deepEqual(toItems('[{"id":1}]'), [{ id: 1 }]);
  assert.deepEqual(toItems(null), []);
  for (const bad of ['{bad', '{}', '[1]', '[null]']) assert.equal(toItems(bad), null, bad);
});

test('stored messages that are not plain text', () => {
  assert.equal(isSpecialContent('{"messageType":"media"}'), true);
  assert.equal(isSpecialContent('["a","b"]'), true);
  for (const plain of ['Hello', '123', '{name}, hi', '']) assert.equal(isSpecialContent(plain), false, plain);
});

test('allowed users and addresses', () => {
  assert.equal(toUserEntry(' +65 9000-0000 '), '6590000000');
  assert.equal(toUserEntry('6590000000@c.us'), '6590000000@c.us');
  assert.equal(toUserEntry('+6590000000@c.us'), '6590000000@c.us');
  assert.equal(toUserEntry('+123@lid'), '123@lid');
  assert.equal(toUserEntry('+me@example.com'), '+me@example.com');
  assert.equal(toUserEntry('someone'), null);
  for (const good of ['203.0.113.10', '10.0.0.0/24', '2001:db8::1', '2001:db8::/32']) assert.equal(isAddressEntry(good), true, good);
  for (const bad of ['300.1.1.1', '10.0.0.0/33', '10.0.0', 'example.com', '10.0.0.0/', '1.1.1.1/8/8', '']) assert.equal(isAddressEntry(bad), false, bad);
});

test('entries with the same ID are found, also under its other names', () => {
  assert.deepEqual(repeatedIds('tasks', [{ id: 'a' }, { todoId: 'a' }, { id: 'b' }, { id: 1 }, { id: '1' }, { title: 'x' }, { title: 'x' }]), ['a', '1']);
  assert.deepEqual(repeatedIds('flows', [{ name: 'F' }, { name: 'F' }]), ['F']);
  assert.deepEqual(repeatedIds('tasks', []), []);
});

test('repeated questions are found the way clients compare them', () => {
  const titles = list => repeatedTitles(list.map(title => ({ title })));
  assert.deepEqual(titles(['Opening hours', ' opening  HOURS ', 'Ｏpening hours', 'Refunds']), ['opening  HOURS', 'Ｏpening hours']);
  assert.deepEqual(titles(['a', 'b']), []);
});

test('an answer with a flow and no type runs the flow', () => {
  assert.ok(answersWithFlow({ workflowId: 'w' }));
  assert.ok(answersWithFlow({ answerType: 'workflow' }));
  assert.ok(!answersWithFlow({ answerType: 'text', workflowId: 'w' }));
  assert.ok(!answersWithFlow({ answer: 'Hi', workflowId: '' }));
});

test('actions are found at any depth, as the server does', () => {
  const chart = { id: 'f', actionId: 'own', action: JSON.stringify({ workflowGraph: { nodes: [{ data: { actionId: 'a' } }, { data: { more: [{ syncActionId: 'b' }], actionId: '' } }] } }) };
  assert.deepEqual(usedActions('flows', chart), ['a', 'b']);
  assert.deepEqual(usedActions('plugins', { actionId: 'a', syncActionId: 'b', settings: { actionId: 'c' } }), ['a', 'b', 'c']);
  assert.deepEqual(usedActions('plugins', { actionId: 'a', syncActionId: '' }), ['a']);
  assert.deepEqual(usedActions('tasks', { actionId: 'a' }), []);
});

test('cleared fields are saved as empty, so that devices clear them too', () => {
  const plugin = applyFields('plugins', { id: 'p', actionId: 'a', syncActionId: 'b' }, { name: 'P', actionId: 'a', syncActionId: null }, 'x');
  assert.equal(plugin.syncActionId, '');
  const todo = applyFields('tasks', { id: 't', dueDate: '2026-12-24T00:00:00Z' }, { name: 'T', dueDate: null }, 'x');
  assert.equal(todo.dueDate, null);
});
