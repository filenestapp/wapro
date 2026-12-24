// Issue #120: Pro trial permissions across the panel tabs, sign-in, refresh, offline and logout.
//
// Plan matrices are read from server/internal/services/billing_service.go, so these checks hold
// on the branch base (Pro without Flows and Auto-forward) and on the #122 policy. Set
// WAPRO_PRO_AUTOMATION_POLICY=target (or baseline) to require one policy in isolated validation.
// All network calls are synthetic (apiClient.request is mocked); nothing is sent.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_NAV_GROUPS, isPageAllowed, pickGroupPage } from '../../src/components/navGroups';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  normalizeExtensionPermissions,
  type ExtensionPermissionSet,
} from '../../src/config/extensionPermissions';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import {
  billingService,
  cacheSubscriptionSnapshot,
  getCachedSubscriptionSnapshot,
  getValidOfflineEntitlementLease,
  handleEmailVerificationRequired,
  type SubscriptionSnapshot,
} from '../../src/services/billingService';

type Flags = Record<string, boolean>;
type PlanMatrix = { pages: Flags; operations: Flags };

const BILLING_GO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../server/internal/services/billing_service.go');

function parseFlags(block: string, name: 'Pages' | 'Operations'): Flags {
  const start = block.indexOf(`${name}: map[string]bool{`);
  if (start < 0) throw new Error(`${name} block not found`);
  const body = block.slice(start, block.indexOf('},', start));
  const flags: Flags = {};
  for (const m of body.matchAll(/"([^"]+)":\s*(true|false)/g)) flags[m[1]] = m[2] === 'true';
  return flags;
}

function serverPlans(): Record<'free' | 'pro' | 'business', PlanMatrix> {
  const src = readFileSync(BILLING_GO, 'utf8');
  const fn = src.slice(src.indexOf('func entitlementsForPlanCode('));
  const biz = fn.slice(fn.indexOf('case PlanCodeBusiness:'), fn.indexOf('case PlanCodePro:'));
  const pro = fn.slice(fn.indexOf('case PlanCodePro:'), fn.indexOf('default:'));
  const free = fn.slice(fn.indexOf('default:'));
  const matrix = (b: string) => ({ pages: parseFlags(b, 'Pages'), operations: parseFlags(b, 'Operations') });
  return { free: matrix(free), pro: matrix(pro), business: matrix(biz) };
}

const PLANS = serverPlans();
const TABS = ALL_NAV_GROUPS.flatMap((g) => g.pages.map((p) => p.id));
const allowedTabs = (pages: Flags) => TABS.filter((id) => isPageAllowed(pages, id)).sort();
const allowedOps = (ops: Flags) => Object.keys(ops).filter((k) => ops[k]).sort();
const minus = (all: string[], ...drop: string[][]) => all.filter((k) => !drop.flat().includes(k)).sort();

const FREE_TABS = ['contacts', 'dashboard', 'message-templates', 'settings'];
// A signed-in Free workspace also gets the limited bulk sends (contract §4.1.2). The client's own
// defaults, for guests and unconfirmed sessions, do not.
const SIGNED_IN_FREE_TABS = [...FREE_TABS, 'bulk-message'].sort();
const LOCKED_FREE = {
  pages: { ...PLANS.free.pages, 'bulk-message': false },
  operations: { ...PLANS.free.operations, 'bulk-message:send': false, 'bulk-message:create': false },
};
const INTEGRATION_TABS = ['credentials', 'plugins'];
const INTEGRATION_OPS = ['credentials:update', 'plugins:create', 'plugins:delete', 'plugins:update'];
const AUTOMATION_TABS = ['message-forwarding', 'workflow'];
const AUTOMATION_OPS = ['message-forwarding:update', 'workflow:create', 'workflow:delete', 'workflow:update'];

function proPolicy(): { policy: 'target' | 'baseline'; tabs: string[]; ops: string[] } {
  const observed = PLANS.pro.pages.workflow ? 'target' : 'baseline';
  const wanted = process.env.WAPRO_PRO_AUTOMATION_POLICY;
  if (wanted && wanted !== observed) {
    throw new Error(`WAPRO_PRO_AUTOMATION_POLICY=${wanted} but server Pro policy is ${observed}`);
  }
  const allOps = allowedOps(PLANS.business.operations);
  return observed === 'target'
    ? { policy: observed, tabs: minus(TABS, INTEGRATION_TABS), ops: minus(allOps, INTEGRATION_OPS) }
    : { policy: observed, tabs: minus(TABS, INTEGRATION_TABS, AUTOMATION_TABS), ops: minus(allOps, INTEGRATION_OPS, AUTOMATION_OPS) };
}

function jwtWith(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(claims)}.synthetic`;
}

function snapshotFor(plan: 'free' | 'pro' | 'business', overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const m = PLANS[plan];
  return {
    tenantId: 7, planCode: plan, effectivePlanCode: plan, planName: plan, status: plan === 'pro' ? 'trialing' : 'active',
    billingInterval: 'month', seatLimit: 1, seatsUsed: 1, aiCreditsLimit: 2000, aiCreditsUsed: 0, aiCreditsRemaining: 2000,
    storageLimitMb: 2048, periodKey: '2026-12', cancelAtPeriodEnd: false, hasStripeCustomer: false,
    features: {}, pages: { ...m.pages }, operations: { ...m.operations },
    entitlementToken: jwtWith({ exp, plan, status: 'trialing', pages: m.pages, operations: m.operations }),
    entitlementExpiresAt: exp,
    ...overrides,
  };
}

// A restricted member: the role denies Bulk messages and its send operation.
function restrictedMember(plan: PlanMatrix): ExtensionPermissionSet {
  return {
    pages: { ...plan.pages, 'bulk-message': false },
    operations: { ...plan.operations, 'bulk-message:send': false },
  };
}

function captureUpdates(): ExtensionPermissionSet[] {
  const seen: ExtensionPermissionSet[] = [];
  const listener = (e: Event) => seen.push((e as CustomEvent<ExtensionPermissionSet>).detail);
  window.addEventListener('auth:permissions-updated', listener);
  cleanups.push(() => window.removeEventListener('auth:permissions-updated', listener));
  return seen;
}

function mockApi(routes: Record<string, () => unknown>) {
  const calls: string[] = [];
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string) => {
    calls.push(path);
    const handler = routes[path];
    if (!handler) throw new Error(`unexpected request ${path}`);
    return { code: 0, data: handler() };
  }) as typeof apiClient.request);
  return calls;
}

function startProSession() {
  const user = { id: 4, externalId: 'seat@c.us', role: 'user' };
  const permissions = restrictedMember(PLANS.pro);
  localStorage.setItem('wa-plus-auth-token', 'synthetic-access-token');
  localStorage.setItem('wapro-auth-session', JSON.stringify({ user, tenant: { id: 7 }, permissions }));
  cacheSubscriptionSnapshot(snapshotFor('pro'));
  expect(authService.restoreSession(user.externalId)).toBe(true);
}

let cleanups: Array<() => void> = [];

beforeEach(() => {
  localStorage.clear();
  cleanups = [];
});

afterEach(() => {
  cleanups.forEach((c) => c());
  authService.stopPermissionsUpdate();
  apiClient.setAuthToken(null);
  authService._state.isAuthenticated = false;
  authService._state.userAuth = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('#120 panel tab matrix against the server plan policy', () => {
  it('has 17 panel entries and a closed 16-page / 36-operation catalog on every plan', () => {
    expect(TABS).toHaveLength(17);
    expect(new Set(TABS).size).toBe(17);
    for (const plan of ['free', 'pro', 'business'] as const) {
      expect(Object.keys(PLANS[plan].pages).sort()).toEqual(Object.keys(defaultExtensionPages).sort());
      expect(Object.keys(PLANS[plan].operations).sort()).toEqual(Object.keys(defaultExtensionOperations).sort());
    }
    expect(Object.keys(defaultExtensionPages)).toHaveLength(16);
    expect(Object.keys(defaultExtensionOperations)).toHaveLength(36);
  });

  it('keeps fail-closed client defaults equal to the server Free plan without bulk sends', () => {
    expect(defaultExtensionPages).toEqual(LOCKED_FREE.pages);
    expect(defaultExtensionOperations).toEqual(LOCKED_FREE.operations);
    expect(allowedTabs(normalizeExtensionPermissions().pages)).toEqual(FREE_TABS);
  });

  it('maps Free 5/17, Business 17/17 and Pro to the exact policy matrix', () => {
    const { policy, tabs, ops } = proPolicy();
    expect(allowedTabs(PLANS.free.pages)).toEqual(SIGNED_IN_FREE_TABS);
    expect(allowedTabs(PLANS.business.pages)).toEqual([...TABS].sort());
    expect(allowedOps(PLANS.business.operations)).toHaveLength(36);
    expect(allowedTabs(PLANS.pro.pages)).toEqual(tabs);
    expect(allowedOps(PLANS.pro.operations)).toEqual(ops);
    expect(tabs).toHaveLength(policy === 'target' ? 15 : 13);
    expect(ops).toHaveLength(policy === 'target' ? 32 : 28);
  });

  it('grants Flows and Auto-forward together and never the Business integrations on Pro', () => {
    const { pages, operations } = PLANS.pro;
    for (const k of [...AUTOMATION_TABS, ...AUTOMATION_OPS]) expect({ [k]: pages[k] ?? operations[k] }).toEqual({ [k]: pages.workflow });
    for (const k of INTEGRATION_TABS) expect(isPageAllowed(pages, k)).toBe(false);
    for (const k of INTEGRATION_OPS) expect(operations[k]).toBe(false);
  });

  it('opens Automation on Rules for Pro, locks the whole group on Free, and Rules follows Quick replies', () => {
    const automation = ALL_NAV_GROUPS.find((g) => g.id === 'automation')!;
    expect(automation.pages.map((p) => p.id)).toEqual(['auto-reply', 'workflow', 'message-forwarding']);
    expect(pickGroupPage(automation, PLANS.free.pages, null)).toBeNull();
    expect(pickGroupPage(automation, PLANS.pro.pages, 'workflow')).toBe(PLANS.pro.pages.workflow ? 'workflow' : 'auto-reply');
    expect(isPageAllowed({ ...PLANS.pro.pages, 'knowledge-base': false }, 'auto-reply')).toBe(false);
    expect(pickGroupPage(automation, PLANS.business.pages, 'message-forwarding')).toBe('message-forwarding');
  });

  it('gives a signed-out guest Free plus the contract guest Bulk allowance (5/17)', () => {
    apiClient.setAuthToken(null);
    return authService.getPermissions().then((p) => {
      expect(allowedTabs(p.pages)).toEqual([...FREE_TABS, 'bulk-message'].sort());
      expect(p.operations['workflow:create']).toBe(false);
    });
  });
});

it('restores the bound WhatsApp seat and its eligible tabs when the panel reopens', async () => {
  const { websocketService } = await import('../../src/services/websocketService');
  vi.spyOn(websocketService, 'connect').mockRejectedValue(new Error('synthetic offline transport'));
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  const identity = (id: number, externalId: string) => ({
    user: { id, externalId, role: id === 1 ? 'owner' : 'user' },
    tenant: { id: 7, name: 'Fixture' },
    token: 'seat-fixture-' + id, permissions: PLANS.pro, subscription: snapshotFor('pro'),
  });
  const calls = mockApi({
    '/auth/login': () => identity(1, 'acct:1'),
    '/auth/bind-whatsapp': () => identity(2, 'seat@c.us'),
  });
  try {
    await authService.login({ email: 'owner@example.invalid', password: 'fixture' });
    const bound = await authService.bindWhatsApp({ id: 'seat@c.us' } as Parameters<typeof authService.bindWhatsApp>[0]);
    expect(bound.user.id).toBe(2);
    const seen = captureUpdates();
    expect(authService.restoreSession('seat@c.us')).toBe(true);
    expect(authService.getUserId()).toBe(2);
    expect(allowedTabs(seen.at(-1)!.pages)).toEqual(proPolicy().tabs);
    expect(authService.restoreSession('another@c.us')).toBe(true);
    expect(allowedTabs(seen.at(-1)!.pages)).toEqual(FREE_TABS);
    expect(calls).toEqual(['/auth/login', '/auth/bind-whatsapp']);
  } finally {
    authService.logout();
    authService.cleanup();
  }
});

describe('#120 sign-in, refresh, offline and logout sequence', () => {
  it('unlocks a previously locked signed-in session on the next permissions refresh', async () => {
    startProSession();
    let reply: PlanMatrix = PLANS.free;
    mockApi({ '/auth/permissions': () => reply });
    const seen = captureUpdates();

    const before = await authService.getPermissions();
    expect(allowedTabs(before.pages)).toEqual(SIGNED_IN_FREE_TABS);
    reply = PLANS.pro;
    const after = await authService.getPermissions();
    expect(allowedTabs(after.pages)).toEqual(proPolicy().tabs);
    expect(seen.map((p) => allowedTabs(p.pages).length)).toEqual([5, proPolicy().tabs.length]);
  });

  it('keeps role denials from /auth/permissions in authService state', async () => {
    startProSession();
    mockApi({ '/auth/permissions': () => restrictedMember(PLANS.pro) });
    const p = await authService.getPermissions();
    expect(p.pages['bulk-message']).toBe(false);
    expect(p.operations['bulk-message:send']).toBe(false);
    expect(authService._state.lastPermissions?.pages['bulk-message']).toBe(false);
  });

  it('keeps the role denial after the subscription phase of a background poll', async () => {
    vi.useFakeTimers();
    startProSession();
    const calls = mockApi({
      '/auth/permissions': () => restrictedMember(PLANS.pro),
      '/billing/subscription': () => snapshotFor('pro'),
    });
    const seen = captureUpdates();

    authService.startPermissionsUpdate();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(calls).toEqual(['/auth/permissions', '/billing/subscription']);
    expect(seen.length).toBeGreaterThan(0);
    for (const update of seen) {
      expect(update.pages['bulk-message']).toBe(false);
      expect(update.operations['bulk-message:send']).toBe(false);
      expect(update.pages['knowledge-base']).toBe(true);
    }
    expect(authService._state.lastPermissions?.pages['bulk-message']).toBe(false);
  });

  it('does not publish paid permissions for a token without a session', async () => {
    apiClient.setAuthToken('synthetic-access-token');
    mockApi({ '/auth/permissions': () => PLANS.business });
    expect(await authService.getPermissions()).toEqual(LOCKED_FREE);
  });

  it('never grants a plan-only lease without matching cached role permissions', async () => {
    apiClient.setAuthToken('synthetic-access-token');
    cacheSubscriptionSnapshot(snapshotFor('pro'));
    mockApi({});
    vi.mocked(apiClient.request).mockRejectedValue(new Error('synthetic offline'));
    const p = await authService.getPermissions();
    expect(allowedTabs(p.pages)).toEqual(FREE_TABS);
    expect(p.pages['bulk-message']).toBe(false);
  });

  it('falls back to Free when the lease is expired or missing', async () => {
    apiClient.setAuthToken('synthetic-access-token');
    const past = Math.floor(Date.now() / 1000) - 60;
    cacheSubscriptionSnapshot(snapshotFor('pro', { entitlementExpiresAt: past, entitlementToken: jwtWith({ exp: past, plan: 'pro' }) }));
    vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('synthetic offline'));
    expect(getValidOfflineEntitlementLease()).toBeNull();
    expect(allowedTabs((await authService.getPermissions()).pages)).toEqual(FREE_TABS);
    cacheSubscriptionSnapshot(null);
    expect(allowedTabs((await authService.getPermissions()).pages)).toEqual(FREE_TABS);
  });

  it('treats an expired trial snapshot as Free even though the stored plan is still pro', async () => {
    mockApi({ '/billing/subscription': () => snapshotFor('free', { planCode: 'pro', status: 'trialing', effectivePlanCode: 'free' }) });
    const snap = await billingService.getSubscription();
    expect(snap?.planCode).toBe('pro');
    expect(snap?.effectivePlanCode).toBe('free');
    expect(allowedTabs(normalizeExtensionPermissions(snap!).pages)).toEqual(SIGNED_IN_FREE_TABS);
  });

  it('drops paid access and the lease at once when verification becomes required', async () => {
    cacheSubscriptionSnapshot(snapshotFor('pro'));
    expect(getValidOfflineEntitlementLease()).not.toBeNull();
    vi.useFakeTimers();
    mockApi({ '/billing/subscription': () => snapshotFor('pro', { ...PLANS.free, effectivePlanCode: 'free', emailVerificationRequired: true, entitlementToken: '', entitlementExpiresAt: 0 }) });
    const seen = captureUpdates();
    handleEmailVerificationRequired();
    expect(allowedTabs(seen[0].pages)).toEqual(FREE_TABS);
    expect(getValidOfflineEntitlementLease()).toBeNull();
    expect(getCachedSubscriptionSnapshot()?.planCode).toBe('pro');
    await vi.runAllTimersAsync();
    expect(getCachedSubscriptionSnapshot()?.emailVerificationRequired).toBe(true);
  });

  it('ignores a subscription reply that started before an account switch', async () => {
    let release!: (v: unknown) => void;
    vi.spyOn(apiClient, 'request').mockImplementation((() => new Promise((r) => { release = r; })) as typeof apiClient.request);
    const pending = billingService.getSubscription();
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
    release({ code: 0, data: snapshotFor('business') });
    await pending;
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });

  it('logout clears the lease and publishes signed-out Free permissions', () => {
    apiClient.setAuthToken('synthetic-access-token');
    cacheSubscriptionSnapshot(snapshotFor('business'));
    vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('no requests expected'));
    const seen = captureUpdates();
    authService.logout();
    expect(getCachedSubscriptionSnapshot()).toBeNull();
    expect(getValidOfflineEntitlementLease()).toBeNull();
    expect(allowedTabs(seen.at(-1)!.pages)).toEqual([...FREE_TABS, 'bulk-message'].sort());
    expect(apiClient.getAuthToken()).toBeNull();
  });

  it('reports exhausted AI credits as a quota paywall without locking AI tabs', async () => {
    mockApi({ '/billing/subscription': () => snapshotFor('pro', { aiCreditsUsed: 2000, aiCreditsRemaining: 0 }) });
    const snap = normalizeExtensionPermissions((await billingService.getSubscription())!);
    expect(isPageAllowed(snap.pages, 'ai-analysis')).toBe(true);
    expect(snap.operations['ai-analysis:run']).toBe(true);
    expect(snap.operations.translate).toBe(true);

    const paywalls: Array<{ status: number; code: string }> = [];
    const onPaywall = (e: Event) => paywalls.push((e as CustomEvent).detail);
    window.addEventListener('billing:paywall-required', onPaywall);
    cleanups.push(() => window.removeEventListener('billing:paywall-required', onPaywall));
    new APIError('quota', 429, 'AI_QUOTA_EXCEEDED', { feature: 'ai.translator', remaining: 0, limit: 2000 });
    new APIError('upgrade', 402, 'UPGRADE_REQUIRED', { feature: 'plugins_webhooks' });
    expect(paywalls.map((p) => `${p.status} ${p.code}`)).toEqual(['429 AI_QUOTA_EXCEEDED', '402 UPGRADE_REQUIRED']);
  });
});

describe('role-bound session recovery', () => {
  const session = (id: number, permissions: PlanMatrix) => ({
    user: { id: 4, externalId: 'seat@c.us', role: 'user' },
    tenant: { id, name: 'Synthetic workspace' },
    token: 'fixture-' + id,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    permissions,
  });

  const signIn = () => authService.login({ email: 'qa@example.invalid', password: 'fixture' });

  beforeEach(async () => {
    const { websocketService } = await import('../../src/services/websocketService');
    vi.spyOn(websocketService, 'connect').mockRejectedValue(new Error('no realtime in unit tests'));
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  });

  afterEach(() => {
    authService.logout();
    authService.cleanup();
  });

  it('keeps a role outage through login, lease, offline and incomplete retries until a fresh read', async () => {
    const blocked = { ...PLANS.business, roleUnavailable: true };
    const plan = snapshotFor('business');
    const restricted = restrictedMember(PLANS.business);
    let reply: unknown = null;
    const denied = () => {
      const current = authService.getState().lastPermissions!;
      expect(current.roleUnavailable).toBe(true);
      expect([...Object.values(current.pages), ...Object.values(current.operations)].some(Boolean)).toBe(false);
    };
    let login: unknown = { ...session(7, blocked), subscription: plan };
    mockApi({
      '/auth/login': () => login,
      '/auth/permissions': () => {
        if (!reply) throw new Error('offline');
        return reply;
      },
    });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    denied();
    cacheSubscriptionSnapshot(plan);
    expect(authService.restoreSession('seat@c.us')).toBe(true);
    denied();
    await authService.getPermissions();
    denied();
    reply = { pages: {}, operations: {} };
    await authService.getPermissions();
    denied();
    reply = restricted;
    expect(await authService.getPermissions()).toEqual(restricted);
    reply = blocked;
    await authService.getPermissions();
    denied();
    login = session(8, blocked);
    await signIn();
    denied();
    authService.logout();
    expect(authService.getState().lastPermissions?.roleUnavailable).toBeUndefined();
  });

  it('ignores a late retry from a different workspace', async () => {
    const blocked = { ...PLANS.business, roleUnavailable: true };
    let release!: () => void;
    const late = new Promise(resolve => { release = () => resolve({ data: PLANS.business }); });
    vi.spyOn(apiClient, 'request').mockResolvedValueOnce({ data: session(7, blocked) } as any)
      .mockReturnValueOnce(late as any).mockResolvedValueOnce({ data: session(8, blocked) } as any);
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    const pending = authService.getPermissions();
    await signIn();
    release();
    expect((await pending).roleUnavailable).toBe(true);
    expect(authService.getState().lastPermissions?.pages.contacts).toBe(false);
  });

  it('applies revocation before a later snapshot and after offline restore', async () => {
    const plan = snapshotFor('business');
    const role = restrictedMember(PLANS.business);
    mockApi({
      '/auth/login': () => ({ ...session(7, PLANS.business), subscription: plan }),
      '/auth/permissions': () => role,
      '/billing/subscription': () => plan,
    });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    await billingService.getSubscription();
    await authService.getPermissions();
    await billingService.getSubscription();
    expect(authService.restoreSession('seat@c.us')).toBe(true);
    const restored = authService.getState().lastPermissions!;
    expect(restored.pages['bulk-message']).toBe(false);
    expect(restored.operations['bulk-message:send']).toBe(false);
    expect(restored.pages.workflow).toBe(true);
    cacheSubscriptionSnapshot(snapshotFor('free'));
    expect(authService.getState().lastPermissions?.pages.workflow).toBe(false);
    cacheSubscriptionSnapshot(plan);
    expect(authService.getState().lastPermissions?.pages.workflow).toBe(false);
    await authService.getPermissions();
    expect(authService.getState().lastPermissions?.pages.workflow).toBe(true);
  });

  it('caps a broad permissions reply before publishing, even if the next billing read fails', async () => {
    mockApi({
      '/auth/login': () => ({ ...session(7, PLANS.free), subscription: snapshotFor('free') }),
      '/auth/permissions': () => PLANS.business,
      '/billing/subscription': () => { throw new Error('billing unavailable'); },
    });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    const seen = captureUpdates();
    const permissions = await authService.getPermissions();
    await expect(billingService.getSubscription()).rejects.toThrow('billing unavailable');
    expect(permissions).toEqual(PLANS.free);
    expect(seen).toEqual([PLANS.free]);
    expect(JSON.parse(localStorage.getItem('wapro-auth-session')!).permissions).toEqual(PLANS.free);
  });

  it('restores only the latest confirmed grants on a plan change without waiting for the next poll', async () => {
    const role = restrictedMember(PLANS.business);
    mockApi({
      '/auth/login': () => ({ ...session(7, role), subscription: snapshotFor('business') }),
      '/auth/permissions': () => role,
    });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    cacheSubscriptionSnapshot(snapshotFor('free'));
    const seen = captureUpdates();
    await authService.getPermissions();
    // The plan allows limited bulk sends, the role still does not.
    expect(allowedTabs(seen.at(-1)!.pages)).toEqual(FREE_TABS);
    cacheSubscriptionSnapshot(snapshotFor('business'));
    expect(seen.at(-1)).toEqual(role);
    expect(JSON.parse(localStorage.getItem('wapro-auth-session')!).permissions).toEqual(role);
    cacheSubscriptionSnapshot(snapshotFor('free'));
    cacheSubscriptionSnapshot(snapshotFor('business'));
    expect(seen.at(-1)).toEqual(role);
    expect(seen.every(p => !p.operations['bulk-message:send'])).toBe(true);
  });

  it('discards the online permission ceiling on logout, tenant switch or failed role refresh', async () => {
    const business = snapshotFor('business');
    let login: unknown = { ...session(7, PLANS.business), subscription: business };
    mockApi({
      '/auth/login': () => login,
      '/auth/permissions': () => { throw new Error('offline'); },
    });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    await authService.getPermissions();
    cacheSubscriptionSnapshot(snapshotFor('free'));
    cacheSubscriptionSnapshot(business);
    expect(authService.getState().lastPermissions).toEqual(PLANS.free);
    login = session(8, PLANS.free);
    await signIn();
    cacheSubscriptionSnapshot({ ...business, tenantId: 8 });
    expect(authService.getState().lastPermissions).toEqual(PLANS.free);
    authService.logout();
    cacheSubscriptionSnapshot(business);
    expect(authService.getState().lastPermissions?.pages.credentials).toBe(false);
  });

  it('rejects a lease for another tenant or WhatsApp seat', async () => {
    mockApi({ '/auth/login': () => ({ ...session(7, PLANS.business), subscription: snapshotFor('business') }) });
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    expect(authService.restoreSession('different@c.us')).toBe(true);
    expect(authService.getState().lastPermissions?.pages.credentials).toBe(false);
    cacheSubscriptionSnapshot(snapshotFor('business', { tenantId: 8 }));
    expect(authService.restoreSession('seat@c.us')).toBe(true);
    expect(authService.getState().lastPermissions?.pages.credentials).toBe(false);
  });

  it.each(['success', 'failure'])('ignores superseded role reads on late %s', async outcome => {
    startProSession();
    let finish!: () => void;
    const older = new Promise((resolve, reject) => {
      finish = () => outcome === 'success' ? resolve({ data: PLANS.business }) : reject(new Error('offline'));
    });
    vi.spyOn(apiClient, 'request').mockReturnValueOnce(older as any)
      .mockResolvedValueOnce({ data: restrictedMember(PLANS.business) } as any);
    const pending = authService.getPermissions();
    const latest = await authService.getPermissions();
    finish();
    expect(await pending).toEqual(latest);
    expect(authService.getState().lastPermissions?.pages['bulk-message']).toBe(false);
  });

  it('installs destination identity and permissions and rejects delayed plan data on a sign-in to another workspace', async () => {
    const destination = session(8, PLANS.free);
    const source = { ...session(7, PLANS.business), subscription: snapshotFor('business') };
    let release!: () => void;
    const late = new Promise(resolve => { release = () => resolve({ data: source.subscription }); });
    vi.spyOn(apiClient, 'request').mockResolvedValueOnce({ data: source } as any)
      .mockReturnValueOnce(late as any).mockResolvedValueOnce({ data: destination } as any);
    await authService.login({ email: 'qa@example.invalid', password: 'fixture' });
    const pending = billingService.getSubscription();
    await signIn();
    release();
    expect(await pending).toBeNull();
    expect(getCachedSubscriptionSnapshot()).toBeNull();
    expect(authService.getState().userAuth?.tenant?.id).toBe(8);
    expect(authService.getState().lastPermissions).toEqual(PLANS.free);
    expect(JSON.parse(localStorage.getItem('wapro-auth-session')!).tenant.id).toBe(8);
    expect(apiClient.getAuthToken()).toBe(destination.token);
  });
});
