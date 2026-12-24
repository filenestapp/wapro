// Run with node --test tests/planAccess.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { planAllows } from '../src/config/planAccess.ts';

test('a plan with the whole portal allows everything', () => {
  assert.equal(planAllows('contacts:list', true), true);
  assert.equal(planAllows('users:create', true), true);
});

test('every plan can manage its WhatsApp users and remove admins, sessions and API keys', () => {
  const open = [
    'users:list', 'users:update', 'users:delete', 'admin_users:list', 'admin_users:delete',
    'sessions:list', 'sessions:delete', 'api_keys:list', 'api_keys:delete', 'billing:manage',
  ];
  assert.deepEqual(open.filter(permission => !planAllows(permission, false)), []);
});

test('the rest needs the whole portal', () => {
  const gated = [
    'users:create', 'admin_users:create', 'admin_users:update', 'sessions:deactivate', 'sessions:cleanup',
    'api_keys:create', 'api_keys:update', 'whatsapp_roles:list', 'roles:list', 'contacts:list', 'settings:list',
  ];
  assert.deepEqual(gated.filter(permission => planAllows(permission, false)), []);
});
