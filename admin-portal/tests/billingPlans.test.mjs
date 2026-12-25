// node --test tests/billingPlans.test.mjs (Node 22.18 or newer runs the .ts import as it is)
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  businessPrice, canCheckout, findPlan, missingPayment, openSeatChange, paidUntil, paymentNotice, planChange, planFacts, planPrice, proBlocked, refusalText, seatChange, seatsBlocked, seenSubscription,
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

const businessPlan = {
  planCode: 'business', effectivePlanCode: 'business', status: 'active', billingInterval: 'month', seatLimit: 5, hasStripeSubscription: true,
  hasOpenInvoice: false, cancelAtPeriodEnd: false, currentPeriodStart: '2026-12-16T00:00:00Z', currentPeriodEnd: '2027-01-16T00:00:00Z',
};

test('more seats cost their own price, today only for the rest of the period', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const to = (seats, plan = {}, at = now) => seatChange({ ...businessPlan, ...plan }, seats, at);
  const two = to(7);
  assert.deepEqual([two.seats, two.added, two.price, two.newPrice], [7, 2, 89, 129]);
  // 15 of 31 days of $40 are $19.35.
  assert.equal(two.today, 20);
  assert.equal(to(7, {}, Date.parse('2026-12-16T00:00:00Z')).today, 40);
  assert.equal(to(6, {}, Date.parse('2027-01-15T23:00:00Z')).today, 1);
  const year = to(6, { billingInterval: 'year', currentPeriodStart: '2026-07-02T12:00:00Z', currentPeriodEnd: '2027-07-02T12:00:00Z' });
  assert.deepEqual([year.price, year.newPrice, year.today], [854, 1046, 96]);
  // The period of Stripe counts, also when the billing day is the last one of a month: 21 of 31 days are $13.55.
  assert.equal(to(6, { currentPeriodStart: '2027-02-28T00:00:00Z', currentPeriodEnd: '2027-03-31T00:00:00Z' }, Date.parse('2027-03-10T00:00:00Z')).today, 14);
  // Without a running period the page names no amount.
  assert.deepEqual([to(6, { currentPeriodEnd: null }).today, to(6, { currentPeriodStart: null }).today], [null, null]);
  const over = to(6, {}, Date.parse('2027-02-01'));
  assert.deepEqual([over.today, over.until], [null, null]);
});

test('fewer seats cost nothing today and less later', () => {
  const change = seatChange(businessPlan, 3, Date.parse('2027-01-01T00:00:00Z'));
  assert.deepEqual([change.valid, change.added, change.today, change.price, change.newPrice], [true, -2, null, 89, 49]);
});

test('only a whole total from 3 to 100 can be chosen', () => {
  const pick = input => { const { shown, valid, seats, added } = seatChange(businessPlan, input); return { shown, valid, seats, added }; };
  assert.deepEqual(pick(undefined), { shown: 5, valid: true, seats: 5, added: 0 });
  assert.deepEqual(pick(null), { shown: null, valid: false, seats: 5, added: 0 });
  assert.deepEqual(pick(3), { shown: 3, valid: true, seats: 3, added: -2 });
  assert.deepEqual(pick(100), { shown: 100, valid: true, seats: 100, added: 95 });
  for (const input of [2, 101, 500, 0, -1, 4.5]) assert.deepEqual(pick(input), { shown: input, valid: false, seats: 5, added: 0 });
});

test('the page says why the number of seats cannot change', () => {
  const blocked = change => seatsBlocked({ ...businessPlan, ...change });
  for (const change of [{}, { seatLimit: 100 }]) assert.equal(blocked(change), null);
  for (const [text, ...changes] of [
    ['subscriptionEnded', { hasStripeSubscription: false }, { status: 'canceled', hasStripeSubscription: false, cancelAtPeriodEnd: true }],
    ['planEnded', { planCode: 'pro', effectivePlanCode: 'pro' }, { effectivePlanCode: 'free' }],
    ['paymentDue', { hasOpenInvoice: true }, { status: 'past_due' }, { status: 'past_due', cancelAtPeriodEnd: true }, { status: 'unpaid', effectivePlanCode: 'free' }],
    // Stripe would resume the renewal with the change.
    ['renewalCanceled', { cancelAtPeriodEnd: true }],
  ]) for (const change of changes) assert.deepEqual(checkIds([blocked(change)]), [`billing.error.${text}`], JSON.stringify(change));
});

test('a refused change says what is new and lets the customer choose again', async () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const seen = seenSubscription(businessPlan, businessPlan.currentPeriodEnd);
  assert.deepEqual(seen, { seats: 5, interval: 'month', periodEnd: '2027-01-16T00:00:00Z', cancelAtPeriodEnd: false });
  const refuse = async (code, change, at = now) => {
    const cause = { code };
    const { cause: got, ...result } = await openSeatChange(seen, () => Promise.reject(cause), async () => change && { ...businessPlan, ...change }, at);
    assert.equal(got, cause);
    if (result.text) checkIds([result.text]);
    return result;
  };
  for (const change of [{ seatLimit: 8 }, { billingInterval: 'year' }, { currentPeriodEnd: '2027-02-16T00:00:00Z' }, null]) {
    assert.deepEqual(await refuse('SUBSCRIPTION_CHANGED', change), { text: 'billing.error.subscriptionChanged', startOver: true, ended: false }, JSON.stringify(change));
  }
  assert.deepEqual(await refuse('SUBSCRIPTION_CHANGED', {}), { text: 'billing.error.stillChanging', startOver: true, ended: false });

  // Right after the period Stripe has not charged the renewal yet. That is no debt.
  const renewal = Date.parse('2027-01-16T00:10:00Z');
  const due = (change, at) => refuse('SUBSCRIPTION_PAYMENT_DUE', change, at);
  assert.deepEqual(await due({}, renewal), { text: 'billing.error.renewing', startOver: false, ended: false });
  for (const change of [{ hasOpenInvoice: true }, { status: 'past_due' }]) {
    assert.deepEqual(await due(change, renewal), { text: 'billing.error.paymentDue', startOver: true, ended: true });
  }
  assert.equal((await due({}, now)).text, 'billing.error.paymentDue');
  // A total for other numbers is dropped here too: 6 would be fewer seats than 8.
  assert.deepEqual(await due({ seatLimit: 8 }, now), { text: 'billing.error.paymentDue', startOver: true, ended: false });

  // The renewal was canceled elsewhere.
  for (const code of ['SUBSCRIPTION_CHANGED', 'RENEWAL_CANCELED']) {
    assert.deepEqual(await refuse(code, { cancelAtPeriodEnd: true }), { text: 'billing.error.renewalCanceled', startOver: true, ended: true }, code);
  }

  // It ends with a later period, so the plan still says when it renews next.
  assert.deepEqual(await refuse('RENEWAL_CANCELED', {}), { text: 'billing.error.renewalCanceled', startOver: false, ended: false });

  // The plan ended while the page was open. That is no payment problem.
  const ended = { planCode: 'business', effectivePlanCode: 'free', status: 'canceled', hasStripeSubscription: false };
  for (const code of ['SUBSCRIPTION_CHANGED', 'SUBSCRIPTION_PAYMENT_DUE', 'UPGRADE_REQUIRED']) {
    assert.deepEqual(await refuse(code, ended, renewal), { text: 'billing.error.planEnded', startOver: true, ended: true }, code);
    // After a failed renewal a payment brings the plan back.
    for (const change of [{ status: 'past_due' }, { status: 'unpaid' }, { status: 'active', hasOpenInvoice: true }]) {
      const owing = { ...ended, hasStripeSubscription: true, ...change };
      assert.deepEqual(await refuse(code, owing, renewal), { text: 'billing.error.paymentDue', startOver: true, ended: true }, `${code} ${JSON.stringify(change)}`);
    }
    // Stripe ended the subscription, and the paid period still runs.
    const paidRest = { status: 'canceled', hasStripeSubscription: false };
    assert.deepEqual(await refuse(code, paidRest, now), { text: 'billing.error.subscriptionEnded', startOver: true, ended: true }, code);
  }

  // Other errors read nothing again and keep the total.
  const other = await openSeatChange(seen, () => Promise.reject(new Error('x')), () => assert.fail('no need to read the plan'));
  assert.deepEqual([other.text, other.startOver], [undefined, false]);
  const failedRead = await openSeatChange(seen, () => Promise.reject({ code: 'SUBSCRIPTION_CHANGED' }), () => Promise.reject(new Error('offline')));
  assert.equal(failedRead.text, 'billing.error.subscriptionChanged');
  assert.deepEqual(await openSeatChange(seen, async () => ({ portalUrl: 'https://confirm.example.test' })), { url: 'https://confirm.example.test' });
});

test('both pages send what the customer saw and drop the total after a refusal', () => {
  for (const page of ['BillingManagement', 'SeatManagement']) {
    const source = readFileSync(new URL(`../src/pages/${page}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /openSeatChange\(seen, \(\) => apiService\.createBillingSeatChange\(seats, seen, /, page);
    assert.match(source, /if \(result\.startOver\) setNewSeats\(undefined\);/, page);
  }
  // The billing page says why the seats cannot change now, and the seats page leads there.
  const [billing, seats] = ['BillingManagement', 'SeatManagement'].map(page => readFileSync(new URL(`../src/pages/${page}.tsx`, import.meta.url), 'utf8'));
  assert.match(billing, /\{refusal !== seatsBlock && <p [^>]*>\{t\(seatsBlock\)\}<\/p>\}/);
  assert.match(billing, /changeSeats\(current\.seatLimit, seenSubscription\(current, paidUntil\(current\)\)\)/);
  assert.match(seats, /if \(!blocked\) setPlan\(latest\);[\s\S]*?else navigate\('\/billing'\);/);
  assert.match(seats, /if \(result\.ended\) \{[\s\S]*?message\.info\(t\(result\.text!\)\);\s+navigate\('\/billing'\);/);
  const api = readFileSync(new URL('../src/services/api.ts', import.meta.url), 'utf8');
  assert.match(api, /url: '\/admin\/billing\/seats',\s+data: \{ seats, current, returnUrl \}/);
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
  checkIds([refusalText({ code: 'SEAT_CHANGE_SCHEDULED' }), refusalText({ code: 'SUBSCRIPTION_PAYMENT_DUE' }), refusalText({ code: 'BUSINESS_PLAN_ACTIVE' }), refusalText({ code: 'SUBSCRIPTION_CHANGED' })]);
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
