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
  markEmailVerified,
} from '../../src/services/billingService';
import { authService } from '../../src/services/authService';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const gate = { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify the account email first.' };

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
    expect(getCachedSubscriptionSnapshot()?.operations).toEqual({ bulkSend: true });
    expect(authService._state.lastPermissions).toEqual(authService.getDefaultPermissionSet());

    // The reload the gate started: only one, even if more refusals come meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 0));
    window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(releases.length).toBe(2);
    releases[1]({ code: 0, data: { planCode: 'pro', effectivePlanCode: 'free', emailVerificationRequired: true, operations: {} } });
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
