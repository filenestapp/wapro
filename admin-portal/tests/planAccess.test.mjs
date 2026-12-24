// Run with node --test tests/planAccess.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { planAfterRead, planAllows, showsOpenInvitations } from '../src/config/planAccess.ts';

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
    'api_keys:create', 'api_keys:update', 'seats:list', 'seats:manage', 'whatsapp_roles:list', 'roles:list', 'contacts:list', 'settings:list',
  ];
  assert.deepEqual(gated.filter(permission => planAllows(permission, false)), []);
});

test('open invitations have their own list only without the seats page', () => {
  assert.equal(showsOpenInvitations(false, true), true);
  assert.equal(showsOpenInvitations(false, false), false);
  assert.equal(showsOpenInvitations(true, true), false);
  assert.equal(showsOpenInvitations(null, true), false);
});

test('only an answer for the signed-in person sets the plan', () => {
  const known = { userId: 2, teamPortal: true };
  assert.deepEqual(planAfterRead(null, 2, 2, true), known);
  assert.deepEqual(planAfterRead(known, 2, 2, false), { userId: 2, teamPortal: false });
  assert.equal(planAfterRead(known, 1, 2, false), known);
  assert.equal(planAfterRead(known, undefined, undefined, false), known);
});
