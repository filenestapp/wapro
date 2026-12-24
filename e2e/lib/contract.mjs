import assert from 'node:assert/strict';

export const PLANS = Object.freeze({
  free: Object.freeze({
    code: 'free',
    name: 'Free',
    priceMonthlyCents: 0,
    priceYearlyCents: 0,
    seatLimit: 1,
    aiCreditsMonthly: 50,
    storageLimitMb: 100,
    features: Object.freeze({
      cloud_sync: false,
      cloud_media: false,
      bulk_campaigns: false,
      ai: true,
      plugins_webhooks: false,
      team_portal: false,
    }),
  }),
  pro: Object.freeze({
    code: 'pro',
    name: 'Pro',
    priceMonthlyCents: 1900,
    priceYearlyCents: 18200,
    seatLimit: 1,
    aiCreditsMonthly: 2000,
    storageLimitMb: 2048,
    trialDays: 14,
    features: Object.freeze({
      cloud_sync: true,
      cloud_media: true,
      bulk_campaigns: true,
      ai: true,
      plugins_webhooks: false,
      team_portal: false,
    }),
  }),
  business: Object.freeze({
    code: 'business',
    name: 'Business',
    priceMonthlyCents: 4900,
    priceYearlyCents: 47000,
    seatLimit: 3,
    aiCreditsMonthly: 10000,
    storageLimitMb: 10240,
    features: Object.freeze({
      cloud_sync: true,
      cloud_media: true,
      bulk_campaigns: true,
      ai: true,
      plugins_webhooks: true,
      team_portal: true,
    }),
  }),
});

export const COMMERCIAL_ERRORS = Object.freeze({
  UPGRADE_REQUIRED: Object.freeze({ status: 402, code: 'UPGRADE_REQUIRED' }),
  SEAT_LIMIT_REACHED: Object.freeze({ status: 402, code: 'SEAT_LIMIT_REACHED' }),
  AI_QUOTA_EXCEEDED: Object.freeze({ status: 429, code: 'AI_QUOTA_EXCEEDED' }),
});

export const AI_QUOTA_HEADERS = Object.freeze({
  remaining: 'X-AI-Credits-Remaining',
  limit: 'X-AI-Credits-Limit',
});

export const URL_CONVENTIONS = Object.freeze({
  adminPortalOrigin: 'https://admin-portal.wapro.ai',
  pricingPath: '/en/pricing',
  registerPath: '/register',
  loginPath: '/login',
  billingPath: '/billing',
});

export function decodeJwtPayload(token) {
  assert.equal(typeof token, 'string', 'JWT token must be a string');
  const parts = token.split('.');
  assert.equal(parts.length, 3, 'JWT token must have 3 dot-separated segments');
  const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
  const parsed = JSON.parse(payloadJson);
  assert.ok(parsed && typeof parsed === 'object', 'JWT payload must decode to an object');
  return parsed;
}

export function assertSuccessEnvelope(body, label = 'response') {
  assert.ok(body && typeof body === 'object', `${label}: expected JSON object`);
  assert.equal(body.code, 0, `${label}: expected envelope code 0, got ${JSON.stringify(body)}`);
  assert.notEqual(body.data, undefined, `${label}: expected envelope data`);
  return body.data;
}

export function assertSubscriptionSnapshot(snapshot, expected = {}) {
  assert.ok(snapshot && typeof snapshot === 'object', 'SubscriptionSnapshot must be an object');
  assert.equal(typeof snapshot.tenantId, 'number', 'tenantId must be a number');
  assert.ok(snapshot.tenantId > 0, 'tenantId must be > 0');
  assert.equal(typeof snapshot.planCode, 'string', 'planCode must be a string');
  assert.equal(typeof snapshot.effectivePlanCode, 'string', 'effectivePlanCode must be a string');
  assert.equal(typeof snapshot.planName, 'string', 'planName must be a string');
  assert.equal(typeof snapshot.status, 'string', 'status must be a string');
  assert.equal(typeof snapshot.billingInterval, 'string', 'billingInterval must be a string');
  assert.equal(typeof snapshot.seatLimit, 'number', 'seatLimit must be a number');
  assert.equal(typeof snapshot.seatsUsed, 'number', 'seatsUsed must be a number');
  assert.equal(typeof snapshot.aiCreditsLimit, 'number', 'aiCreditsLimit must be a number');
  assert.equal(typeof snapshot.aiCreditsUsed, 'number', 'aiCreditsUsed must be a number');
  assert.equal(typeof snapshot.aiCreditsRemaining, 'number', 'aiCreditsRemaining must be a number');
  assert.equal(typeof snapshot.storageLimitMb, 'number', 'storageLimitMb must be a number');
  assert.equal(typeof snapshot.periodKey, 'string', 'periodKey must be a string');
  assert.ok(snapshot.features && typeof snapshot.features === 'object', 'features must be an object');
  assert.ok(snapshot.pages && typeof snapshot.pages === 'object', 'pages must be an object');
  assert.ok(snapshot.operations && typeof snapshot.operations === 'object', 'operations must be an object');
  assert.equal(typeof snapshot.entitlementToken, 'string', 'entitlementToken must be a string');
  assert.ok(snapshot.entitlementToken.length > 0, 'entitlementToken must be non-empty');
  assert.equal(typeof snapshot.entitlementExpiresAt, 'number', 'entitlementExpiresAt must be a number');

  const claims = decodeJwtPayload(snapshot.entitlementToken);
  assert.equal(claims.plan, snapshot.effectivePlanCode, 'entitlementToken plan claim must match effectivePlanCode');
  assert.equal(claims.status, snapshot.status, 'entitlementToken status claim must match status');

  if (expected.planCode !== undefined) {
    assert.equal(snapshot.planCode, expected.planCode, `expected planCode=${expected.planCode}`);
  }
  if (expected.effectivePlanCode !== undefined) {
    assert.equal(snapshot.effectivePlanCode, expected.effectivePlanCode, `expected effectivePlanCode=${expected.effectivePlanCode}`);
  }
  if (expected.status !== undefined) {
    assert.equal(snapshot.status, expected.status, `expected status=${expected.status}`);
  }
  if (expected.seatLimit !== undefined) {
    assert.equal(snapshot.seatLimit, expected.seatLimit, `expected seatLimit=${expected.seatLimit}`);
  }
  if (expected.minSeatLimit !== undefined) {
    assert.ok(snapshot.seatLimit >= expected.minSeatLimit, `expected seatLimit >= ${expected.minSeatLimit}, got ${snapshot.seatLimit}`);
  }
  if (expected.seatsUsed !== undefined) {
    assert.equal(snapshot.seatsUsed, expected.seatsUsed, `expected seatsUsed=${expected.seatsUsed}`);
  }
  if (expected.aiCreditsLimit !== undefined) {
    assert.equal(snapshot.aiCreditsLimit, expected.aiCreditsLimit, `expected aiCreditsLimit=${expected.aiCreditsLimit}`);
  }
  if (expected.features) {
    for (const [key, val] of Object.entries(expected.features)) {
      assert.equal(snapshot.features[key], val, `expected features.${key}=${val}`);
    }
  }
  if (expected.requireTrial) {
    assert.ok(snapshot.trialEndsAt, 'expected trialEndsAt on trialing subscription');
    const trialMs = Date.parse(snapshot.trialEndsAt);
    assert.ok(Number.isFinite(trialMs), 'trialEndsAt must be a valid ISO timestamp');
    const daysRemaining = (trialMs - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(daysRemaining > 12 && daysRemaining <= 15, `expected ~14-day trial window, got ${daysRemaining.toFixed(2)} days`);
  }

  return snapshot;
}

export function assertCommercialError(status, body, errorKey, options = {}) {
  const spec = COMMERCIAL_ERRORS[errorKey];
  assert.ok(spec, `Unknown commercial error key: ${errorKey}`);
  assert.equal(status, spec.status, `expected HTTP ${spec.status} for ${errorKey}, got ${status}`);
  assert.ok(body && typeof body === 'object', `expected JSON error body for ${errorKey}`);
  assert.equal(body.code, spec.code, `expected code=${spec.code}, got ${body.code}`);
  assert.equal(typeof body.message, 'string', 'error message must be a string');
  assert.ok(body.message.length > 0, 'error message must be non-empty');

  if (options.feature !== undefined) {
    assert.equal(body.feature, options.feature, `expected feature=${options.feature}`);
  }
  if (errorKey === 'AI_QUOTA_EXCEEDED') {
    assert.equal(typeof body.remaining, 'number', 'AI_QUOTA_EXCEEDED remaining must be a number');
    assert.equal(typeof body.limit, 'number', 'AI_QUOTA_EXCEEDED limit must be a number');
  }
}
