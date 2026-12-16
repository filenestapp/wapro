import crypto from 'node:crypto';

export const STRIPE_TOLERANCE_SECONDS = 300;

function toRawBody(payload) {
  if (Buffer.isBuffer(payload)) {
    return payload;
  }
  if (typeof payload === 'string') {
    return Buffer.from(payload, 'utf8');
  }
  return Buffer.from(JSON.stringify(payload), 'utf8');
}

/**
 * Computes Stripe-Signature header matching server/internal/services/stripe_client.go
 * (`VerifyStripeWebhookSignature`): HMAC-SHA256("<t>.<rawPayload>", secret).
 */
export function signStripePayload(payload, secret, timestampSeconds = Math.floor(Date.now() / 1000)) {
  const trimmedSecret = String(secret ?? '').trim();
  if (!trimmedSecret) {
    throw new Error('Stripe webhook secret must not be empty');
  }
  const ts = Math.trunc(Number(timestampSeconds));
  if (!Number.isFinite(ts) || ts <= 0) {
    throw new Error(`Invalid Stripe signature timestamp: ${timestampSeconds}`);
  }

  const rawBody = toRawBody(payload);
  const mac = crypto.createHmac('sha256', trimmedSecret);
  mac.update(`${ts}.`, 'utf8');
  mac.update(rawBody);
  const signature = mac.digest('hex');

  return {
    header: `t=${ts},v1=${signature}`,
    timestamp: ts,
    signature,
    rawBody: rawBody.toString('utf8'),
  };
}

/**
 * Local reference verifier mirroring server/internal/services/stripe_client.go.
 */
export function verifyStripeSignature(payload, sigHeader, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const trimmedSecret = String(secret ?? '').trim();
  if (!trimmedSecret) {
    throw new Error('stripe webhook secret is not configured');
  }
  if (!sigHeader || !String(sigHeader).trim()) {
    throw new Error('missing Stripe-Signature header');
  }

  let timestampStr = '';
  const signatures = [];
  for (const part of String(sigHeader).split(',')) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex);
    const value = trimmed.slice(eqIndex + 1);
    if (key === 't') {
      timestampStr = value;
    } else if (key === 'v1') {
      signatures.push(value);
    }
  }

  if (!timestampStr || signatures.length === 0) {
    throw new Error('invalid Stripe-Signature header format');
  }
  if (!/^-?\d+$/.test(timestampStr)) {
    throw new Error('invalid Stripe-Signature timestamp');
  }

  const ts = Number(timestampStr);
  if (Math.abs(Math.trunc(nowSeconds) - ts) > STRIPE_TOLERANCE_SECONDS) {
    throw new Error('stripe webhook timestamp outside tolerance window');
  }

  const rawBody = toRawBody(payload);
  const expectedHex = crypto
    .createHmac('sha256', trimmedSecret)
    .update(`${timestampStr}.`, 'utf8')
    .update(rawBody)
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const sigHex of signatures) {
    if (!/^[0-9a-fA-F]+$/.test(sigHex) || sigHex.length !== expectedHex.length) {
      continue;
    }
    const actualBuf = Buffer.from(sigHex, 'hex');
    if (actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return true;
    }
  }

  throw new Error('stripe webhook signature mismatch');
}

/**
 * Builds a Stripe `customer.subscription.updated` event for Pro/Business upgrades.
 */
export function buildSubscriptionUpdatedEvent({
  tenantId,
  planCode = 'pro',
  interval = 'month',
  quantity = 1,
  customerId,
  subscriptionId,
  priceId,
  status = 'active',
  eventId,
  currentPeriodStart,
  currentPeriodEnd,
  trialEnd = null,
  cancelAtPeriodEnd = false,
} = {}) {
  const normalizedPlan = String(planCode).toLowerCase().trim();
  if (normalizedPlan !== 'pro' && normalizedPlan !== 'business') {
    throw new Error(`Unsupported upgrade planCode: ${planCode}`);
  }
  const normalizedInterval = String(interval).toLowerCase().trim();
  if (normalizedInterval !== 'month' && normalizedInterval !== 'year') {
    throw new Error(`Unsupported billing interval: ${interval}`);
  }
  const numericTenantId = Number(tenantId);
  if (!Number.isInteger(numericTenantId) || numericTenantId <= 0) {
    throw new Error(`Invalid tenantId: ${tenantId}`);
  }

  const now = Math.floor(Date.now() / 1000);
  const periodStart = currentPeriodStart ?? now;
  const periodDays = normalizedInterval === 'year' ? 365 : 30;
  const periodEnd = currentPeriodEnd ?? periodStart + periodDays * 24 * 60 * 60;
  const qty = Math.max(1, Math.trunc(Number(quantity) || 1));

  return {
    id: eventId || `evt_e2e_upd_${crypto.randomUUID().replace(/-/g, '')}`,
    object: 'event',
    type: 'customer.subscription.updated',
    created: now,
    data: {
      object: {
        id: subscriptionId || `sub_e2e_${numericTenantId}`,
        object: 'subscription',
        customer: customerId || `cus_e2e_${numericTenantId}`,
        status,
        current_period_start: periodStart,
        current_period_end: periodEnd,
        trial_end: trialEnd,
        cancel_at_period_end: Boolean(cancelAtPeriodEnd),
        metadata: {
          tenant_id: String(numericTenantId),
          plan_code: normalizedPlan,
          interval: normalizedInterval,
        },
        items: {
          data: [
            {
              quantity: qty,
              price: {
                id: priceId || `price_e2e_${normalizedPlan}_${normalizedInterval}`,
                recurring: {
                  interval: normalizedInterval,
                },
              },
            },
          ],
        },
      },
    },
  };
}

/**
 * Builds a Stripe `customer.subscription.deleted` event for immediate downgrade to Free.
 * Defaults current_period_end to the past so server/internal/services/billing_service.go
 * resolves effectivePlanCode='free' immediately upon cancellation.
 */
export function buildSubscriptionDeletedEvent({
  tenantId,
  planCode = 'pro',
  interval = 'month',
  customerId,
  subscriptionId,
  priceId,
  eventId,
  currentPeriodStart,
  currentPeriodEnd,
} = {}) {
  const numericTenantId = Number(tenantId);
  if (!Number.isInteger(numericTenantId) || numericTenantId <= 0) {
    throw new Error(`Invalid tenantId: ${tenantId}`);
  }

  const now = Math.floor(Date.now() / 1000);
  const periodEnd = currentPeriodEnd ?? now - 60;
  const periodStart = currentPeriodStart ?? periodEnd - 30 * 24 * 60 * 60;

  return {
    id: eventId || `evt_e2e_del_${crypto.randomUUID().replace(/-/g, '')}`,
    object: 'event',
    type: 'customer.subscription.deleted',
    created: now,
    data: {
      object: {
        id: subscriptionId || `sub_e2e_${numericTenantId}`,
        object: 'subscription',
        customer: customerId || `cus_e2e_${numericTenantId}`,
        status: 'canceled',
        current_period_start: periodStart,
        current_period_end: periodEnd,
        trial_end: null,
        cancel_at_period_end: false,
        metadata: {
          tenant_id: String(numericTenantId),
          plan_code: String(planCode).toLowerCase().trim(),
          interval: String(interval).toLowerCase().trim(),
        },
        items: {
          data: [
            {
              quantity: 1,
              price: {
                id: priceId || `price_e2e_${String(planCode).toLowerCase().trim()}_${interval}`,
                recurring: {
                  interval: String(interval).toLowerCase().trim(),
                },
              },
            },
          ],
        },
      },
    },
  };
}

export function buildSignedStripeWebhook(event, secret, timestampSeconds) {
  const signed = signStripePayload(event, secret, timestampSeconds);
  return {
    event,
    rawBody: signed.rawBody,
    timestamp: signed.timestamp,
    signature: signed.signature,
    headers: {
      'Content-Type': 'application/json',
      'Stripe-Signature': signed.header,
    },
  };
}
