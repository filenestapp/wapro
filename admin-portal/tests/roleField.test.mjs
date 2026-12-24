// Run with node --test tests/roleField.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { roleField } from '../src/utils/roleField.ts';

test('the role is sent only when the form offers roles', () => {
  assert.deepEqual(roleField([{ id: 2 }], 2), { whatsappRoleId: 2 });
  assert.deepEqual(roleField([{ id: 2 }], undefined), { whatsappRoleId: null });
  assert.deepEqual(roleField(undefined, 2), {});
  assert.deepEqual(roleField(undefined, undefined), {});
});
