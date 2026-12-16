import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PLANS,
  COMMERCIAL_ERRORS,
  AI_QUOTA_HEADERS,
  URL_CONVENTIONS,
  assertSuccessEnvelope,
  assertSubscriptionSnapshot,
  assertCommercialError,
  decodeJwtPayload,
} from './lib/contract.mjs';
import {
  STRIPE_TOLERANCE_SECONDS,
  signStripePayload,
  verifyStripeSignature,
  buildSubscriptionUpdatedEvent,
  buildSubscriptionDeletedEvent,
  buildSignedStripeWebhook,
} from './lib/stripe-webhook.mjs';

function makeUnsignedTestJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', 'unit-test-key').update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('Stripe webhook HMAC-SHA256 signing & verification', () => {
  const secret = 'whsec_unit_test_fixture';
  const now = 1766000000;

  it('produces a Stripe-Signature header accepted by the server verification algorithm', () => {
    const event = buildSubscriptionUpdatedEvent({
      tenantId: 42,
      planCode: 'pro',
      interval: 'month',
      quantity: 1,
    });
    const signed = buildSignedStripeWebhook(event, secret, now);

    assert.ok(signed.headers['Stripe-Signature'].startsWith(`t=${now},v1=`));
    assert.equal(verifyStripeSignature(signed.rawBody, signed.headers['Stripe-Signature'], secret, now), true);
  });

  it('rejects tampered payloads, wrong secrets, and expired timestamps', () => {
    const payload = JSON.stringify({ id: 'evt_1', type: 'customer.subscription.updated' });
    const { header } = signStripePayload(payload, secret, now);

    assert.throws(
      () => verifyStripeSignature(JSON.stringify({ id: 'evt_tampered' }), header, secret, now),
      /signature mismatch/
    );
    assert.throws(
      () => verifyStripeSignature(payload, header, 'whsec_wrong_secret', now),
      /signature mismatch/
    );
    assert.throws(
      () => verifyStripeSignature(payload, header, secret, now + STRIPE_TOLERANCE_SECONDS + 1),
      /outside tolerance window/
    );
  });

  it('supports multiple v1 signatures for Stripe webhook secret rotation', () => {
    const payload = '{"id":"evt_rot","type":"invoice.paid"}';
    const { signature } = signStripePayload(payload, secret, now);
    const rotatedHeader = `t=${now},v1=deadbeefdeadbeef,v1=${signature}`;

    assert.equal(verifyStripeSignature(payload, rotatedHeader, secret, now), true);
  });
});

describe('Stripe subscription webhook event builders', () => {
  it('builds customer.subscription.updated for Pro and Business upgrades', () => {
    const proEvent = buildSubscriptionUpdatedEvent({
      tenantId: 7,
      planCode: 'pro',
      interval: 'month',
      quantity: 1,
    });
    assert.equal(proEvent.type, 'customer.subscription.updated');
    assert.equal(proEvent.data.object.status, 'active');
    assert.equal(proEvent.data.object.metadata.tenant_id, '7');
    assert.equal(proEvent.data.object.metadata.plan_code, 'pro');
    assert.equal(proEvent.data.object.items.data[0].quantity, 1);
    assert.equal(proEvent.data.object.items.data[0].price.recurring.interval, 'month');

    const bizEvent = buildSubscriptionUpdatedEvent({
      tenantId: 8,
      planCode: 'business',
      interval: 'year',
      quantity: 5,
    });
    assert.equal(bizEvent.type, 'customer.subscription.updated');
    assert.equal(bizEvent.data.object.metadata.plan_code, 'business');
    assert.equal(bizEvent.data.object.items.data[0].quantity, 5);
    assert.equal(bizEvent.data.object.items.data[0].price.recurring.interval, 'year');
  });

  it('builds customer.subscription.deleted with canceled status and past period end for immediate Free downgrade', () => {
    const before = Math.floor(Date.now() / 1000);
    const delEvent = buildSubscriptionDeletedEvent({
      tenantId: 7,
      planCode: 'business',
    });

    assert.equal(delEvent.type, 'customer.subscription.deleted');
    assert.equal(delEvent.data.object.status, 'canceled');
    assert.equal(delEvent.data.object.metadata.tenant_id, '7');
    assert.ok(delEvent.data.object.current_period_end < before);
  });
});

describe('Commercial contract constants and response validators', () => {
  it('locks plan catalog limits and URL conventions to docs/COMMERCIAL_CONTRACT.md', () => {
    assert.equal(PLANS.free.seatLimit, 1);
    assert.equal(PLANS.free.aiCreditsMonthly, 50);
    assert.equal(PLANS.free.storageLimitMb, 100);
    assert.equal(PLANS.free.features.cloud_sync, false);

    assert.equal(PLANS.pro.seatLimit, 1);
    assert.equal(PLANS.pro.aiCreditsMonthly, 2000);
    assert.equal(PLANS.pro.storageLimitMb, 2048);
    assert.equal(PLANS.pro.trialDays, 14);
    assert.equal(PLANS.pro.features.cloud_sync, true);
    assert.equal(PLANS.pro.features.plugins_webhooks, false);

    assert.equal(PLANS.business.seatLimit, 3);
    assert.equal(PLANS.business.aiCreditsMonthly, 10000);
    assert.equal(PLANS.business.storageLimitMb, 10240);
    assert.equal(PLANS.business.features.plugins_webhooks, true);

    assert.equal(COMMERCIAL_ERRORS.UPGRADE_REQUIRED.status, 402);
    assert.equal(COMMERCIAL_ERRORS.SEAT_LIMIT_REACHED.status, 402);
    assert.equal(COMMERCIAL_ERRORS.AI_QUOTA_EXCEEDED.status, 429);
    assert.equal(AI_QUOTA_HEADERS.remaining, 'X-AI-Credits-Remaining');
    assert.equal(AI_QUOTA_HEADERS.limit, 'X-AI-Credits-Limit');
    assert.equal(URL_CONVENTIONS.adminPortalOrigin, 'https://admin-portal.wapro.ai');
  });

  it('validates success envelopes, 14-day Pro trial snapshots, and commercial errors', () => {
    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const entitlementToken = makeUnsignedTestJwt({
      tenantId: 3,
      plan: 'pro',
      status: 'trialing',
      exp: Math.floor(Date.now() / 1000) + 86400,
    });

    const data = assertSuccessEnvelope({
      code: 0,
      data: {
        tenantId: 3,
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
        entitlementExpiresAt: Math.floor(Date.now() / 1000) + 86400,
      },
    });

    assertSubscriptionSnapshot(data, {
      planCode: 'pro',
      effectivePlanCode: 'pro',
      status: 'trialing',
      seatLimit: 1,
      aiCreditsLimit: 2000,
      requireTrial: true,
      features: { cloud_sync: true, plugins_webhooks: false },
    });

    const claims = decodeJwtPayload(data.entitlementToken);
    assert.equal(claims.plan, 'pro');

    assertCommercialError(
      402,
      { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'This feature requires a paid plan upgrade' },
      'UPGRADE_REQUIRED',
      { feature: 'cloud_sync' }
    );
    assertCommercialError(
      402,
      { code: 'SEAT_LIMIT_REACHED', message: 'WhatsApp seat limit reached for your current plan. Please upgrade to add more accounts.' },
      'SEAT_LIMIT_REACHED'
    );
    assertCommercialError(
      429,
      { code: 'AI_QUOTA_EXCEEDED', feature: 'ai.translator', remaining: 0, limit: 50, message: 'Monthly AI credits limit reached. Please upgrade your plan.' },
      'AI_QUOTA_EXCEEDED',
      { feature: 'ai.translator' }
    );
  });
});
