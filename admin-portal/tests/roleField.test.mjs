// Run with node --test tests/roleField.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { roleField } from '../src/utils/roleField.ts';

test('the role is sent only when the form offers roles', () => {
  assert.deepEqual(roleField(true, [{ id: 2 }], 2), { whatsappRoleId: 2 });
  assert.deepEqual(roleField(true, [{ id: 2 }], undefined), { whatsappRoleId: null });
  assert.deepEqual(roleField(true, undefined, 2), {});
});

test('an admin who cannot see roles never changes one, also with roles loaded before', () => {
  assert.deepEqual(roleField(false, [{ id: 2 }], undefined), {});
  assert.deepEqual(roleField(false, undefined, undefined), {});
});
