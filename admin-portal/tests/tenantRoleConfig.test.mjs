// Run with Node 24 using node --test tests/tenantRoleConfig.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultExtensionOperations as operations, defaultExtensionPages as pages } from '../src/config/extensionPermissionCatalog.ts';
import { loadRoleForm, mergeRoleChanges } from '../src/pages/tenantRoleConfig.ts';

function fixture() {
  return {
    smartReply: true, translate: true, screenshot: true, quickReply: true, messageFunctions: true,
    pages: { ...pages, workflow: false, 'message-forwarding': true, future: false },
    operations: { ...operations, translate: false, 'bulk-message:send': false, future: false },
  };
}
const assignments = [{ actionId: 17, checked: 1 }, { actionId: 29, checked: 1 }];
const load = (data = fixture()) => loadRoleForm(data, assignments, pages, operations);

test('uses effective operations and does not write on an unchanged save or an unopened actions tab', () => {
  const source = load();
  assert.equal(source.values.translate, false);
  const { actionIds, ...visible } = source.values;
  for (const values of [source.values, visible]) {
    assert.deepEqual(mergeRoleChanges(source, load(), values, [17]), { permissions: undefined, actions: undefined });
  }
});

test('retains hidden restrictions, explicit opt-ins and unrelated changes on read-back', () => {
  const source = load();
  const fresh = fixture();
  fresh.pages.credentials = false;
  fresh.operations['message-forwarding:update'] = false;
  const { permissions, actions } = mergeRoleChanges(source, load(fresh), { page_contacts: false, translate: true }, [17]);
  assert.deepEqual(permissions.pages, { ...fresh.pages, contacts: false });
  assert.deepEqual(permissions.operations, { ...fresh.operations, translate: true });
  assert.equal(permissions.translate, true);
  assert.equal(actions, undefined);
  assert.equal(fresh.pages.contacts, true);
});

test('sends parallel action flags, retains assignments not in the displayed catalog', () => {
  const { actions, permissions } = mergeRoleChanges(load(), load(), { actionIds: [42] }, [17, 42]);
  assert.deepEqual(actions, { actionIds: [17, 29, 42], checked: [0, 1, 1] });
  assert.equal(permissions, undefined);
});

test('refuses unavailable, incomplete, and malformed role snapshots', () => {
  const partial = fixture();
  delete partial.pages.workflow;
  for (const bad of [partial, null, { ...fixture(), roleUnavailable: true }, { ...fixture(), operations: {} },
    { ...fixture(), pages: { ...pages, contacts: null } }]) {
    assert.throws(() => load(bad), /Incomplete/);
  }
  assert.throws(() => loadRoleForm(fixture(), null, pages, operations), /Incomplete/);
});

test('does not overwrite a concurrent change to the same field or action', () => {
  const fresh = fixture();
  fresh.pages.contacts = false;
  assert.throws(() => mergeRoleChanges(load(), load(fresh), { page_contacts: false }, []), /changed/);
  const changed = loadRoleForm(fixture(), [], pages, operations);
  assert.throws(() => mergeRoleChanges(load(), changed, { actionIds: [] }, [17]), /changed/);
});
