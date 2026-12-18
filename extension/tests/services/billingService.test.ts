import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  billingService,
  cacheSubscriptionSnapshot,
  getValidOfflineEntitlementLease,
  type SubscriptionSnapshot,
} from '../../src/services/billingService';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';

function createJwtWithExp(exp: number, extra: Record<string, unknown> = {}): string {
  const encode = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp, ...extra })}.signature`;
}

function createSampleSnapshot(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  return {
    tenantId: 7,
    planCode: 'pro',
    effectivePlanCode: 'pro',
    planName: 'Pro',
    status: 'trialing',
    billingInterval: 'month',
    seatLimit: 1,
    seatsUsed: 1,
    aiCreditsLimit: 2000,
    aiCreditsUsed: 10,
    aiCreditsRemaining: 1990,
    storageLimitMb: 2048,
    periodKey: '2026-12',
    trialEndsAt: '2026-12-30T00:00:00Z',
    cancelAtPeriodEnd: false,
    hasStripeCustomer: false,
    features: { cloud_sync: true, bulk_campaigns: true, ai: true },
    pages: { dashboard: true, contacts: true, 'bulk-message': true, settings: true },
    operations: { 'contacts:sync': true, 'bulk-message:send': true },
    entitlementToken: createJwtWithExp(futureExp, {
      plan: 'pro',
      status: 'trialing',
      pages: { dashboard: true, contacts: true, 'bulk-message': true, settings: true },
      operations: { 'contacts:sync': true, 'bulk-message:send': true },
    }),
    entitlementExpiresAt: futureExp,
    ...overrides,
  };
}

describe('billingService & offline entitlement lease', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('returns null when no cached entitlement lease exists (fail-closed Free defaults)', () => {
    expect(getValidOfflineEntitlementLease(1_700_000_000)).toBeNull();
  });

  it('returns leased Pro permissions when 24h signed entitlementToken is unexpired', () => {
    const nowSec = 1_700_000_000;
    const validExp = nowSec + 3600;
    const snapshot = createSampleSnapshot({
      entitlementExpiresAt: validExp,
      entitlementToken: createJwtWithExp(validExp, {
        plan: 'pro',
        status: 'active',
        pages: { 'bulk-message': true, workflow: true },
        operations: { 'contacts:sync': true },
      }),
    });

    cacheSubscriptionSnapshot(snapshot);
    const lease = getValidOfflineEntitlementLease(nowSec);
    expect(lease).not.toBeNull();
    expect(lease?.planCode).toBe('pro');
    expect(lease?.permissions.pages['bulk-message']).toBe(true);
    expect(lease?.permissions.operations['contacts:sync']).toBe(true);
    expect(lease?.permissions.pages.plugins).toBe(false);
  });

  it('rejects expired or malformed entitlementToken leases', () => {
    const nowSec = 1_700_000_000;
    const expiredSnapshot = createSampleSnapshot({
      entitlementExpiresAt: nowSec - 10,
      entitlementToken: createJwtWithExp(nowSec - 10),
    });
    cacheSubscriptionSnapshot(expiredSnapshot);
    expect(getValidOfflineEntitlementLease(nowSec)).toBeNull();

    cacheSubscriptionSnapshot(createSampleSnapshot({ entitlementToken: 'not-a-jwt' }));
    expect(getValidOfflineEntitlementLease(nowSec)).toBeNull();
  });

  it('validates external redirect URLs before opening checkout or portal links', () => {
    expect(() => billingService.openExternalUrl('javascript:alert(1)')).toThrow();
    expect(() => billingService.openExternalUrl('http://insecure.example.com')).toThrow();
  });
});

describe('APIError paywall & quota event interception', () => {
  it('dispatches billing:paywall-required for 402 UPGRADE_REQUIRED and SEAT_LIMIT_REACHED', () => {
    const received: any[] = [];
    const listener = (event: Event) => received.push((event as CustomEvent).detail);
    window.addEventListener('billing:paywall-required', listener);

    new APIError('Upgrade required', 402, 'UPGRADE_REQUIRED', { feature: 'cloud_sync' }, true);
    new APIError('Seat limit reached', 402, 'SEAT_LIMIT_REACHED', {}, true);
    new APIError('AI credits exhausted', 429, 'AI_QUOTA_EXCEEDED', { remaining: 0, limit: 50 }, true);

    window.removeEventListener('billing:paywall-required', listener);

    expect(received).toHaveLength(3);
    expect(received[0]).toMatchObject({ status: 402, code: 'UPGRADE_REQUIRED', feature: 'cloud_sync' });
    expect(received[1]).toMatchObject({ status: 402, code: 'SEAT_LIMIT_REACHED' });
    expect(received[2]).toMatchObject({ status: 429, code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50 });
  });
});

describe('authService commercial fail-closed offline fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('never issues a synthetic offline-token when network identify fails', async () => {
    vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('Network offline'));

    const res = await authService.identify(
      { id: '12345@c.us', name: 'Tester', phone: '12345' } as any,
      'en',
      false
    );

    expect(res.token).toBe('');
    expect(res.token).not.toBe('offline-token');
    expect(res.guest).toBe(true);
    // Contract §4.1.2: guests keep BulkMessage within the client-side cap (10 recipients, 3/day).
    expect(res.permissions.pages['bulk-message']).toBe(true);
    expect(res.permissions.operations['bulk-message:send']).toBe(true);
    expect(res.permissions.operations['contacts:sync']).toBe(false);
    expect(res.permissions.pages.workflow).toBe(false);

    authService.cleanup();
  });
});
