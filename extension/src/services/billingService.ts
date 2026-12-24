import { APIError, apiClient, EMAIL_VERIFICATION_REQUIRED_EVENT } from './apiClient';
import {
  normalizeExtensionPermissions,
  type ExtensionPermissionSet,
} from '../config/extensionPermissions';

export type PlanCode = 'free' | 'pro' | 'business';
export type BillingInterval = 'month' | 'year';

export interface PlanDTO {
  code: PlanCode | string;
  name: string;
  description: string;
  currency: string;
  priceMonthlyCents: number;
  priceYearlyCents: number;
  seatLimit: number;
  aiCreditsMonthly: number;
  storageLimitMb: number;
  features: Record<string, boolean>;
  stripeConfigured: boolean;
}

export interface SubscriptionSnapshot {
  tenantId: number;
  planCode: PlanCode | string;
  effectivePlanCode: PlanCode | string;
  planName: string;
  status: string;
  billingInterval: BillingInterval | string;
  seatLimit: number;
  seatsUsed: number;
  /** This seat is over the number of seats in the plan and has the functions of Free (contract §4.2). */
  seatOverLimit?: boolean;
  aiCreditsLimit: number;
  aiCreditsUsed: number;
  aiCreditsRemaining: number;
  storageLimitMb: number;
  /** The files of the whole workspace. */
  storageUsedBytes?: number;
  periodKey: string;
  trialEndsAt?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd: boolean;
  hasStripeCustomer: boolean;
  /** False for a customer who opened a checkout without paying, or whose subscription ended. */
  hasStripeSubscription: boolean;
  hasOpenInvoice: boolean;
  features: Record<string, boolean>;
  pages: Record<string, boolean>;
  operations: Record<string, boolean>;
  entitlementToken?: string;
  entitlementExpiresAt?: number;
  /** Contract §4.1 item 10: the account email must be verified before these entitlements apply. */
  emailVerificationRequired?: boolean;
}

export interface PaywallErrorDetail {
  status: number;
  code: 'UPGRADE_REQUIRED' | 'SEAT_LIMIT_REACHED' | 'AI_QUOTA_EXCEEDED' | 'STORAGE_LIMIT_REACHED';
  message: string;
  feature?: string;
  remaining?: number;
  limit?: number;
  data?: { usedBytes?: number; limitBytes?: number };
}

export interface OfflineEntitlementLease {
  planCode: string;
  status: string;
  expiresAt: number;
  permissions: ExtensionPermissionSet;
}

export const SUBSCRIPTION_STORAGE_KEY = 'wapro-subscription-snapshot';
export const DEFAULT_CHECKOUT_SUCCESS_URL = 'https://admin-portal.wapro.ai/billing?checkout=success';
export const DEFAULT_CHECKOUT_CANCEL_URL = 'https://admin-portal.wapro.ai/billing?checkout=canceled';
export const DEFAULT_PORTAL_RETURN_URL = 'https://admin-portal.wapro.ai/billing';

export function parseJwtPayload(token: string): Record<string, any> | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return null;
  }
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// Before the first subscription response the sidebar only knows the gate
// and the Free permissions. Do not fabricate tenant, plan or usage data.
type VerificationMarker = ExtensionPermissionSet & {
  verificationOnly: true;
  verificationScope?: string;
  effectivePlanCode: 'free';
  emailVerificationRequired: true;
  features: Record<string, boolean>;
  entitlementToken?: never;
  entitlementExpiresAt?: never;
  planCode?: never;
  status?: never;
  trialEndsAt?: never;
};
type CachedSubscription = SubscriptionSnapshot | VerificationMarker;

// Session restoration can announce the same signed-in account after its
// first refusal. Use only the saved account IDs, never a token or address.
function verificationScope(): string | undefined {
  try {
    const session = JSON.parse(localStorage.getItem('wapro-auth-session') || 'null');
    const user = session?.user?.id;
    const tenant = session?.tenant?.id;
    return Number.isSafeInteger(user) && user > 0 && Number.isSafeInteger(tenant) && tenant > 0
      ? `${tenant}:${user}` : undefined;
  } catch {
    return undefined;
  }
}

// The last snapshot when the full storage refused it, for the account that received it. Without it
// a paid workspace would have the Free limits until there is room again.
let unsavedSnapshot: { snapshot: CachedSubscription; scope: string | undefined } | null = null;

export function getCachedSubscriptionSnapshot(): CachedSubscription | null {
  try {
    const raw = localStorage.getItem(SUBSCRIPTION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as CachedSubscription) : null;
    }
  } catch {
    return null;
  }
  return unsavedSnapshotApplies() ? unsavedSnapshot!.snapshot : null;
}

// Not for another saved account. The full storage may also have refused the session, or keep it only
// later, so a missing one does not count. Signing out clears the snapshot.
function unsavedSnapshotApplies(): boolean {
  if (!unsavedSnapshot) return false;
  const { snapshot, scope } = unsavedSnapshot;
  const current = verificationScope();
  if (!current || current === scope) return true;
  return !scope && 'tenantId' in snapshot && current.startsWith(`${snapshot.tenantId}:`);
}

export function cacheSubscriptionSnapshot(snapshot: CachedSubscription | null): void {
  unsavedSnapshot = null;
  try {
    if (snapshot) localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(snapshot));
    else localStorage.removeItem(SUBSCRIPTION_STORAGE_KEY);
  } catch {
    // If quota prevents the downgrade, discard the old lease and still notify the UI.
    if (snapshot) unsavedSnapshot = { snapshot, scope: verificationScope() };
    try { localStorage.removeItem(SUBSCRIPTION_STORAGE_KEY); } catch { /* Storage unavailable. */ }
  }
  if (typeof window !== 'undefined') {
    // Only authService publishes role-filtered permissions. A subscription
    // update may reduce those grants, never replace them with a plan map.
    window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail: snapshot }));
  }
}

/**
 * False only when the last snapshot of the signed-in workspace says its plan has no cloud sync.
 * Without such a snapshot the server decides.
 */
export function planAllowsCloudSync(): boolean {
  const snapshot = getCachedSubscriptionSnapshot();
  if (!snapshot?.features) return true;
  const scope = verificationScope();
  if (scope && 'tenantId' in snapshot && !scope.startsWith(`${snapshot.tenantId}:`)) return true;
  return snapshot.features.cloud_sync === true;
}

/** A plan that is running and paid for, also while its last payment is late. A trial is not. */
export function hasPaidPlan(snapshot: CachedSubscription | null = getCachedSubscriptionSnapshot()): boolean {
  return ['pro', 'business'].includes(String(snapshot?.planCode))
    && ['active', 'past_due', 'unpaid'].includes(String(snapshot?.status));
}

/** A trial that still runs. */
export function isOnTrial(snapshot: CachedSubscription | null = getCachedSubscriptionSnapshot()): boolean {
  return snapshot?.status === 'trialing'
    && !(snapshot.trialEndsAt && Date.parse(snapshot.trialEndsAt) <= Date.now());
}

/**
 * Whether one local change may be sent to the cloud. Without cloud sync only deletions are, so
 * earlier cloud copies can still be removed. Plugin routes have their own entitlement.
 */
export function planAllowsCloudWrite(operationType: string, entityType: string): boolean {
  return planAllowsCloudSync() || (operationType === 'delete' && entityType !== 'plugin');
}

/** How long a caller waits for the plan before it goes on with the last known one. */
export const PLAN_READ_WAIT_MS = 5000;

/**
 * Reads the plan again without holding up the caller for long. It never rejects. A slow answer
 * still updates the snapshot when it arrives.
 */
export async function rereadPlan(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, PLAN_READ_WAIT_MS); });
  await Promise.race([billingService.getSubscription().then(() => undefined, () => undefined), limit]);
  clearTimeout(timer);
}

/** The plan is unknown until the account email is verified, so its waiting changes are kept. */
export function isAccountEmailUnverified(): boolean {
  return getCachedSubscriptionSnapshot()?.emailVerificationRequired === true;
}

/** More seats are in use than the plan includes, and this user is not among those it covers (contract §4.2). */
export function isSeatOverLimit(): boolean {
  const snapshot = getCachedSubscriptionSnapshot();
  return Boolean(snapshot && 'seatOverLimit' in snapshot && snapshot.seatOverLimit);
}

/**
 * Whether the server refused a cloud write because the plan has no cloud sync. Rereads the plan,
 * so that later changes stay local without another request.
 */
export async function isCloudSyncRefusal(error: unknown): Promise<boolean> {
  if (!(error instanceof APIError) || error.code !== 'UPGRADE_REQUIRED' || error.data?.feature !== 'cloud_sync') {
    return false;
  }
  await rereadPlan();
  return true;
}

// Preserve the plan and usage for display. Publish the verification prompt and
// Free access immediately, even if the subscription reload fails or stalls.
function restrictCachedSubscription(): void {
  const snapshot = getCachedSubscriptionSnapshot();
  if (!snapshot) {
    cacheSubscriptionSnapshot({
      verificationOnly: true,
      verificationScope: verificationScope(),
      effectivePlanCode: 'free',
      emailVerificationRequired: true,
      features: {},
      ...normalizeExtensionPermissions(),
    });
    return;
  }
  if (snapshot.emailVerificationRequired && !snapshot.entitlementToken && !snapshot.entitlementExpiresAt) return;
  const { entitlementToken: _token, entitlementExpiresAt: _expires, ...rest } = snapshot;
  cacheSubscriptionSnapshot({
    ...rest,
    effectivePlanCode: 'free',
    emailVerificationRequired: true,
    features: {},
    ...normalizeExtensionPermissions(),
  });
}

/**
 * Validate the locally cached 24h signed entitlementToken lease when offline.
 * Returns null if missing, malformed, or expired — forcing Free fail-closed defaults.
 */
export function getValidOfflineEntitlementLease(
  nowSec: number = Math.floor(Date.now() / 1000)
): OfflineEntitlementLease | null {
  const snapshot = getCachedSubscriptionSnapshot();
  if (snapshot?.emailVerificationRequired || !snapshot?.entitlementToken) {
    return null;
  }

  const claims = parseJwtPayload(snapshot.entitlementToken);
  if (!claims || !Number.isFinite(claims.exp) || claims.exp <= nowSec ||
      (claims.tenantId != null && claims.tenantId !== snapshot.tenantId)) {
    return null;
  }

  if (
    typeof snapshot.entitlementExpiresAt === 'number' &&
    snapshot.entitlementExpiresAt <= nowSec
  ) {
    return null;
  }

  return {
    planCode: String(claims.plan || snapshot.effectivePlanCode || 'free'),
    status: String(claims.status || snapshot.status || 'active'),
    expiresAt: Math.min(claims.exp, snapshot.entitlementExpiresAt || claims.exp),
    permissions: normalizeExtensionPermissions({
      pages: claims.pages || snapshot.pages,
      operations: claims.operations || snapshot.operations,
    }),
  };
}

// Bumped whenever the verification state changes: a refusal until the account email is verified,
// a snapshot that starts saying so, or a successful verification.
let verificationGateGeneration = 0;
let pendingGateRefresh: symbol | null = null;

export function emailVerificationGeneration(): number {
  return verificationGateGeneration;
}

function invalidatePendingRequests(event?: Event): void {
  verificationGateGeneration += 1;
  const cached = getCachedSubscriptionSnapshot();
  if (cached && 'verificationOnly' in cached) {
    // Restore only a known match. Replace the pending timer or request so
    // the new session gets a fresh response and the old one cannot win.
    if ((event as CustomEvent | undefined)?.detail?.isAuthenticated === true &&
        cached.verificationScope && cached.verificationScope === verificationScope()) {
      scheduleGateRefresh();
      return;
    }
    cacheSubscriptionSnapshot(null);
  }
  pendingGateRefresh = null;
}

export function markEmailVerified(): void {
  invalidatePendingRequests();
}

/**
 * Contract §4.1 item 10: when the server reports that the workspace's account email must be
 * verified first, drop the cached offline lease at once and reload the snapshot, which the server
 * now answers with Free entitlements. authService switches its permissions to Free on the same
 * event.
 */
export function handleEmailVerificationRequired(): void {
  verificationGateGeneration += 1;
  // One reload at a time; a refusal of the reload itself does not start another.
  if (!pendingGateRefresh) scheduleGateRefresh();
  restrictCachedSubscription();
}

function scheduleGateRefresh(): void {
  const refresh = Symbol();
  pendingGateRefresh = refresh;
  setTimeout(() => {
    if (pendingGateRefresh !== refresh) return;
    billingService.getSubscription().catch(() => null).finally(() => {
      if (pendingGateRefresh === refresh) pendingGateRefresh = null;
    });
  }, 0);
}

if (typeof window !== 'undefined') {
  window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, handleEmailVerificationRequired);
  window.addEventListener('auth:session-changed', invalidatePendingRequests);
}

export const billingService = {
  async listPlans(): Promise<PlanDTO[]> {
    const response = await apiClient.request<PlanDTO[]>('/billing/plans', {
      method: 'GET',
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    return Array.isArray(response.data) ? response.data : [];
  },

  async getSubscription(): Promise<SubscriptionSnapshot | null> {
    const generation = verificationGateGeneration;
    const refresh = pendingGateRefresh;
    const response = await apiClient.request<SubscriptionSnapshot>('/billing/subscription', {
      method: 'GET',
      skipWebSocket: true,
    });
    const snapshot = response.data;
    if (!snapshot) {
      return null;
    }
    // Another refusal invalidates older paid replies. A restricted reply still
    // applies during the same refresh, but never across verification or sign-in.
    const sameGate = refresh !== null && refresh === pendingGateRefresh && snapshot.emailVerificationRequired;
    if (generation !== verificationGateGeneration && !sameGate) {
      const cached = getCachedSubscriptionSnapshot();
      return cached && 'verificationOnly' in cached ? null : cached;
    }
    const scope = verificationScope();
    if (scope && snapshot.tenantId != null && !scope.startsWith(`${snapshot.tenantId}:`)) return null;
    if (snapshot.emailVerificationRequired) {
      const cached = getCachedSubscriptionSnapshot();
      // The cold-cache marker predates the first authoritative response.
      // Retire concurrent requests started while that refresh was pending.
      if (!cached?.emailVerificationRequired || 'verificationOnly' in cached) {
        verificationGateGeneration += 1;
      }
    }
    cacheSubscriptionSnapshot(snapshot);
    return snapshot;
  },

  async createCheckoutSession(params: {
    planCode: 'pro' | 'business';
    interval: BillingInterval;
    quantity?: number;
    successUrl?: string;
    cancelUrl?: string;
  }): Promise<string> {
    const response = await apiClient.request<{ checkoutUrl: string }>(
      '/billing/checkout-session',
      {
        method: 'POST',
        skipWebSocket: true,
        suppressErrorToast: true,
        keepPaywallEvent: true,
        body: {
          planCode: params.planCode,
          interval: params.interval,
          quantity: params.quantity ?? 1,
          successUrl: params.successUrl || DEFAULT_CHECKOUT_SUCCESS_URL,
          cancelUrl: params.cancelUrl || DEFAULT_CHECKOUT_CANCEL_URL,
        },
      }
    );
    const url = response.data?.checkoutUrl;
    if (!url) {
      throw new Error('Checkout URL was not returned by the server');
    }
    return url;
  },

  async createPortalSession(returnUrl?: string): Promise<string> {
    const response = await apiClient.request<{ portalUrl: string }>(
      '/billing/portal-session',
      {
        method: 'POST',
        skipWebSocket: true,
        suppressErrorToast: true,
        keepPaywallEvent: true,
        body: {
          returnUrl: returnUrl || DEFAULT_PORTAL_RETURN_URL,
        },
      }
    );
    const url = response.data?.portalUrl;
    if (!url) {
      throw new Error('Billing portal URL was not returned by the server');
    }
    return url;
  },

  openExternalUrl(url: string): void {
    if (!url || !url.startsWith('https://')) {
      throw new Error('Blocked unsafe redirect URL');
    }
    const chromeTabs = (globalThis as any)?.chrome?.tabs;
    if (chromeTabs?.create) {
      chromeTabs.create({ url });
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },
};
