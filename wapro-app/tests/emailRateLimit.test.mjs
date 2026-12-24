import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiClient, ApiError, hasPaidPlan } from '../lib/api.ts';

const client = new ApiClient('https://test.invalid');
const email = 'member@example.invalid';
const requests = {
  verificationSend: () => client.sendAccountVerificationCode('en'),
  verificationConfirm: () => client.confirmAccountVerification('000000'),
  attachSend: () => client.sendAttachEmailCode(email, 'en'),
  attachConfirm: () => client.confirmAttachEmail(email, '000000'),
};

function refuse(t, code, status = 429, extra = {}) {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code, ...extra }, {
    status, headers: { 'Retry-After': '17' },
  }));
}

for (const [name, request] of Object.entries(requests)) {
  test(name + ' preserves numeric throttling and retry timing', async t => {
    refuse(t, 429);
    await assert.rejects(request(), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 429);
      assert.equal(error.status, 429);
      assert.equal(error.isCommercialGate, false);
      assert.equal(error.retryAfterSeconds, 17);
      return true;
    });
  });
}

test('the server cooldown takes precedence over the retry header', async t => {
  refuse(t, 'RESEND_COOLDOWN', 429, { retryAfterSeconds: 23 });
  await assert.rejects(requests.attachSend(), { code: 'RESEND_COOLDOWN', isCommercialGate: false, retryAfterSeconds: 23 });
});

test('a gateway without an application code still reports a retryable email limit', async t => {
  refuse(t, undefined);
  await assert.rejects(requests.verificationSend(), { code: 429, isCommercialGate: false, retryAfterSeconds: 17 });
});

test('real AI exhaustion remains a commercial gate', async t => {
  refuse(t, 'AI_QUOTA_EXCEEDED', 429, { remaining: 0, limit: 50 });
  await assert.rejects(client.request('/api/user/ai/translator'), {
    isCommercialGate: true, code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50,
  });
});

test('other numeric responses retain their existing classification', async t => {
  refuse(t, 429);
  await assert.rejects(client.request('/api/user/ai/translator'), { isCommercialGate: true });
});

test('checkout after sign-up uses the new account and accepts only an https page', async t => {
  let sent;
  let checkoutUrl = 'https://checkout.stripe.test/pay';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url: String(url), init };
    return Response.json({ code: 0, data: { checkoutUrl } });
  });
  const plan = { code: 'business', interval: 'year' };
  assert.equal(await client.createCheckout('new-token', plan), checkoutUrl);
  assert.match(sent.url, /\/api\/billing\/checkout-session$/);
  assert.equal(sent.init.headers.Authorization, 'Bearer new-token');
  assert.deepEqual(JSON.parse(sent.init.body), { planCode: 'business', interval: 'year' });
  checkoutUrl = 'javascript:alert(1)';
  await assert.rejects(client.createCheckout('new-token', plan), ApiError);
});

test('only a running paid plan stops the payment page after sign-up', () => {
  for (const status of ['active', 'past_due', 'unpaid']) {
    for (const planCode of ['pro', 'business']) assert.equal(hasPaidPlan({ planCode, status }), true);
  }
  for (const status of ['trialing', 'expired', 'canceled', 'incomplete']) {
    assert.equal(hasPaidPlan({ planCode: 'pro', status }), false);
  }
  assert.equal(hasPaidPlan({ planCode: 'free', status: 'active' }), false);
  assert.equal(hasPaidPlan(undefined), false);
});
