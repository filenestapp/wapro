import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PLANS,
  AI_QUOTA_HEADERS,
  assertSuccessEnvelope,
  assertSubscriptionSnapshot,
  assertCommercialError,
  decodeJwtPayload,
} from './lib/contract.mjs';
import {
  buildSubscriptionUpdatedEvent,
  buildSubscriptionDeletedEvent,
  buildSignedStripeWebhook,
  verifyStripeSignature,
} from './lib/stripe-webhook.mjs';

const DEFAULT_API_BASE_URL = 'http://localhost:8080';

function printHelp() {
  console.log(`WAPro Commercial API Lifecycle Verification

Usage:
  node api-commercial-lifecycle.mjs [options]

Options:
  --dry-run   Validate Stripe webhook signing, payloads, and contract assertions offline
  --help, -h  Show this help message

Environment Variables:
  API_BASE_URL            Target API server origin (default: ${DEFAULT_API_BASE_URL})
  STRIPE_WEBHOOK_SECRET   HMAC secret configured on server for POST /api/webhooks/stripe
                          (the server needs no STRIPE_SECRET_KEY: with one it reads each subscription from Stripe)
  TEST_EXHAUST_AI_QUOTA   Set to "1" to loop AI calls after Free downgrade and assert 429 AI_QUOTA_EXCEEDED

Lifecycle Stages Verified:
  1. GET  /api/billing/plans         -> Free / Pro / Business catalog parity
  2. POST /api/auth/register         -> 14-day Pro trial snapshot & entitlementToken
  3. POST /api/auth/bind-whatsapp    -> Seat #1 bind succeeds; Seat #2 hits 402 SEAT_LIMIT_REACHED
  4. GET  /api/billing/subscription  -> Subscription snapshot + AI quota headers (X-AI-Credits-*)
  5. POST /api/webhooks/stripe       -> Signed Business upgrade + idempotency + Seat #2 unlock
  6. POST /api/webhooks/stripe       -> Signed cancellation: Business until the paid period ends, then Free + 402 UPGRADE_REQUIRED
`);
}

function makeFakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', 'dry-run-fixture').update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function runDryRun() {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_dry_run_fixture';
  const nowSec = Math.floor(Date.now() / 1000);
  const tenantId = 101;

  // 1. Validate register -> 14-day Pro trial snapshot
  const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const entitlementToken = makeFakeJwt({
    tenantId,
    plan: 'pro',
    status: 'trialing',
    features: PLANS.pro.features,
    exp: nowSec + 86400,
  });
  const registerSnapshot = assertSubscriptionSnapshot(
    {
      tenantId,
      planCode: 'pro',
      effectivePlanCode: 'pro',
      planName: 'Pro',
      status: 'trialing',
      billingInterval: 'month',
      seatLimit: 1,
      seatsUsed: 0,
      aiCreditsLimit: 2000,
      aiCreditsUsed: 0,
      aiCreditsRemaining: 2000,
      storageLimitMb: 2048,
      periodKey: '2026-12',
      trialEndsAt,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      hasStripeCustomer: false,
      features: { ...PLANS.pro.features },
      pages: { dashboard: true, contacts: true, plugins: false },
      operations: { 'contacts:sync': true, 'plugins:create': false },
      entitlementToken,
      entitlementExpiresAt: nowSec + 86400,
    },
    {
      planCode: 'pro',
      effectivePlanCode: 'pro',
      status: 'trialing',
      seatLimit: 1,
      aiCreditsLimit: 2000,
      requireTrial: true,
    }
  );
  decodeJwtPayload(registerSnapshot.entitlementToken);

  // 2. Validate commercial error payloads
  assertCommercialError(
    402,
    { code: 'SEAT_LIMIT_REACHED', message: 'WhatsApp seat limit reached for your current plan. Please upgrade to add more accounts.' },
    'SEAT_LIMIT_REACHED'
  );
  assertCommercialError(
    402,
    { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'This feature requires a paid plan upgrade' },
    'UPGRADE_REQUIRED',
    { feature: 'cloud_sync' }
  );
  assertCommercialError(
    429,
    { code: 'AI_QUOTA_EXCEEDED', feature: 'ai.normal_translator', remaining: 0, limit: 50, message: 'Monthly AI credits limit reached. Please upgrade your plan.' },
    'AI_QUOTA_EXCEEDED',
    { feature: 'ai.normal_translator' }
  );

  // 3. Validate signed Stripe webhooks (Pro/Business upgrade + cancellation downgrade)
  const proUpgrade = buildSignedStripeWebhook(
    buildSubscriptionUpdatedEvent({ tenantId, planCode: 'pro', interval: 'month', quantity: 1 }),
    webhookSecret,
    nowSec
  );
  verifyStripeSignature(proUpgrade.rawBody, proUpgrade.headers['Stripe-Signature'], webhookSecret, nowSec);

  const bizUpgrade = buildSignedStripeWebhook(
    buildSubscriptionUpdatedEvent({ tenantId, planCode: 'business', interval: 'year', quantity: 4 }),
    webhookSecret,
    nowSec
  );
  verifyStripeSignature(bizUpgrade.rawBody, bizUpgrade.headers['Stripe-Signature'], webhookSecret, nowSec);
  assert.equal(bizUpgrade.event.data.object.items.data[0].quantity, 4);

  const downgrade = buildSignedStripeWebhook(
    buildSubscriptionDeletedEvent({ tenantId, planCode: 'business', interval: 'year' }),
    webhookSecret,
    nowSec
  );
  verifyStripeSignature(downgrade.rawBody, downgrade.headers['Stripe-Signature'], webhookSecret, nowSec);
  assert.equal(downgrade.event.data.object.status, 'canceled');
  assert.ok(downgrade.event.data.object.current_period_end < nowSec);

  console.log('[dry-run] PASS: verified 14-day Pro trial snapshot, commercial error contracts, and HMAC-SHA256 Stripe webhook builders.');
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  return { status: response.status, headers: response.headers, body: json };
}

async function runLiveLifecycle() {
  const apiBaseUrl = (process.env.API_BASE_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) {
    throw new Error('STRIPE_WEBHOOK_SECRET is required for live lifecycle runs against POST /api/webhooks/stripe');
  }

  const runId = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const email = `e2e_${runId}@example.com`;
  const password = `WaPro!${runId}`;
  const phone1 = `6580${String(Date.now()).slice(-6)}`;
  const phone2 = `6581${String(Date.now()).slice(-6)}`;

  console.log(`[lifecycle] Target API: ${apiBaseUrl}`);

  // 1. GET /api/billing/plans
  const plansRes = await requestJson(`${apiBaseUrl}/api/billing/plans`);
  assert.equal(plansRes.status, 200, `GET /api/billing/plans failed: ${plansRes.status}`);
  const plans = assertSuccessEnvelope(plansRes.body, 'GET /api/billing/plans');
  assert.ok(Array.isArray(plans), 'plans must be an array');
  for (const code of ['free', 'pro', 'business']) {
    const actual = plans.find((p) => p.code === code);
    assert.ok(actual, `Missing plan ${code} from GET /api/billing/plans`);
    assert.equal(actual.seatLimit, PLANS[code].seatLimit, `${code} seatLimit mismatch`);
    assert.equal(actual.aiCreditsMonthly, PLANS[code].aiCreditsMonthly, `${code} aiCreditsMonthly mismatch`);
    assert.equal(actual.storageLimitMb, PLANS[code].storageLimitMb, `${code} storageLimitMb mismatch`);
  }
  console.log('[lifecycle] 1/6 Verified GET /api/billing/plans');

  // 2. POST /api/auth/register -> 14-day Pro trial & entitlementToken
  const regRes = await requestJson(`${apiBaseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      displayName: 'E2E Owner',
      workspaceName: `E2E Workspace ${runId}`,
      locale: 'en',
    }),
  });
  assert.equal(regRes.status, 200, `POST /api/auth/register failed (${regRes.status}): ${JSON.stringify(regRes.body)}`);
  const regData = assertSuccessEnvelope(regRes.body, 'POST /api/auth/register');
  assert.ok(regData.token, 'register response missing token');
  assert.ok(regData.tenant?.id > 0, 'register response missing tenant.id');
  const tenantId = regData.tenant.id;

  assertSubscriptionSnapshot(regData.subscription, {
    planCode: 'pro',
    effectivePlanCode: 'pro',
    status: 'trialing',
    seatLimit: 1,
    aiCreditsLimit: 2000,
    requireTrial: true,
    features: PLANS.pro.features,
  });
  console.log(`[lifecycle] 2/6 Verified POST /api/auth/register (tenantId=${tenantId}, 14-day Pro trial)`);

  // 3. POST /api/auth/bind-whatsapp -> Seat #1 succeeds, Seat #2 returns 402 SEAT_LIMIT_REACHED
  const bind1Res = await requestJson(`${apiBaseUrl}/api/auth/bind-whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regData.token}`,
    },
    body: JSON.stringify({
      externalId: `${phone1}@c.us`,
      displayName: 'E2E Seat 1',
      phone: phone1,
      locale: 'en',
    }),
  });
  assert.equal(bind1Res.status, 200, `Seat #1 bind failed (${bind1Res.status}): ${JSON.stringify(bind1Res.body)}`);
  const bind1Data = assertSuccessEnvelope(bind1Res.body, 'POST /api/auth/bind-whatsapp seat #1');
  assert.ok(bind1Data.token, 'bind-whatsapp must return seat-scoped token');
  assertSubscriptionSnapshot(bind1Data.subscription, {
    effectivePlanCode: 'pro',
    seatLimit: 1,
    seatsUsed: 1,
  });
  const activeToken = bind1Data.token;

  const bind2Res = await requestJson(`${apiBaseUrl}/api/auth/bind-whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeToken}`,
    },
    body: JSON.stringify({
      externalId: `${phone2}@c.us`,
      displayName: 'E2E Seat 2',
      phone: phone2,
      locale: 'en',
    }),
  });
  assertCommercialError(bind2Res.status, bind2Res.body, 'SEAT_LIMIT_REACHED');
  console.log('[lifecycle] 3/6 Verified seat binding & 402 SEAT_LIMIT_REACHED');

  // 4. GET /api/billing/subscription & AI quota headers + plugins gate on Pro
  const subRes = await requestJson(`${apiBaseUrl}/api/billing/subscription`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assert.equal(subRes.status, 200, `GET /api/billing/subscription failed: ${subRes.status}`);
  assertSubscriptionSnapshot(assertSuccessEnvelope(subRes.body, 'GET /api/billing/subscription'), {
    effectivePlanCode: 'pro',
    status: 'trialing',
    seatLimit: 1,
    seatsUsed: 1,
    aiCreditsLimit: 2000,
  });

  const pluginsOnProRes = await requestJson(`${apiBaseUrl}/api/user/plugins`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assertCommercialError(pluginsOnProRes.status, pluginsOnProRes.body, 'UPGRADE_REQUIRED', {
    feature: 'plugins_webhooks',
  });

  const aiRes = await requestJson(`${apiBaseUrl}/api/user/ai/normalTranslator`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeToken}`,
    },
    body: JSON.stringify({
      text: 'Hello, order confirmed.',
      targetLanguage: 'es',
    }),
  });
  const remainingHeader = aiRes.headers.get(AI_QUOTA_HEADERS.remaining);
  const limitHeader = aiRes.headers.get(AI_QUOTA_HEADERS.limit);
  assert.ok(remainingHeader !== null && /^\d+$/.test(remainingHeader), `Missing integer ${AI_QUOTA_HEADERS.remaining} header`);
  assert.ok(limitHeader !== null && /^\d+$/.test(limitHeader), `Missing integer ${AI_QUOTA_HEADERS.limit} header`);
  assert.equal(Number(limitHeader), 2000, 'Expected Pro AI credits limit header = 2000');
  assert.equal(Number(remainingHeader), 1999, 'Expected 1 AI credit deducted after normalTranslator call');
  console.log('[lifecycle] 4/6 Verified GET /api/billing/subscription, plugins gate, and AI quota headers');

  // 5. POST /api/webhooks/stripe -> signed Business upgrade (+ idempotent replay + seat #2 unlock)
  const upgradeEvent = buildSubscriptionUpdatedEvent({
    tenantId,
    planCode: 'business',
    interval: 'year',
    quantity: 4,
  });
  const signedUpgrade = buildSignedStripeWebhook(upgradeEvent, webhookSecret);
  const webhookUpgradeRes = await requestJson(`${apiBaseUrl}/api/webhooks/stripe`, {
    method: 'POST',
    headers: signedUpgrade.headers,
    body: signedUpgrade.rawBody,
  });
  assert.equal(webhookUpgradeRes.status, 200, `Stripe upgrade webhook failed: ${JSON.stringify(webhookUpgradeRes.body)}`);
  assert.equal(webhookUpgradeRes.body?.received, true);

  const replayRes = await requestJson(`${apiBaseUrl}/api/webhooks/stripe`, {
    method: 'POST',
    headers: signedUpgrade.headers,
    body: signedUpgrade.rawBody,
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.body?.received, true);

  const bizSubRes = await requestJson(`${apiBaseUrl}/api/billing/subscription`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assert.equal(bizSubRes.status, 200);
  assertSubscriptionSnapshot(assertSuccessEnvelope(bizSubRes.body, 'Business SubscriptionSnapshot'), {
    planCode: 'business',
    effectivePlanCode: 'business',
    status: 'active',
    seatLimit: 4,
    aiCreditsLimit: 12000, // 10,000 with 3 seats and 2,000 for the further one
    features: PLANS.business.features,
  });

  const bindSeat2 = (extra) => requestJson(`${apiBaseUrl}/api/auth/bind-whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeToken}`,
    },
    body: JSON.stringify({
      externalId: `${phone2}@c.us`,
      displayName: 'E2E Seat 2',
      phone: phone2,
      locale: 'en',
      ...extra,
    }),
  });
  const bind2AskRes = await bindSeat2();
  assert.equal(bind2AskRes.status, 409, `Seat #2 must be confirmed first: ${JSON.stringify(bind2AskRes.body)}`);
  assert.equal(bind2AskRes.body?.code, 'SEAT_CONFIRMATION_REQUIRED');
  assert.equal(bind2AskRes.body?.seatsUsed, 1);
  assert.ok(bind2AskRes.body?.seatLimit >= 4);

  const bind2RetryRes = await bindSeat2({ confirmNewSeat: true });
  assert.equal(bind2RetryRes.status, 200, `Seat #2 bind after Business upgrade failed: ${JSON.stringify(bind2RetryRes.body)}`);
  assertSubscriptionSnapshot(
    assertSuccessEnvelope(bind2RetryRes.body, 'bind-whatsapp seat #2').subscription,
    { effectivePlanCode: 'business', seatsUsed: 2, minSeatLimit: 4 }
  );
  console.log('[lifecycle] 5/6 Verified signed Stripe Business upgrade, replay idempotency, and Seat #2 unlock');

  // 6. POST /api/webhooks/stripe -> signed cancellation: the plan stays until the paid period ends, then Free
  const periodEnd = Math.floor(Date.now() / 1000) + 10;
  const shortPeriod = buildSignedStripeWebhook(
    buildSubscriptionUpdatedEvent({
      tenantId,
      planCode: 'business',
      interval: 'year',
      quantity: 4,
      customerId: upgradeEvent.data.object.customer,
      subscriptionId: upgradeEvent.data.object.id,
      currentPeriodEnd: periodEnd,
    }),
    webhookSecret
  );
  const shortPeriodRes = await requestJson(`${apiBaseUrl}/api/webhooks/stripe`, {
    method: 'POST',
    headers: shortPeriod.headers,
    body: shortPeriod.rawBody,
  });
  assert.equal(shortPeriodRes.status, 200, `Stripe period webhook failed: ${JSON.stringify(shortPeriodRes.body)}`);

  const downgradeEvent = buildSubscriptionDeletedEvent({
    tenantId,
    planCode: 'business',
    interval: 'year',
    customerId: upgradeEvent.data.object.customer,
    subscriptionId: upgradeEvent.data.object.id,
  });
  const signedDowngrade = buildSignedStripeWebhook(downgradeEvent, webhookSecret);
  const webhookDowngradeRes = await requestJson(`${apiBaseUrl}/api/webhooks/stripe`, {
    method: 'POST',
    headers: signedDowngrade.headers,
    body: signedDowngrade.rawBody,
  });
  assert.equal(webhookDowngradeRes.status, 200, `Stripe downgrade webhook failed: ${JSON.stringify(webhookDowngradeRes.body)}`);
  assert.equal(webhookDowngradeRes.body?.received, true);

  const canceledSubRes = await requestJson(`${apiBaseUrl}/api/billing/subscription`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assert.equal(canceledSubRes.status, 200);
  assertSubscriptionSnapshot(assertSuccessEnvelope(canceledSubRes.body, 'Canceled SubscriptionSnapshot'), {
    planCode: 'business',
    effectivePlanCode: 'business',
    status: 'canceled',
    seatLimit: 4,
    aiCreditsLimit: 12000,
    features: PLANS.business.features,
  });

  await new Promise((resolve) => setTimeout(resolve, (periodEnd + 1) * 1000 - Date.now()));

  const freeSubRes = await requestJson(`${apiBaseUrl}/api/billing/subscription`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assert.equal(freeSubRes.status, 200);
  assertSubscriptionSnapshot(assertSuccessEnvelope(freeSubRes.body, 'Free SubscriptionSnapshot'), {
    effectivePlanCode: 'free',
    status: 'canceled',
    features: PLANS.free.features,
  });

  const syncGateRes = await requestJson(`${apiBaseUrl}/api/user/sync/contacts`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  assertCommercialError(syncGateRes.status, syncGateRes.body, 'UPGRADE_REQUIRED', {
    feature: 'cloud_sync',
  });

  if (process.env.TEST_EXHAUST_AI_QUOTA === '1') {
    let hit429 = false;
    for (let i = 0; i < 60; i += 1) {
      const res = await requestJson(`${apiBaseUrl}/api/user/ai/normalTranslator`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({ text: `Quota check ${i}`, targetLanguage: 'es' }),
      });
      if (res.status === 429) {
        assertCommercialError(res.status, res.body, 'AI_QUOTA_EXCEEDED', { feature: 'ai.normal_translator' });
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Expected 429 AI_QUOTA_EXCEEDED after exhausting Free AI credits');
  }

  console.log('[lifecycle] 6/6 Verified signed Stripe cancellation: Business until the paid period ends, then Free & 402 UPGRADE_REQUIRED');
}

const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  printHelp();
  process.exit(0);
}

if (args.has('--dry-run')) {
  runDryRun();
  process.exit(0);
}

runLiveLifecycle().catch((err) => {
  console.error('[lifecycle] FAIL:', err?.stack || err);
  process.exit(1);
});
