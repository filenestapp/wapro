// #135 (ZCode, test-only, disposable evidence): the #126 role-refresh finding.
//
// Every subscription cache write republishes the plan's pages and operations as
// auth:permissions-updated (billingService.cacheSubscriptionSnapshot), and workflowAccess answers
// from whatever was published last. These checks drive the real authService, billingService,
// cacheSubscriptionSnapshot and getCurrentWorkflowAccess with synthetic roles, synthetic leases and
// a fake apiClient only. Nothing is sent, no key is read and no real service is called.
//
// Hard expectations: behaviour the code already guarantees.
// Soft expectations: the role boundary a restricted member is meant to keep. Each failing one is a
// state where the role was widened; the test goes on so every state is still printed.
// Every test prints its observed states as one ROLE-REPLAY line.
//
// Run: cd <export>/extension && node_modules/.bin/vitest run tests/services/automationRoleReplay.test.ts
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { EMAIL_VERIFICATION_REQUIRED_EVENT, apiClient } from '../../src/services/apiClient';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  type ExtensionPermissionSet,
} from '../../src/config/extensionPermissions';
import { authService } from '../../src/services/authService';
import {
  billingService,
  getCachedSubscriptionSnapshot,
  getValidOfflineEntitlementLease,
  type SubscriptionSnapshot,
} from '../../src/services/billingService';
import { websocketService } from '../../src/services/websocketService';
import { getCurrentWorkflowAccess, getWorkflowAccess } from '../../src/pages/Workflows/utils/workflowAccess';

// --- Synthetic plan entitlements, as the server defines them (billing_service.go) -------------
const allTrue = (map: Record<string, boolean>) => Object.fromEntries(Object.keys(map).map((key) => [key, true]));
const BUSINESS = {
  pages: allTrue(defaultExtensionPages),
  operations: allTrue(defaultExtensionOperations),
  features: { cloud_sync: true, cloud_media: true, bulk_campaigns: true, ai: true, plugins_webhooks: true, team_portal: true },
};
// #122: Pro adds Flows and Auto-forward only. Integrations and keys stay Business.
const PRO = {
  pages: { ...BUSINESS.pages, credentials: false, plugins: false },
  operations: {
    ...BUSINESS.operations,
    'credentials:update': false,
    'plugins:create': false,
    'plugins:update': false,
    'plugins:delete': false,
  },
  features: { ...BUSINESS.features, plugins_webhooks: false },
};
const FREE = {
  pages: { ...defaultExtensionPages },
  operations: { ...defaultExtensionOperations },
  features: { ...BUSINESS.features, cloud_sync: false, cloud_media: false, bulk_campaigns: false, plugins_webhooks: false, team_portal: false },
};
const PLANS = { business: BUSINESS, pro: PRO, free: FREE };

// Role answers from /auth/permissions: the role already intersected with the plan.
const BUSINESS_NO_KEYS = { pages: { ...BUSINESS.pages, credentials: false }, operations: { ...BUSINESS.operations, 'credentials:update': false } };
const BUSINESS_NO_FLOWS = {
  pages: { ...BUSINESS.pages, workflow: false },
  operations: { ...BUSINESS.operations, 'workflow:create': false, 'workflow:update': false, 'workflow:delete': false },
};
const PRO_NO_FLOWS = {
  pages: { ...PRO.pages, workflow: false },
  operations: { ...PRO.operations, 'workflow:create': false, 'workflow:update': false, 'workflow:delete': false },
};
const FREE_ROLE = { pages: FREE.pages, operations: FREE.operations };

const NONE = { integrations: false, webhooks: false, readCredentials: false, createCredentials: false };

const nowSec = () => Math.floor(Date.now() / 1000);
const FUTURE = () => nowSec() + 3600;
const PAST = () => nowSec() - 3600;

const planSnapshot = (plan: keyof typeof PLANS, tenantId: number, extra: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({
  tenantId,
  planCode: plan,
  effectivePlanCode: plan,
  planName: `Synthetic ${plan}`,
  status: plan === 'free' ? 'free' : 'active',
  billingInterval: 'month',
  currency: 'usd',
  priceMonthlyCents: 0,
  priceYearlyCents: 0,
  seatLimit: 1,
  seatsUsed: 1,
  aiCreditsLimit: 0,
  aiCreditsUsed: 0,
  aiCreditsRemaining: 0,
  storageLimitMb: 0,
  periodKey: '2026-12',
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  hasStripeCustomer: false,
  pages: { ...PLANS[plan].pages },
  operations: { ...PLANS[plan].operations },
  features: { ...PLANS[plan].features },
  ...extra,
});

// The server answers Free entitlements and no lease while the account email must be verified.
const gatedSnapshot = (tenantId: number) => planSnapshot('free', tenantId, { emailVerificationRequired: true });

// The client only decodes the lease payload, so an unsigned token with the same claims is enough.
const withLease = (snapshot: SubscriptionSnapshot, expiresAt: number): SubscriptionSnapshot => ({
  ...snapshot,
  entitlementToken: [
    'synthetic',
    Buffer.from(JSON.stringify({
      exp: expiresAt,
      plan: snapshot.planCode,
      status: snapshot.status,
      pages: snapshot.pages,
      operations: snapshot.operations,
    }), 'utf8').toString('base64url'),
    'synthetic',
  ].join('.'),
  entitlementExpiresAt: expiresAt,
});

const loginResponse = (tenantId: number, key: string, permissions: ExtensionPermissionSet, subscription?: SubscriptionSnapshot) => ({
  token: `synthetic-token-${key}`,
  user: { id: 1, externalId: `synthetic-${key}@c.us`, displayName: `Synthetic ${key}`, phone: '', locale: 'en', role: 'user' },
  tenant: { id: tenantId, code: `synthetic-${key}`, name: `Synthetic workspace ${key}` },
  permissions,
  expiresAt: FUTURE(),
  ...(subscription ? { subscription } : {}),
});

const signIn = (key: string) => authService.login({ email: `synthetic-${key}@example.invalid`, password: 'synthetic-password' });

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

// --- Fake API: every read is answered from a table; anything else is an error -----------------
type Routes = Record<string, () => unknown>;
const installFakeApi = (routes: Routes) => {
  const calls: string[] = [];
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string) => {
    calls.push(path);
    const route = routes[path];
    if (!route) throw new Error(`synthetic API: unexpected request ${path}`);
    return { data: await route() };
  }) as any);
  return calls;
};
const onlyRoutes = (calls: string[], expected: string[]) => {
  expect([...new Set(calls)].sort()).toEqual([...expected].sort());
};

// --- Observed states -------------------------------------------------------------------------
const view = (permissions?: ExtensionPermissionSet | null) => ({
  workflow: permissions?.pages?.workflow === true,
  credentials: permissions?.pages?.credentials === true,
  addKey: permissions?.operations?.['credentials:update'] === true,
});

const observe = () => {
  const cached = getCachedSubscriptionSnapshot();
  return {
    // What code outside React (flow execution) is allowed right now.
    access: getCurrentWorkflowAccess(),
    // The role-filtered state authService holds.
    role: view(authService.getState().lastPermissions),
    // The last permissions published to the panel. workflowAccess answers from these.
    published: view(published[published.length - 1]),
    plan: {
      tenantId: cached?.tenantId ?? null,
      effectivePlanCode: cached?.effectivePlanCode ?? null,
      pluginsWebhooks: cached?.features?.plugins_webhooks === true,
      verificationRequired: cached?.emailVerificationRequired === true,
      lease: getValidOfflineEntitlementLease()?.planCode ?? null,
    },
  };
};

const report = (scenario: string, states: Record<string, ReturnType<typeof observe>>) => {
  console.log(`ROLE-REPLAY ${JSON.stringify({ scenario, ...states })}`);
};

let published: ExtensionPermissionSet[] = [];
const onPublished = (event: Event) => {
  published.push((event as CustomEvent<ExtensionPermissionSet>).detail);
};

describe('automation role replay: the #126 role-refresh finding', () => {
  let fetchGuard: MockInstance;
  let connect: MockInstance;

  beforeEach(() => {
    published = [];
    window.addEventListener('auth:permissions-updated', onPublished);
    fetchGuard = vi.fn(() => Promise.reject(new Error('real network access is forbidden in this test')));
    vi.stubGlobal('fetch', fetchGuard);
    connect = vi.spyOn(websocketService, 'connect').mockRejectedValue(new Error('synthetic: no realtime transport'));
  });

  afterEach(() => {
    // Read the counters before the restore clears them.
    const httpRequests = fetchGuard.mock.calls.length;
    const realtimeTokens = connect.mock.calls.map(([token]) => String(token));
    window.removeEventListener('auth:permissions-updated', onPublished);
    authService.logout();
    authService.cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // Nothing was sent anywhere: no HTTP request and no realtime connection.
    expect(httpRequests).toBe(0);
    expect(realtimeTokens.every((token) => token.startsWith('synthetic-token-'))).toBe(true);
  });

  // --- Restricted Business: before and after a billing refresh --------------------------------
  it.each([
    ['keys denied', BUSINESS_NO_KEYS],
    ['Flows denied', BUSINESS_NO_FLOWS],
  ])('restricted Business (%s): before and after a billing refresh', async (label, role) => {
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(42, 'a', role, withLease(planSnapshot('business', 42), FUTURE())),
      '/auth/permissions': () => role,
      '/billing/subscription': () => planSnapshot('business', 42),
    });
    await signIn('a');
    const before = observe();
    await billingService.getSubscription();
    const after = observe();
    await authService.getPermissions();
    const nextRoleReply = observe();
    report(`restricted Business, ${label}`, { before, after, nextRoleReply });

    const roleAccess = getWorkflowAccess(role.pages, role.operations, BUSINESS.features);
    // Sign-in publishes the plan first and the role last, so it starts on the role.
    expect(before.access).toEqual(roleAccess);
    expect(nextRoleReply.access).toEqual(roleAccess);
    expect(after.role).toEqual(before.role);
    expect.soft(after.access, 'a billing refresh must not widen a restricted role').toEqual(roleAccess);
    expect.soft(after.published, 'only role-filtered permissions should reach the panel').toEqual(before.published);
    onlyRoutes(calls, ['/auth/login', '/auth/permissions', '/billing/subscription']);
  });

  it('restricted Business: the scheduled refresh cycle ends on plan-level permissions', async () => {
    vi.useFakeTimers();
    const role = BUSINESS_NO_KEYS;
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(42, 'a', role, planSnapshot('business', 42)),
      '/auth/permissions': () => role,
      '/billing/subscription': () => planSnapshot('business', 42),
    });
    await signIn('a');
    const before = observe();
    // The permissions monitor reads the role first and the subscription second, every 60 seconds.
    await vi.advanceTimersByTimeAsync(60_000);
    const afterCycle = observe();
    report('restricted Business, scheduled refresh cycle', { before, afterCycle });

    const roleAccess = getWorkflowAccess(role.pages, role.operations, BUSINESS.features);
    expect(calls).toEqual(['/auth/login', '/auth/permissions', '/billing/subscription']);
    expect(before.access).toEqual(roleAccess);
    expect(afterCycle.role).toEqual(before.role);
    expect.soft(afterCycle.access, 'the scheduled refresh must not widen a restricted role').toEqual(roleAccess);
  });

  // --- Offline fallback ----------------------------------------------------------------------
  it.each([
    ['an expired lease', PAST, true],
    ['a valid paid lease', FUTURE, false],
  ])('offline fallback (%s): the role read fails', async (label, leaseExpiry, closed) => {
    const role = BUSINESS_NO_KEYS;
    const subscription = withLease(planSnapshot('business', 42), leaseExpiry());
    const routes: Routes = {
      '/auth/login': () => loginResponse(42, 'a', role, subscription),
      '/auth/permissions': () => role,
      '/billing/subscription': () => subscription,
    };
    const calls = installFakeApi(routes);
    await signIn('a');
    const online = observe();
    // The network drops after sign-in.
    routes['/auth/permissions'] = () => { throw new Error('synthetic: offline'); };
    routes['/billing/subscription'] = () => { throw new Error('synthetic: offline'); };
    await authService.getPermissions();
    const roleReadFailed = observe();
    await expect(billingService.getSubscription()).rejects.toThrow('synthetic: offline');
    const billingReadFailed = observe();
    // Startup keeps a stored session offline while the WhatsApp seat cannot be bound.
    authService.keepSessionOffline('synthetic-a@c.us');
    const keptOffline = observe();
    report(`offline fallback, ${label}`, { online, roleReadFailed, billingReadFailed, keptOffline });

    // A failed billing read changes nothing.
    expect(billingReadFailed.access).toEqual(roleReadFailed.access);
    expect(billingReadFailed.plan).toEqual(online.plan);
    if (closed) {
      // Without a lease the fallback is the Free default set.
      expect(roleReadFailed.access).toEqual(NONE);
      expect(keptOffline.access).toEqual(NONE);
      expect(roleReadFailed.plan.lease).toBeNull();
    } else {
      expect.soft(roleReadFailed.access, 'a failed role read must not widen a restricted role').toEqual(online.access);
      expect.soft(keptOffline.access, 'an offline session must not widen a restricted role').toEqual(online.access);
    }
    onlyRoutes(calls, ['/auth/login', '/auth/permissions', '/billing/subscription']);
  });

  // --- Paid Pro and Pro trial ----------------------------------------------------------------
  it.each([
    ['paid Pro, Flows denied', 'active', PRO_NO_FLOWS],
    ['Pro trial, Flows denied', 'trialing', PRO_NO_FLOWS],
    ['paid Pro, keys already off (control)', 'active', PRO],
  ])('%s: before and after a billing refresh', async (label, status, role) => {
    const subscription = withLease(
      planSnapshot('pro', 73, { status, trialEndsAt: status === 'trialing' ? '2027-01-03T00:00:00Z' : null }),
      FUTURE(),
    );
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(73, 'b', role, subscription),
      '/auth/permissions': () => role,
      '/billing/subscription': () => subscription,
    });
    await signIn('b');
    const before = observe();
    await billingService.getSubscription();
    const after = observe();
    report(label, { before, after });

    const roleAccess = getWorkflowAccess(role.pages, role.operations, PRO.features);
    expect(before.access).toEqual(roleAccess);
    // Pro has no integration to gain, so the plan half holds whatever was published.
    expect(after.access).toEqual(roleAccess);
    expect(after.plan.pluginsWebhooks).toBe(false);
    expect(after.role).toEqual(before.role);
    expect.soft(after.published, 'only role-filtered permissions should reach the panel').toEqual(before.published);
    onlyRoutes(calls, ['/auth/login', '/billing/subscription']);
  });

  // --- Verification required -----------------------------------------------------------------
  it('verification-required: the server answer is Free with no lease', async () => {
    const role = BUSINESS_NO_KEYS;
    let gated = false;
    const routes: Routes = {
      '/auth/login': () => loginResponse(42, 'a', role, withLease(planSnapshot('business', 42), FUTURE())),
      '/auth/permissions': () => (gated ? FREE_ROLE : role),
      '/billing/subscription': () => (gated ? gatedSnapshot(42) : planSnapshot('business', 42)),
    };
    const calls = installFakeApi(routes);
    await signIn('a');
    const before = observe();
    gated = true;
    await billingService.getSubscription();
    const gatedAnswer = observe();
    await authService.getPermissions();
    const freeRoleReply = observe();
    // Defensive: a role answer that still carries the paid pages changes nothing while gated.
    routes['/auth/permissions'] = () => role;
    await authService.getPermissions();
    const paidRoleReply = observe();
    report('verification-required, server answer', { before, gatedAnswer, freeRoleReply, paidRoleReply });

    expect(before.access).toEqual(getWorkflowAccess(role.pages, role.operations, BUSINESS.features));
    expect(gatedAnswer.access).toEqual(NONE);
    expect(gatedAnswer.plan).toMatchObject({ effectivePlanCode: 'free', pluginsWebhooks: false, verificationRequired: true, lease: null });
    expect(freeRoleReply.access).toEqual(NONE);
    expect(paidRoleReply.access).toEqual(NONE);
    onlyRoutes(calls, ['/auth/login', '/auth/permissions', '/billing/subscription']);
  });

  it('verification-required: a refused request restricts the cached plan at once', async () => {
    let gated = false;
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(42, 'a', BUSINESS, withLease(planSnapshot('business', 42), FUTURE())),
      '/auth/permissions': () => (gated ? FREE_ROLE : BUSINESS),
      '/billing/subscription': () => (gated ? gatedSnapshot(42) : planSnapshot('business', 42)),
    });
    await signIn('a');
    const before = observe();
    gated = true;
    // Any gated request raises this, for every transport.
    window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
    const atOnce = observe();
    // The refusal schedules one reload. Only that reload stores the server's Free plan code.
    await vi.waitFor(() => expect(getCachedSubscriptionSnapshot()?.planCode).toBe('free'));
    const afterReload = observe();
    report('verification-required, refused request', { before, atOnce, afterReload });

    expect(before.access).toEqual(getWorkflowAccess(BUSINESS.pages, BUSINESS.operations, BUSINESS.features));
    expect(atOnce.access).toEqual(NONE);
    expect(atOnce.plan).toMatchObject({ effectivePlanCode: 'free', pluginsWebhooks: false, verificationRequired: true, lease: null });
    expect(afterReload.access).toEqual(NONE);
    onlyRoutes(calls, ['/auth/login', '/billing/subscription']);
  });

  it('verification-required: a paid reply that was already in flight is dropped', async () => {
    const late = deferred<SubscriptionSnapshot>();
    let reads = 0;
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(42, 'a', BUSINESS, planSnapshot('business', 42)),
      '/auth/permissions': () => BUSINESS,
      '/billing/subscription': () => {
        reads += 1;
        return reads === 1 ? late.promise : gatedSnapshot(42);
      },
    });
    await signIn('a');
    const pending = billingService.getSubscription();
    expect(reads).toBe(1);
    window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
    late.resolve(withLease(planSnapshot('business', 42), FUTURE()));
    const settled = await pending;
    const afterLateReply = observe();
    await vi.waitFor(() => expect(getCachedSubscriptionSnapshot()?.planCode).toBe('free'));
    const afterReload = observe();
    report('verification-required, late paid reply', { afterLateReply, afterReload });

    // The caller receives the restricted snapshot, not the paid one.
    expect(settled?.effectivePlanCode).toBe('free');
    expect(afterLateReply.access).toEqual(NONE);
    expect(afterLateReply.plan).toMatchObject({ effectivePlanCode: 'free', pluginsWebhooks: false, verificationRequired: true, lease: null });
    expect(afterReload.access).toEqual(NONE);
    onlyRoutes(calls, ['/auth/login', '/billing/subscription']);
  });

  // --- Delayed account switch ----------------------------------------------------------------
  it('delayed account switch: the previous account’s late subscription reply is not installed', async () => {
    const late = deferred<SubscriptionSnapshot>();
    let logins = 0;
    let reads = 0;
    let role: ExtensionPermissionSet = BUSINESS;
    const calls = installFakeApi({
      '/auth/login': () => {
        logins += 1;
        return logins === 1
          ? loginResponse(42, 'a', BUSINESS, withLease(planSnapshot('business', 42), FUTURE()))
          : loginResponse(73, 'b', PRO_NO_FLOWS, planSnapshot('pro', 73));
      },
      '/auth/permissions': () => role,
      '/billing/subscription': () => {
        reads += 1;
        return reads === 1 ? late.promise : planSnapshot('pro', 73);
      },
    });
    await signIn('a');
    const pending = billingService.getSubscription();
    expect(reads).toBe(1);
    authService.logout();
    role = PRO_NO_FLOWS;
    await signIn('b');
    const switched = observe();
    late.resolve(withLease(planSnapshot('business', 42), FUTURE()));
    const settled = await pending;
    const afterLateReply = observe();
    report('delayed account switch, subscription reply', { switched, afterLateReply });

    expect(switched.access).toEqual(NONE);
    expect(settled).toMatchObject({ tenantId: 73, planCode: 'pro' });
    expect(getCachedSubscriptionSnapshot()).toMatchObject({ tenantId: 73, planCode: 'pro' });
    expect(afterLateReply.access).toEqual(NONE);
    expect(afterLateReply.plan).toMatchObject({ tenantId: 73, pluginsWebhooks: false, lease: null });
    onlyRoutes(calls, ['/auth/login', '/billing/subscription']);
  });

  it('delayed account switch: the previous account’s late role reply is not applied', async () => {
    const lateRole = deferred<ExtensionPermissionSet>();
    let logins = 0;
    let roleReads = 0;
    let role: ExtensionPermissionSet = BUSINESS;
    const calls = installFakeApi({
      '/auth/login': () => {
        logins += 1;
        return logins === 1
          ? loginResponse(42, 'a', BUSINESS, planSnapshot('business', 42))
          : loginResponse(73, 'b', PRO_NO_FLOWS, planSnapshot('pro', 73));
      },
      '/auth/permissions': () => {
        roleReads += 1;
        return roleReads === 1 ? lateRole.promise : role;
      },
    });
    await signIn('a');
    const pending = authService.getPermissions();
    expect(roleReads).toBe(1);
    authService.logout();
    role = PRO_NO_FLOWS;
    await signIn('b');
    const switched = observe();
    lateRole.resolve(BUSINESS);
    await pending;
    const afterLateReply = observe();
    report('delayed account switch, role reply', { switched, afterLateReply });

    expect(switched.role).toEqual(view(PRO_NO_FLOWS));
    expect(afterLateReply.published).toEqual(switched.published);
    expect(afterLateReply.access).toEqual(NONE);
    onlyRoutes(calls, ['/auth/login', '/auth/permissions']);
  });

  // Service-level probe only. TenantBinding is the one caller of bindToTenant, and whether the
  // server lets a member leave a paid workspace this way was not checked here.
  it('delayed account switch: tenant binding replaces all grants and rejects the previous workspace response', async () => {
    const late = deferred<SubscriptionSnapshot>();
    let reads = 0;
    const calls = installFakeApi({
      '/auth/login': () => loginResponse(42, 'a', BUSINESS, planSnapshot('business', 42)),
      '/auth/permissions': () => BUSINESS,
      '/billing/subscription': () => {
        reads += 1;
        return reads === 1 ? late.promise : planSnapshot('free', 73);
      },
      '/auth/bind-tenant': () => loginResponse(73, 'b', FREE_ROLE),
    });
    await signIn('a');
    const pending = billingService.getSubscription();
    expect(reads).toBe(1);
    expect(observe().role).toEqual(view(BUSINESS));
    const firstGeneration = authService.getSessionGeneration();
    await authService.bindToTenant('synthetic-b');
    late.resolve(withLease(planSnapshot('business', 42), FUTURE()));
    await pending;
    const afterLateReply = observe();
    report('delayed account switch, token-only change', { afterLateReply });

    expect(apiClient.getAuthToken()).toBe('synthetic-token-b');
    expect(authService.getSessionGeneration()).toBeGreaterThan(firstGeneration);
    expect(authService.getState().userAuth?.tenant?.id).toBe(73);
    expect(afterLateReply.role).toEqual(view(FREE_ROLE));
    expect(afterLateReply.published).toEqual(view(FREE_ROLE));
    expect(afterLateReply.plan.lease).toBeNull();
    expect(getCachedSubscriptionSnapshot()).toBeNull();
    expect(JSON.parse(localStorage.getItem('wapro-auth-session')!).tenant.id).toBe(73);
    expect.soft(afterLateReply.plan.tenantId, 'the previous workspace’s plan must not be installed under a new token').not.toBe(42);
    expect.soft(afterLateReply.access, 'the previous workspace’s plan must not widen access under a new token').toEqual(NONE);
    onlyRoutes(calls, ['/auth/login', '/auth/bind-tenant', '/billing/subscription']);
  });
});
