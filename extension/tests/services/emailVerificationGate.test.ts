import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  websocketService: { isConnected: vi.fn(() => false), request: vi.fn() },
}));
vi.mock('../../src/services/websocketService', () => ({ websocketService: mocks.websocketService }));

import { APIClient, EMAIL_VERIFICATION_REQUIRED_EVENT, apiClient } from '../../src/services/apiClient';
import {
  SUBSCRIPTION_STORAGE_KEY,
  billingService,
  getCachedSubscriptionSnapshot,
  getValidOfflineEntitlementLease,
  markEmailVerified,
} from '../../src/services/billingService';
import { authService } from '../../src/services/authService';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const gate = { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify the account email first.' };
const refuse = () => window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const restricted = {
  planCode: 'pro', effectivePlanCode: 'free', emailVerificationRequired: true,
  operations: { 'bulk-message:send': false }, pages: { 'bulk-message': false },
};

// Contract §4.1.2: every transport reports the gate, and the cached paid lease goes at once.
describe('email verification gate in the extension', () => {
  let events: number;
  const count = () => { events += 1; };
  beforeEach(() => {
    events = 0;
    localStorage.clear();
    window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, count);
  });
  afterEach(() => {
    window.dispatchEvent(new CustomEvent('auth:session-changed'));
    window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, count);
    vi.restoreAllMocks();
    mocks.websocketService.isConnected.mockReturnValue(false);
    localStorage.clear();
  });

  it('reports a 403 over HTTP even when the caller suppresses toasts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(403, gate));
    const client = new APIClient('https://api.example.test');
    client.setAuthToken('token');
    await expect(client.request('/user/contacts', { method: 'GET', suppressErrorToast: true })).rejects.toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    expect(events).toBe(1);
  });

  it('reports a refusal that arrives over the WebSocket', async () => {
    mocks.websocketService.isConnected.mockReturnValue(true);
    mocks.websocketService.request.mockRejectedValue(new Error(JSON.stringify(gate)));
    const client = new APIClient('https://api.example.test');
    client.setAuthToken('token');
    await client.request('/user/contacts', { method: 'GET' }).catch(() => null);
    expect(events).toBe(1);
  });

  it('drops the cached lease, switches permissions to Free and ignores replies from before', async () => {
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ planCode: 'pro', entitlementToken: 'x.y.z', entitlementExpiresAt: 9999999999, operations: { bulkSend: true } }));
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    authService._emitPermissionsUpdated({ pages: {}, operations: { bulkSend: true } } as any);
    const releases: Array<(value: unknown) => void> = [];
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise((resolve) => { releases.push(resolve); }) as any);

    const stale = billingService.getSubscription();
    window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
    const cached = getCachedSubscriptionSnapshot();
    expect(cached?.planCode).toBe('pro');
    expect(cached?.entitlementToken).toBeUndefined();
    expect(authService._state.lastPermissions).toEqual(authService.getDefaultPermissionSet());

    // The reply started before the refusal is dropped as a whole.
    releases[0]({ code: 0, data: { planCode: 'pro', effectivePlanCode: 'pro', entitlementToken: 'old.lease.sig', entitlementExpiresAt: 9999999999, operations: { bulkSend: true } } });
    await stale;
    expect(getCachedSubscriptionSnapshot()?.entitlementToken).toBeUndefined();
    expect(getCachedSubscriptionSnapshot()?.operations).toEqual(authService.getDefaultPermissionSet().operations);
    expect(getCachedSubscriptionSnapshot()?.emailVerificationRequired).toBe(true);
    expect(authService._state.lastPermissions).toEqual(authService.getDefaultPermissionSet());

    await tick();
    expect(releases.length).toBe(2);
    releases[1]({ code: 0, data: restricted });
    await tick();
  });

  it('publishes the gated refresh even if a second refusal arrives while loading', async () => {
    const updated = vi.fn();
    window.addEventListener('billing:subscription-updated', updated);
    try {
      const releases: Array<(value: unknown) => void> = [];
      vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise((resolve) => { releases.push(resolve); }) as any);
      refuse();
      await tick();
      refuse();
      await tick();
      expect(releases).toHaveLength(1);
      releases[0]({ code: 0, data: restricted });
      await tick();
      expect(getCachedSubscriptionSnapshot()).toEqual(restricted);
      expect(updated.mock.lastCall?.[0].detail).toEqual(restricted);
    } finally {
      window.removeEventListener('billing:subscription-updated', updated);
    }
  });

  it.each(['verified', 'new session'])('keeps a cold-cache retry until %s when refresh fails', async (change) => {
    const updated = vi.fn();
    window.addEventListener('billing:subscription-updated', updated);
    try {
      const refresh = vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('offline'));
      refuse();
      refuse();
      await tick();
      await tick();
      expect(refresh).toHaveBeenCalledTimes(1);
      const marker = getCachedSubscriptionSnapshot();
      expect(marker).toMatchObject({ effectivePlanCode: 'free', emailVerificationRequired: true });
      expect(marker).not.toHaveProperty('tenantId');
      expect(marker).not.toHaveProperty('planCode');
      expect(marker?.operations).toEqual(authService.getDefaultPermissionSet().operations);
      expect(getValidOfflineEntitlementLease()).toBeNull();
      expect(updated.mock.lastCall?.[0].detail).toEqual(marker);
      if (change === 'verified') markEmailVerified();
      else window.dispatchEvent(new CustomEvent('auth:session-changed'));
      expect(getCachedSubscriptionSnapshot()).toBeNull();
      expect(updated.mock.lastCall?.[0].detail).toBeNull();
    } finally {
      window.removeEventListener('billing:subscription-updated', updated);
    }
  });

  it('discards paid replies started after a cold refusal but before the first gated snapshot', async () => {
    const releases: Array<(value: unknown) => void> = [];
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise(resolve => releases.push(resolve)) as any);
    refuse();
    await tick();
    const stale = billingService.getSubscription();
    releases[0]({ code: 0, data: restricted });
    await tick();
    releases[1]({ code: 0, data: { planCode: 'pro', effectivePlanCode: 'pro', entitlementToken: 'stale.lease.sig' } });
    await stale;
    expect(getCachedSubscriptionSnapshot()).toEqual(restricted);
  });

  it('keeps a cold refusal through restoration of the same account and a failed refresh', async () => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user: { id: 41 }, tenant: { id: 7 } }));
    const refresh = vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('offline'));
    refuse();
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
    await tick();
    await tick();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(getCachedSubscriptionSnapshot()).toMatchObject({ effectivePlanCode: 'free', emailVerificationRequired: true });
    expect(getValidOfflineEntitlementLease()).toBeNull();
    markEmailVerified();
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });

  it('rechecks the restored account if a pre-restoration refresh was already in flight', async () => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user: { id: 41 }, tenant: { id: 7 } }));
    const release: Array<(value: unknown) => void> = [];
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise(done => { release.push(done); }) as any);
    refuse();
    await tick();
    expect(release).toHaveLength(1);
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
    await tick();
    expect(release).toHaveLength(2);
    const fresh = { planCode: 'pro', effectivePlanCode: 'pro' };
    release[1]({ code: 0, data: fresh });
    await tick();
    release[0]({ code: 0, data: restricted });
    await tick();
    expect(getCachedSubscriptionSnapshot()).toEqual(fresh);
  });

  it('refuses a cached lease when the snapshot requires verification', () => {
    const payload = btoa(JSON.stringify({ plan: 'pro', exp: 100 }));
    const cached = { planCode: 'pro', entitlementToken: `fixture.${payload}.fixture` };
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(cached));
    expect(getValidOfflineEntitlementLease(10)?.planCode).toBe('pro');
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ ...cached, emailVerificationRequired: true }));
    expect(getValidOfflineEntitlementLease(10)).toBeNull();
  });

  it.each([
    ['other workspace', 41, 8, true],
    ['other user', 42, 7, true],
    ['signed out', 41, 7, false],
  ] as const)('drops the cold marker and in-flight response on %s', async (_, userId, tenantId, isAuthenticated) => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user: { id: 41 }, tenant: { id: 7 } }));
    let resolve: (value: unknown) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise(done => { resolve = done; }) as any);
    refuse();
    await tick();
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user: { id: userId }, tenant: { id: tenantId } }));
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated } }));
    resolve({ code: 0, data: restricted });
    await tick();
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });

  it('keeps the prompt and Free access when the reload itself is refused', async () => {
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({
      planCode: 'pro', effectivePlanCode: 'pro', features: { cloud_sync: true },
      pages: { 'bulk-message': true }, operations: { 'bulk-message:send': true },
    }));
    const request = vi.spyOn(apiClient, 'request').mockImplementation(async () => {
      refuse();
      throw new Error('refused');
    });
    refuse();
    await tick();
    await tick();
    expect(request).toHaveBeenCalledTimes(1);
    expect(getCachedSubscriptionSnapshot()).toMatchObject(restricted);
    expect(getCachedSubscriptionSnapshot()?.features.cloud_sync).not.toBe(true);
  });

  it('does not restore a paid response started between two refusals', async () => {
    const releases: Array<(value: unknown) => void> = [];
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise((resolve) => { releases.push(resolve); }) as any);
    refuse();
    await tick();
    const other = billingService.getSubscription();
    refuse();
    releases[0]({ code: 0, data: restricted });
    await tick();
    releases[1]({ code: 0, data: { planCode: 'pro', entitlementToken: 'stale.lease.sig' } });
    await other;
    expect(getCachedSubscriptionSnapshot()).toEqual(restricted);
  });

  it('removes the old lease and notifies the sidebar when storage is full', () => {
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ planCode: 'pro', entitlementToken: 'x.y.z' }));
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error('quota'); });
    const updated = vi.fn();
    window.addEventListener('billing:subscription-updated', updated, { once: true });
    refuse();
    expect(localStorage.getItem(SUBSCRIPTION_STORAGE_KEY)).toBeNull();
    // The restriction itself holds until the page closes.
    expect(getCachedSubscriptionSnapshot()).toMatchObject(restricted);
    expect(getCachedSubscriptionSnapshot()).not.toHaveProperty('entitlementToken');
    expect(updated.mock.lastCall?.[0].detail).toMatchObject(restricted);
  });

  it.each(['verified', 'new session'])('discards a pending gated refresh after %s', async (change) => {
    const releases: Array<(value: unknown) => void> = [];
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise((resolve) => { releases.push(resolve); }) as any);
    refuse();
    await tick();
    refuse();
    if (change === 'verified') markEmailVerified();
    else window.dispatchEvent(new CustomEvent('auth:session-changed'));
    const fresh = billingService.getSubscription();
    const paid = { planCode: 'pro', effectivePlanCode: 'pro', entitlementToken: 'new.lease.sig' };
    releases[1]({ code: 0, data: paid });
    await fresh;
    releases[0]({ code: 0, data: restricted });
    await tick();
    expect(getCachedSubscriptionSnapshot()).toEqual(paid);
  });

  it('drops a reply that was in flight when the email got verified', async () => {
    let release: (value: unknown) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(() => new Promise((resolve) => { release = resolve; }) as any);
    const before = billingService.getSubscription();
    markEmailVerified();
    release({ code: 0, data: { planCode: 'free', emailVerificationRequired: true } });
    await before;
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });
});
