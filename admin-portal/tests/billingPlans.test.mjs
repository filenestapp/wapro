// node --test tests/billingPlans.test.mjs (Node 22.18 or newer runs the .ts import as it is)
import assert from 'node:assert/strict';
import test from 'node:test';
import { planChange } from '../src/config/billingPlans.ts';

const change = (planCode, status, hasStripeSubscription) => planChange({ planCode, status, hasStripeCustomer: true, hasStripeSubscription });

test('a checkout that was opened but not paid leaves the normal upgrade buttons', () => {
  for (const [plan, status] of [['pro', 'trialing'], ['free', 'free'], ['pro', 'canceled']]) {
    assert.deepEqual(change(plan, status, false), { portal: false, upgrade: false });
  }
  assert.deepEqual(planChange(null), { portal: false, upgrade: false });
});

test('a Stripe subscription is changed in Stripe', () => {
  assert.deepEqual(change('pro', 'active', true), { portal: true, upgrade: true });
  assert.deepEqual(change('pro', 'trialing', true), { portal: true, upgrade: true });
  assert.deepEqual(change('pro', 'past_due', true), { portal: true, upgrade: false });
  assert.deepEqual(change('business', 'active', true), { portal: true, upgrade: false });
});
