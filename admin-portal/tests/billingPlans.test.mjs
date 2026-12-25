// node --test tests/billingPlans.test.mjs (Node 22.18 or newer runs the .ts import as it is)
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  businessPrice, canCheckout, findPlan, missingPayment, paidUntil, paymentNotice, planChange, planFacts, planPrice, proBlocked, refusalText, seatChange,
  seatsToBuy, statusBadge, storageSize, storageUsage, withoutEndedBusiness,
} from '../src/config/billingPlans.ts';

const messages = JSON.parse(readFileSync(new URL('../src/i18n/locales/en.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-12-24T00:00:00Z');
const later = '2027-01-01T00:00:00Z';
const before = '2026-12-01T00:00:00Z';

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

test('a missing payment is explained by what the customer can do', () => {
  const missing = (status, hasOpenInvoice) => missingPayment({ status, hasOpenInvoice });
  assert.equal(missing('active', false), null);
  assert.equal(missing('active', true), 'openInvoice');
  assert.equal(missing('past_due', true), 'pastDue');
  // An older invoice can still be open while the newest one is a draft.
  assert.equal(missing('past_due', false), 'pastDue');
  assert.equal(missing('unpaid', true), 'pastDue');
  assert.equal(missing('unpaid', false), 'unpaid');
});

test('Business costs more with every seat above the three that it includes', () => {
  assert.deepEqual([1, 3, 4, 10].map(seats => businessPrice(seats, 'month')), [49, 49, 69, 189]);
  assert.deepEqual([3, 4, 10].map(seats => businessPrice(seats, 'year')), [470, 662, 1814]);
  assert.deepEqual(['month', 'year'].map(interval => planPrice(findPlan('pro'), interval)), [19, 182]);
});

test('an empty seat input shows the price of the included seats but buys nothing', () => {
  assert.deepEqual([null, 3, 5].map(seatsToBuy), [3, 3, 5]);
  assert.deepEqual([null, 3, 5].map(seats => canCheckout('business', seats)), [false, true, true]);
  assert.equal(canCheckout('pro', null), true);
});

test('seats change only to another number', () => {
  assert.deepEqual(seatChange(undefined, 5), { shown: 5, seats: 5, changed: false });
  assert.deepEqual(seatChange(null, 5), { shown: null, seats: 5, changed: false });
  assert.deepEqual(seatChange(5, 5), { shown: 5, seats: 5, changed: false });
  assert.deepEqual(seatChange(4, 5), { shown: 4, seats: 4, changed: true });
});

test('every status except Free has a badge', () => {
  assert.equal(statusBadge('free'), null);
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused']) {
    assert.ok(messages[statusBadge(status).id], status);
  }
  assert.equal(statusBadge('unpaid').tone, 'danger');
  assert.equal(statusBadge('paused').tone, 'warning');
  assert.deepEqual(statusBadge('something_new'), { id: null, tone: 'default' });
});

const business = {
  planCode: 'business', effectivePlanCode: 'business', status: 'active', billingInterval: 'month', hasOpenInvoice: false,
  currentPeriodEnd: later, cancelAtPeriodEnd: false,
};
const checkIds = (ids) => {
  for (const id of ids) assert.ok(messages[id], id);
  return ids;
};

test('the plan says until when it runs', () => {
  const facts = (plan) => checkIds(planFacts({ ...business, ...plan }, now).map(fact => fact.id));
  assert.deepEqual(facts({}), ['billing.billedMonthly', 'billing.renewsOn']);
  assert.deepEqual(facts({ billingInterval: 'year', cancelAtPeriodEnd: true }), ['billing.billedYearly', 'billing.endsOn']);
  for (const status of ['past_due', 'unpaid']) {
    assert.deepEqual(facts({ status }), ['billing.billedMonthly', 'billing.paidUntil']);
    assert.deepEqual(facts({ status, cancelAtPeriodEnd: true }), ['billing.billedMonthly', 'billing.paidUntil', 'billing.cancelsAtEnd']);
    assert.deepEqual(facts({ status, currentPeriodEnd: before }), ['billing.billedMonthly']);
  }
  assert.deepEqual(facts({ status: 'canceled', cancelAtPeriodEnd: true }), ['billing.billedMonthly', 'billing.paidUntil']);
  assert.deepEqual(facts({ planCode: 'free', status: 'free', currentPeriodEnd: null }), []);
  assert.equal(planFacts(business, now)[1].date, later);
});

test('a trial shows the days that are left', () => {
  const trial = (trialEndsAt) => planFacts({ ...business, status: 'trialing', billingInterval: '', currentPeriodEnd: null, trialEndsAt }, now);
  assert.deepEqual(trial('2026-12-25T01:00:00Z'), [{ id: 'billing.trial.left', days: 2, date: '2026-12-25T01:00:00Z' }]);
  assert.deepEqual(trial(before), [{ id: 'billing.trial.today', days: 0, date: before }]);
  assert.deepEqual(trial(null), []);
});

test('the notice about a missing payment fits the plan and the reader', () => {
  const notice = (plan, canPay = true) => {
    const result = paymentNotice({ ...business, ...plan }, canPay, now);
    if (!result) return null;
    checkIds([result.title.id, ...result.details.map(text => text.id), ...(result.action ? [result.action] : [])]);
    return [result.title.id, result.details.map(text => text.id.replace('billing.', '')), result.action];
  };
  const over = { currentPeriodEnd: before, effectivePlanCode: 'free' };
  const pay = 'billing.openInvoice.pay';

  assert.equal(notice({}), null);
  assert.deepEqual(notice({ hasOpenInvoice: true }), ['billing.openInvoice', [], pay]);
  assert.deepEqual(notice({ hasOpenInvoice: true }, false), ['billing.openInvoice', [], null]);

  for (const due of [{ status: 'past_due' }, { status: 'past_due', hasOpenInvoice: true }, { status: 'unpaid', hasOpenInvoice: true }]) {
    assert.deepEqual(notice(due), ['billing.pastDue', ['pastDue.help', 'pastDue.until'], pay]);
    assert.deepEqual(notice(due, false), ['billing.pastDue', ['pastDue.until'], null]);
    assert.deepEqual(notice({ ...due, ...over }), ['billing.pastDue', ['pastDue.help', 'pastDue.over'], pay]);
    assert.deepEqual(notice({ ...due, ...over }, false), ['billing.pastDue', ['pastDue.over'], null]);
    // The period is over but the plan still runs, so nothing is said about Free.
    assert.deepEqual(notice({ ...due, currentPeriodEnd: before }), ['billing.pastDue', ['pastDue.help'], pay]);
  }

  const unpaid = { status: 'unpaid' };
  assert.deepEqual(notice(unpaid), ['billing.unpaid', ['pastDue.until', 'unpaid.help'], 'billing.unpaid.open']);
  assert.deepEqual(notice({ ...unpaid, ...over }), ['billing.unpaid', ['unpaid.over', 'unpaid.help'], 'billing.unpaid.open']);
  assert.deepEqual(notice({ ...unpaid, ...over }, false), ['billing.unpaid', ['unpaid.over'], null]);
  const ending = { ...unpaid, ...over, cancelAtPeriodEnd: true };
  assert.deepEqual(notice(ending), ['billing.unpaid', ['unpaid.over', 'unpaid.ending'], null]);
  assert.deepEqual(notice(ending, false), ['billing.unpaid', ['unpaid.over'], null]);
});

test('Pro can be chosen again only after Business has ended', () => {
  const blocked = (plan) => checkIds(proBlocked({ ...business, ...plan }, now).map(text => text.id));
  assert.deepEqual(blocked({}), ['billing.proLater.until', 'billing.proLater']);
  assert.deepEqual(blocked({ currentPeriodEnd: null }), ['billing.proLater']);
  assert.deepEqual(blocked({ cancelAtPeriodEnd: true }), ['billing.proLater.until', 'billing.proLater.ends']);
  assert.deepEqual(blocked({ status: 'canceled' }), ['billing.proLater.until', 'billing.proLater.ends']);
  assert.deepEqual(blocked({ status: 'past_due' }), ['billing.proLater.until', 'billing.proLater']);
  // The paid period is over. The notice about the missing payment says what to do.
  assert.deepEqual(blocked({ status: 'past_due', effectivePlanCode: 'free', currentPeriodEnd: before }), []);
  assert.deepEqual(blocked({ status: 'canceled', effectivePlanCode: 'free', currentPeriodEnd: before }), []);
  assert.deepEqual(blocked({ planCode: 'pro', effectivePlanCode: 'pro' }), []);
  assert.deepEqual(blocked({ planCode: 'free', effectivePlanCode: 'free' }), []);
});

test('Business without renewal is over at its end date', () => {
  const ended = { ...business, status: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: before, hasStripeSubscription: true };
  const plan = withoutEndedBusiness(ended, now);
  assert.deepEqual([plan.status, plan.effectivePlanCode, plan.hasStripeSubscription, proBlocked(plan, now)], ['canceled', 'free', false, []]);
  for (const change of [{ cancelAtPeriodEnd: false }, { currentPeriodEnd: business.currentPeriodEnd }, { currentPeriodEnd: null }, { status: 'past_due' }, { planCode: 'pro' }]) {
    const other = { ...ended, ...change };
    assert.equal(withoutEndedBusiness(other, now), other);
  }
});

test('the billing page applies the rule to the button and to a requested plan', () => {
  const page = readFileSync(new URL('../src/pages/BillingManagement.tsx', import.meta.url), 'utf8');
  assert.match(page, /const blocked = plan\.code === 'pro' \? proBlocked\(subscription\) : \[\];\s+if \(blocked\.length > 0\) \{\s+return/);
  assert.match(page, /setSubscription\(withoutEndedBusiness\(snapshot\)\)/);
  assert.match(page, /const showRequested = [^;]*&& !\(requestedPlan\.code === 'pro' && proBlocked\(subscription\)\.length > 0\);/);
});

test('a refusal that asks for something first has its own text', () => {
  checkIds([refusalText({ code: 'SEAT_CHANGE_SCHEDULED' }), refusalText({ code: 'SUBSCRIPTION_PAYMENT_DUE' }), refusalText({ code: 'BUSINESS_PLAN_ACTIVE' })]);
  for (const cause of [{ code: 500 }, new Error('x'), null, undefined]) assert.equal(refusalText(cause), undefined);
});

test('the end of the paid period is shown only while it lies ahead', () => {
  assert.equal(paidUntil({ currentPeriodEnd: '2027-01-01T00:00:00Z' }, now), '2027-01-01T00:00:00Z');
  for (const currentPeriodEnd of ['2026-12-01T00:00:00Z', null, undefined, '']) assert.equal(paidUntil({ currentPeriodEnd }, now), null);
});

test('the storage in use is shown against the limit', () => {
  const mb = 1024 * 1024;
  const usage = (storageUsedBytes, storageLimitMb = 2048) => storageUsage({ storageUsedBytes, storageLimitMb }, String);
  assert.deepEqual(usage(0), { text: '0 MB / 2 GB', percent: 0, full: false });
  assert.deepEqual(usage(200 * 1024), { text: '< 1 MB / 2 GB', percent: 0, full: false });
  assert.deepEqual(usage(512 * mb), { text: '512 MB / 2 GB', percent: 25, full: false });
  assert.deepEqual(usage(2007 * mb), { text: '1.9 GB / 2 GB', percent: 97, full: false });
  assert.deepEqual(usage(2048 * mb - 1), { text: '1.9 GB / 2 GB', percent: 99, full: false });
  assert.deepEqual(usage(100 * mb - 1, 100), { text: '99 MB / 100 MB', percent: 99, full: false });
  assert.deepEqual(usage(2048 * mb), { text: '2 GB / 2 GB', percent: 100, full: true });
  assert.deepEqual(usage(2048 * mb + 1), { text: '2.1 GB / 2 GB', percent: 100, full: true });
  // The limit can get smaller, for example after a change of the plan.
  assert.deepEqual(usage(3 * 1024 * mb), { text: '3 GB / 2 GB', percent: 100, full: true });
  assert.deepEqual(usage(undefined), { text: '2 GB', percent: 0, full: false });
  assert.equal(storageSize(1536, String), '1.5 GB');
});
