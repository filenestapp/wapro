import type { WAContact } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';
import { websocketService } from './websocketService';
import { initializeWebSocketEvents } from './websocketEvents';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  normalizeExtensionPermissions,
  type ExtensionPermissionSet,
} from '../config/extensionPermissions';
import {
  billingService,
  cacheSubscriptionSnapshot,
  emailVerificationGeneration,
  getValidOfflineEntitlementLease,
  getCachedSubscriptionSnapshot,
  type SubscriptionSnapshot,
} from './billingService';
import { isTemporaryBindFailure } from './auth/seatRefusal';
import { withGuestBulkAllowance } from './guestBulkLimit';

const AUTH_TOKEN_KEY = 'wa-plus-auth-token';
const REFRESH_TOKEN_KEY = 'wapro-refresh-token';
const SESSION_USER_KEY = 'wapro-auth-session';

interface IdentifyUserPayload {
  user: {
    id: string;
    name?: string;
    phone?: string;
    locale?: string;
    profilePicUrl?: string;
  };
}

interface IdentifyUserResponse {
  guest?: boolean;
  requiresAuth?: boolean;
  plan?: string;
  user: {
    id: number;
    externalId: string;
    email?: string;
    displayName: string;
    phone: string;
    locale: string;
    role: string;
  };
  permissions: ExtensionPermissionSet;
  token: string;
  refreshToken?: string;
  expiresAt: number; // Unix timestamp in seconds
  tenant?: {
    id: number;
    code: string;
    name: string;
  };
  subscription?: SubscriptionSnapshot;
}

export interface RegisterPayload {
  email: string;
  password: string;
  displayName?: string;
  workspaceName?: string;
  locale?: string;
  // `register` code from POST /api/auth/email/send-code (contract §4.1 item 2).
  code: string;
}

export type EmailCodePurpose = 'register' | 'reset_password';

export interface SendEmailCodeResponse {
  sent: boolean;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

// Shared by POST /api/auth/google (ID token) and /api/auth/google/exchange (desktop code).
interface GoogleSignInExtras {
  emailCode?: string;
  workspaceName?: string;
  locale?: string;
}

export interface SignInOptions {
  // Returns false once the form that started this sign-in no longer wants its answer.
  isCurrent?: () => boolean;
  // The account must have this email (case-insensitive), else GoogleAccountMismatchError.
  expectEmail?: string;
}

// The Google account chosen is not the one whose email the user just verified.
export class GoogleAccountMismatchError extends Error {
  constructor() {
    super('Signed in with a different account');
    this.name = 'GoogleAccountMismatchError';
  }
}

// Thrown instead of installing a sign-in answer that arrived after the form moved on.
export class StaleSignInError extends Error {
  constructor() {
    super('Sign-in attempt superseded');
    this.name = 'StaleSignInError';
  }
}

export interface GoogleIdTokenPayload extends GoogleSignInExtras {
  idToken: string;
}

export interface GoogleExchangePayload extends GoogleSignInExtras {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

interface BindWhatsAppPayload {
  externalId: string;
  displayName?: string;
  phone?: string;
  locale?: string;
  profileImage?: string;
  // The person agreed that a further number uses one more seat (contract §4.1 item 4).
  confirmNewSeat?: true;
}

const buildPayload = (user: WAContact, locale?: string): IdentifyUserPayload => ({
  user: {
    id: user.id,
    name: user.displayName || user.name,
    phone: user.phone,
    locale,
    profilePicUrl: user.profilePicThumb,
  },
});

interface AuthServiceState {
  isOnline: boolean;
  isAuthenticated: boolean;
  lastIdentifyResult: IdentifyUserResponse | null;
  lastPermissions: ExtensionPermissionSet | null;
  permissionsUpdateInterval: NodeJS.Timeout | null;
  networkCheckInterval: NodeJS.Timeout | null;
  userId: number;
  userAuth: IdentifyUserResponse | null;
  networkMonitoringStarted: boolean;
  boundHandleNetworkOnline: EventListener | null;
  boundHandleNetworkOffline: EventListener | null;
  boundHandleTokenRefreshed: EventListener | null;
}

export interface AccountEmailStatus {
  emailHint: string;
  emailVerified: boolean;
  verificationRequired: boolean;
}

function requireAccountEmailStatus(data: AccountEmailStatus | undefined | null, mustBeVerified = false): AccountEmailStatus {
  if (!data || typeof data.emailVerified !== 'boolean' || typeof data.emailHint !== 'string' ||
      typeof data.verificationRequired !== 'boolean' || (mustBeVerified && !data.emailVerified)) {
    throw new Error('Unexpected account email response');
  }
  return data;
}

// The server returns role-filtered grants. Keep that ceiling separate from
// the displayed intersection. A restored session must confirm its own grants.
const onlineGrants = new WeakMap<IdentifyUserResponse, ExtensionPermissionSet>();

function intersectPermissions(role: ExtensionPermissionSet, plan: ExtensionPermissionSet): ExtensionPermissionSet {
  if (role.roleUnavailable) return normalizeExtensionPermissions(role);
  const intersect = (grants: Record<string, boolean>, limits: Record<string, boolean>) =>
    Object.fromEntries(Object.keys(limits).map(key => [key, grants[key] === true && limits[key] === true]));
  return {
    pages: intersect(role.pages, plan.pages),
    operations: intersect(role.operations, plan.operations),
  };
}

function limitToPlan(
  grants: ExtensionPermissionSet,
  session: IdentifyUserResponse,
  snapshot: ReturnType<typeof getCachedSubscriptionSnapshot>,
) {
  const sameWorkspace = snapshot && 'tenantId' in snapshot && session.tenant?.id === snapshot.tenantId;
  const plan = sameWorkspace && !snapshot.emailVerificationRequired ? snapshot : null;
  return intersectPermissions(grants, normalizeExtensionPermissions(plan));
}

function offlinePermissions(session: Pick<IdentifyUserResponse, 'user' | 'tenant' | 'permissions'>, externalId?: string) {
  const free = normalizeExtensionPermissions();
  const { user, tenant, permissions } = session;
  if (!permissions?.pages || !permissions?.operations || !user?.id || !tenant?.id ||
      (externalId && externalId !== user.externalId)) return free;
  const snapshot = getCachedSubscriptionSnapshot();
  const lease = snapshot && 'tenantId' in snapshot && snapshot.tenantId === tenant.id
    ? getValidOfflineEntitlementLease() : null;
  return intersectPermissions(normalizeExtensionPermissions(permissions), lease?.permissions || free);
}

function persistSession(session: IdentifyUserResponse) {
  const { user, tenant, expiresAt, permissions } = session;
  try {
    localStorage.setItem(SESSION_USER_KEY, JSON.stringify({ user, tenant, expiresAt, permissions }));
  } catch {
    // A failed write must not leave a less restrictive role available for restart.
    try { localStorage.removeItem(SESSION_USER_KEY); } catch { /* Storage unavailable. */ }
  }
}

export const authService = {
  _state: {
    isOnline: true,
    isAuthenticated: false,
    lastIdentifyResult: null,
    lastPermissions: null,
    permissionsUpdateInterval: null,
    networkCheckInterval: null,
    userId: 0,
    userAuth: null,
    networkMonitoringStarted: false,
    boundHandleNetworkOnline: null,
    boundHandleNetworkOffline: null,
    boundHandleTokenRefreshed: null,
  } as AuthServiceState,

  // Bumped whenever the signed-in account changes (sign-in, sign-out). A request that started
  // under an older value must not install its answer.
  _sessionGeneration: 0,
  _permissionRequest: 0,
  // Whether the server has connected this session to the open WhatsApp number.
  _numberConfirmed: true,
  // Whether that is still open: from the sign-in or the start until the server has answered with yes or no.
  _waitingForNumber: false,

  getSessionGeneration(): number {
    return this._sessionGeneration;
  },

  _emitSessionChanged(startupManaged = false): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:session-changed', {
        // Status only: listeners read account details from authService, not from the event,
        // so tokens are not passed around in window events.
        detail: {
          isAuthenticated: this._state.isAuthenticated,
          startupManaged,
        },
      }));
    }
  },

  _emitPermissionsUpdated(permissions: ExtensionPermissionSet): void {
    this._state.lastPermissions = permissions;
    if (this._state.userAuth) this._state.userAuth.permissions = permissions;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:permissions-updated', { detail: permissions }));
    }
  },

  /** Local changes go to the cloud only when the account is connected to the open number. */
  isNumberConfirmed(): boolean {
    return this._numberConfirmed;
  },

  /** What runs by schedule waits so long. After a final no, such as a full workspace, it runs on this device as before. */
  isWaitingForNumber(): boolean {
    return this._waitingForNumber;
  },

  _applyAuthenticatedSession(data: IdentifyUserResponse, startupManaged = false, numberConfirmed = true): IdentifyUserResponse {
    if (!data || typeof data.token !== 'string' || !data.token || !data.user || typeof data.user.id !== 'number') {
      throw new Error('Unexpected sign-in response');
    }
    if (data.subscription && data.subscription.tenantId !== data.tenant?.id) {
      throw new Error('Workspace mismatch in sign-in response');
    }
    this._sessionGeneration += 1;
    this._numberConfirmed = numberConfirmed;
    this._waitingForNumber = !numberConfirmed;
    const role = normalizeExtensionPermissions(data.permissions);
    if (!data.guest) onlineGrants.set(data, role);
    const normalizedPerms = data.subscription ? limitToPlan(role, data, data.subscription) : role;
    data.permissions = normalizedPerms;

    if (data.token) {
      apiClient.setAuthToken(data.token);
      apiClient.setRefreshToken(data.refreshToken || null);
      if (data.expiresAt) {
        apiClient.setTokenExpiresAt(data.expiresAt);
      }
      try {
        localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        if (data.refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
        else localStorage.removeItem(REFRESH_TOKEN_KEY);
        persistSession(data);
      } catch (storageError) {
        // A partially saved token and an old role must never be restored together.
        try { localStorage.removeItem(SESSION_USER_KEY); } catch { /* Storage unavailable. */ }
        debugLogger.warn('AuthService: Failed to persist auth session:', storageError);
      }

      if (numberConfirmed) websocketService.connect(data.token, true)
        .then(() => {
          initializeWebSocketEvents();
        })
        .catch((error) => {
          debugLogger.error('AuthService: Failed to connect WebSocket:', error);
        });
      // It opens once the number is connected.
      else websocketService.disconnect();
    }

    this._state.lastIdentifyResult = data;
    this._state.userAuth = data;
    this._state.userId = data.user?.id || 0;
    this._state.isOnline = true;
    this._state.isAuthenticated = Boolean(data.token && !data.guest);

    // Never carry the previous workspace's plan through a token-only bind.
    this._state.lastPermissions = normalizedPerms;
    cacheSubscriptionSnapshot(data.subscription || null);
    this._emitPermissionsUpdated(normalizedPerms);
    this._emitSessionChanged(startupManaged);

    if (data.token) {
      this.startPermissionsUpdate();
    }
    return data;
  },

  _buildGuestFallback(currentUser: WAContact, locale?: string, startupManaged = false): IdentifyUserResponse {
    const permissions = withGuestBulkAllowance(this.getDefaultPermissionSet());

    const guestResponse: IdentifyUserResponse = {
      guest: true,
      requiresAuth: true,
      plan: 'free',
      user: {
        id: 0,
        externalId: currentUser.id,
        displayName: currentUser.displayName || currentUser.name || 'User',
        phone: currentUser.phone || '',
        locale: locale || 'en',
        role: 'guest',
      },
      permissions,
      token: '',
      expiresAt: 0,
    };

    this._state.lastIdentifyResult = guestResponse;
    this._state.userAuth = guestResponse;
    this._state.userId = 0;
    this._state.isAuthenticated = false;
    this._emitPermissionsUpdated(permissions);
    this._emitSessionChanged(startupManaged);
    return guestResponse;
  },

  isAuthenticated(): boolean {
    return this._state.isAuthenticated && Boolean(apiClient.getAuthToken());
  },

  // Preserve identity, but never treat a cached login as an online entitlement.
  keepSessionOffline(externalId: string): void {
    const session = this._state.userAuth;
    if (!session) return;
    this._state.isOnline = false;
    this._numberConfirmed = false;
    this._waitingForNumber = true;
    onlineGrants.delete(session);
    this._emitPermissionsUpdated(offlinePermissions(session, externalId));
  },

  restoreSession(externalId?: string): boolean {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      if (!token) {
        return false;
      }
      apiClient.setAuthToken(token);
      const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
      if (refreshToken) {
        apiClient.setRefreshToken(refreshToken);
      }
      const rawSession = localStorage.getItem(SESSION_USER_KEY);
      if (rawSession) {
        const parsed = JSON.parse(rawSession);
        if (parsed?.expiresAt) {
          apiClient.setTokenExpiresAt(parsed.expiresAt);
        }
        const permissions = offlinePermissions(parsed, externalId);
        this._state.userAuth = {
          user: parsed.user,
          tenant: parsed.tenant,
          token,
          refreshToken: refreshToken || undefined,
          expiresAt: parsed.expiresAt || 0,
          permissions,
        };
        this._state.lastIdentifyResult = this._state.userAuth;
        this._state.userId = parsed?.user?.id || 0;
        this._state.isAuthenticated = true;
        this._numberConfirmed = false;
        this._waitingForNumber = true;
        this._emitPermissionsUpdated(permissions);
        this._emitSessionChanged();
      }
      return true;
    } catch {
      return false;
    }
  },

  async register(payload: RegisterPayload, options?: SignInOptions): Promise<IdentifyUserResponse> {
    this.startNetworkMonitoring();
    const response = await apiClient.request<IdentifyUserResponse, RegisterPayload>('/auth/register', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    if (!response.data) {
      throw new Error('Registration response was empty');
    }
    return this._applyIfCurrent(response.data, options);
  },

  // Changes the names of the signed-in owner and of the workspace (contract §4.1 item 13).
  async updateProfile(names: { displayName?: string; workspaceName?: string }): Promise<{ displayName: string; workspaceName: string }> {
    const generation = this._sessionGeneration;
    const response = await apiClient.request<Pick<IdentifyUserResponse, 'user' | 'tenant'>, typeof names>('/auth/profile', {
      method: 'PUT',
      body: names,
      skipWebSocket: true,
      // The account panel shows these errors itself.
      suppressErrorToast: true,
    });
    const displayName = response.data?.user?.displayName;
    const workspaceName = response.data?.tenant?.name;
    if (!displayName || !workspaceName) throw new Error('Unexpected profile response');
    if (generation !== this._sessionGeneration) throw new StaleSignInError();
    // Changed in place: the grants of a session belong to this object.
    const session = this._state.userAuth;
    if (session?.user && session.tenant) {
      session.user.displayName = displayName;
      session.tenant.name = workspaceName;
      persistSession(session);
    }
    return { displayName, workspaceName };
  },

  // Emails a verification code (contract §4.1 item 6). The answer is the same whether or not the
  // address is registered.
  async sendEmailCode(payload: { email: string; purpose: EmailCodePurpose; locale?: string }): Promise<SendEmailCodeResponse> {
    const response = await apiClient.request<SendEmailCodeResponse, typeof payload>('/auth/email/send-code', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    const data = response.data;
    if (!data || data.sent !== true || !(Number(data.resendAfterSeconds) > 0)) {
      throw new Error('Unexpected send-code response');
    }
    return data;
  },

  // Account email verification of the signed-in workspace (contract §4.1 item 10).
  async getAccountEmailStatus(): Promise<AccountEmailStatus> {
    const response = await apiClient.request<AccountEmailStatus>('/auth/email/verification', {
      method: 'GET',
      skipWebSocket: true,
      // The dialog shows these errors itself.
      suppressErrorToast: true,
    });
    return requireAccountEmailStatus(response.data);
  },

  async sendAccountVerificationCode(locale?: string): Promise<AccountEmailStatus> {
    const response = await apiClient.request<AccountEmailStatus, { locale?: string }>('/auth/email/verification/send-code', {
      method: 'POST',
      body: { locale },
      skipWebSocket: true,
      // The dialog shows these errors itself.
      suppressErrorToast: true,
    });
    return requireAccountEmailStatus(response.data);
  },

  async confirmAccountVerification(code: string): Promise<AccountEmailStatus> {
    const response = await apiClient.request<AccountEmailStatus, { code: string }>('/auth/email/verification/confirm', {
      method: 'POST',
      body: { code },
      skipWebSocket: true,
      // The dialog shows these errors itself.
      suppressErrorToast: true,
    });
    return requireAccountEmailStatus(response.data, true);
  },

  // Binds an account email to a workspace that has none (contract §4.1 item 10, #72).
  async sendAttachEmailCode(email: string, locale?: string): Promise<void> {
    const response = await apiClient.request<{ sent: boolean }, { email: string; locale?: string }>('/auth/email/attach/send-code', {
      method: 'POST',
      body: { email, locale },
      skipWebSocket: true,
      // The dialog shows these errors itself.
      suppressErrorToast: true,
    });
    if (response.data?.sent !== true) {
      throw new Error('Unexpected send-code response');
    }
  },

  async confirmAttachEmail(email: string, code: string): Promise<AccountEmailStatus> {
    const response = await apiClient.request<AccountEmailStatus, { email: string; code: string }>('/auth/email/attach/confirm', {
      method: 'POST',
      body: { email, code },
      skipWebSocket: true,
      // The dialog shows these errors itself.
      suppressErrorToast: true,
    });
    return requireAccountEmailStatus(response.data, true);
  },

  // Sets a new password with a `reset_password` code (contract §4.1 item 7). Does not sign in.
  async resetPassword(payload: { email: string; code: string; newPassword: string }): Promise<void> {
    const response = await apiClient.request<{ reset: boolean }, typeof payload>('/auth/password/reset', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    if (response.data?.reset !== true) {
      throw new Error('Unexpected password reset response');
    }
  },

  // Applies a sign-in answer only if the form that asked for it still wants it (the user may have
  // closed the dialog or started another sign-in meanwhile).
  _applyIfCurrent(data: IdentifyUserResponse | undefined, options?: SignInOptions, numberConfirmed = false): IdentifyUserResponse {
    if (options?.isCurrent && !options.isCurrent()) {
      throw new StaleSignInError();
    }
    if (options?.expectEmail) {
      const got = String((data?.user as { email?: string } | undefined)?.email || '').trim().toLowerCase();
      if (got !== options.expectEmail.trim().toLowerCase()) {
        throw new GoogleAccountMismatchError();
      }
    }
    return this._applyAuthenticatedSession(data as IdentifyUserResponse, false, numberConfirmed);
  },

  // Google sign-in with an ID token (extension, contract §4.1 item 8).
  async googleSignIn(payload: GoogleIdTokenPayload, options?: SignInOptions): Promise<IdentifyUserResponse> {
    this.startNetworkMonitoring();
    const response = await apiClient.request<IdentifyUserResponse, GoogleIdTokenPayload>('/auth/google', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    return this._applyIfCurrent(response.data, options);
  },

  // Google sign-in with a desktop loopback authorization code (contract §4.1 item 9).
  async googleExchange(payload: GoogleExchangePayload, options?: SignInOptions): Promise<IdentifyUserResponse> {
    this.startNetworkMonitoring();
    const response = await apiClient.request<IdentifyUserResponse, GoogleExchangePayload>('/auth/google/exchange', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    return this._applyIfCurrent(response.data, options);
  },

  async login(payload: LoginPayload, options?: SignInOptions): Promise<IdentifyUserResponse> {
    this.startNetworkMonitoring();
    const response = await apiClient.request<IdentifyUserResponse, LoginPayload>('/auth/login', {
      method: 'POST',
      body: payload,
      skipTokenRefresh: true,
      skipWebSocket: true,
    });
    if (!response.data) {
      throw new Error('Login response was empty');
    }
    return this._applyIfCurrent(response.data, options);
  },

  async bindWhatsApp(currentUser: WAContact, locale?: string, options?: SignInOptions & { resume?: boolean; confirmNewSeat?: boolean; background?: boolean }): Promise<IdentifyUserResponse> {
    const generation = this._sessionGeneration;
    const response = await apiClient.request<IdentifyUserResponse, BindWhatsAppPayload>('/auth/bind-whatsapp', {
      method: 'POST',
      skipWebSocket: true,
      timeout: 15_000,
      // Nobody asked for a try in the background. Only a full workspace opens its dialog.
      ...(options?.background ? { suppressErrorToast: true, keepPaywallEvent: true } : {}),
      body: {
        externalId: currentUser.id,
        displayName: currentUser.displayName || currentUser.name,
        phone: currentUser.phone,
        locale,
        profileImage: currentUser.profilePicThumb,
        ...(options?.confirmNewSeat ? { confirmNewSeat: true as const } : {}),
      },
    }).catch((error) => {
      const comesLater = options?.background && options.isCurrent?.() === false;
      if (!comesLater && generation === this._sessionGeneration && !isTemporaryBindFailure(error) && error?.code !== 'SEAT_CONFIRMATION_REQUIRED') {
        this._waitingForNumber = false;
      }
      throw error;
    });
    if (!response.data) {
      throw new Error('WhatsApp binding response was empty');
    }
    // Signed out or into another account meanwhile: this answer belongs to the old session.
    if (generation !== this._sessionGeneration) {
      throw new StaleSignInError();
    }
    if (options?.resume) {
      if (!options.isCurrent?.() || response.data.user?.externalId !== currentUser.id ||
          response.data.tenant?.id !== this._state.userAuth?.tenant?.id) {
        throw new StaleSignInError();
      }
      return this._applyAuthenticatedSession(response.data, true);
    }
    return this._applyIfCurrent(response.data, options, true);
  },

  logout(options?: { startupManaged: boolean }): void {
    this._sessionGeneration += 1;
    this._numberConfirmed = true;
    this._waitingForNumber = false;
    this.stopPermissionsUpdate();
    apiClient.setAuthToken(null);
    apiClient.setRefreshToken(null);
    websocketService.disconnect();
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.removeItem(SESSION_USER_KEY);
    } catch {}
    cacheSubscriptionSnapshot(null);

    const defaults = withGuestBulkAllowance(this.getDefaultPermissionSet());
    this._state.isAuthenticated = false;
    this._state.userId = 0;
    this._state.userAuth = null;
    this._state.lastIdentifyResult = null;
    this._emitPermissionsUpdated(defaults);
    this._emitSessionChanged(options?.startupManaged);
  },

  /**
   * Identify the user (guest Free mode when ALLOW_LEGACY_IDENTIFY=false or offline).
   * Respects 24h signed offline entitlementToken lease when available; never issues an offline-token.
   */
  async identify(
    currentUser: WAContact, locale?: string, catchNetworkError?: boolean, startupCurrent?: () => boolean,
  ): Promise<IdentifyUserResponse> {
    const generation = this._sessionGeneration;
    const current = () => generation === this._sessionGeneration && (!startupCurrent || startupCurrent());
    const payload = buildPayload(currentUser, locale);

    try {
      this.startNetworkMonitoring();
      const response = await apiClient.request<IdentifyUserResponse, IdentifyUserPayload>('/auth/identify', {
        method: 'POST',
        body: payload,
        skipTokenRefresh: true,
        skipWebSocket: true,
        ...(startupCurrent ? { timeout: 15_000 } : {}),
      });

      if (!current()) throw new StaleSignInError();
      const data = response.data;
      if (data?.token) {
        return this._applyAuthenticatedSession(data, Boolean(startupCurrent));
      }

      // Guest Free mode returned by backend (requiresAuth=true, token="")
      const permissions = withGuestBulkAllowance(normalizeExtensionPermissions(data?.permissions));
      const guestResult: IdentifyUserResponse = {
        guest: true,
        requiresAuth: data?.requiresAuth ?? true,
        plan: data?.plan || 'free',
        user: data?.user || {
          id: 0,
          externalId: currentUser.id,
          displayName: currentUser.displayName || currentUser.name || 'User',
          phone: currentUser.phone || '',
          locale: locale || 'en',
          role: 'guest',
        },
        permissions,
        token: '',
        expiresAt: 0,
      };
      this._state.lastIdentifyResult = guestResult;
      this._state.userAuth = guestResult;
      this._state.userId = 0;
      this._state.isOnline = true;
      this._state.isAuthenticated = false;
      this._emitPermissionsUpdated(permissions);
      this._emitSessionChanged(Boolean(startupCurrent));
      return guestResult;
    } catch (error) {
      if (!current()) throw new StaleSignInError();
      if (catchNetworkError) {
        throw error;
      }
      debugLogger.warn('AuthService: Network identify failed, applying fail-closed/leased permissions:', error);
      this._state.isOnline = false;
      // Startup owns one retry loop for both seat binding and guest identification.
      if (!startupCurrent) this.startNetworkRecovery(currentUser, locale);
      return this._buildGuestFallback(currentUser, locale, Boolean(startupCurrent));
    }
  },

  /**
   * Get permissions with 24h signed lease fallback or fail-closed Free defaults.
   */
  async getPermissions(): Promise<ExtensionPermissionSet> {
    if (!apiClient.getAuthToken()) {
      const permissions = withGuestBulkAllowance(this.getDefaultPermissionSet());
      this._emitPermissionsUpdated(permissions);
      return permissions;
    }

    const request = ++this._permissionRequest;
    const generation = emailVerificationGeneration();
    const sessionGeneration = this._sessionGeneration;
    const stale = () => request !== this._permissionRequest || generation !== emailVerificationGeneration()
      || sessionGeneration !== this._sessionGeneration;
    const current = () => this._state.lastPermissions || this.getDefaultPermissionSet();
    try {
      const response = await apiClient.request<Partial<ExtensionPermissionSet>>('/auth/permissions', { suppressErrorToast: true });
      // A partial or empty retry must not restore permissive legacy defaults.
      if (current().roleUnavailable && !response.data?.roleUnavailable) {
        for (const kind of ['pages', 'operations'] as const) {
          const flags = response.data?.[kind];
          if (!flags || !Object.keys(this.getDefaultPermissionSet()[kind]).every(key => typeof flags[key] === 'boolean')) {
            throw new Error('Incomplete role permissions');
          }
        }
      }
      if (stale()) return current();
      const grants = normalizeExtensionPermissions(response.data);
      this._state.isOnline = true;
      const session = this._state.userAuth;
      if (!session || !this.isAuthenticated()) {
        const free = intersectPermissions(grants, this.getDefaultPermissionSet());
        const permissions = session?.guest ? withGuestBulkAllowance(free) : free;
        this._emitPermissionsUpdated(permissions);
        return permissions;
      }
      onlineGrants.set(session, grants);
      const permissions = limitToPlan(grants, session, getCachedSubscriptionSnapshot());
      this._emitPermissionsUpdated(permissions);
      persistSession(session);
      return permissions;
    } catch (error) {
      if (stale()) return current();
      debugLogger.warn('AuthService: Failed to get permissions, checking offline entitlement lease:', error);
      this._state.isOnline = false;
      const session = this._state.userAuth;
      if (session) onlineGrants.delete(session);
      const fallback = session && this.isAuthenticated() ? offlinePermissions(session) : this.getDefaultPermissionSet();
      this._emitPermissionsUpdated(fallback);
      return fallback;
    }
  },

  getDefaultPermissions(): Record<string, boolean> {
    return { ...defaultExtensionPages };
  },

  getDefaultPermissionSet(): ExtensionPermissionSet {
    return {
      pages: { ...defaultExtensionPages },
      operations: { ...defaultExtensionOperations },
    };
  },

  startPermissionsUpdate() {
    if (this._state.permissionsUpdateInterval) {
      clearInterval(this._state.permissionsUpdateInterval);
    }

    this._state.permissionsUpdateInterval = setInterval(async () => {
      try {
        await this.getPermissions();
        if (this.isAuthenticated()) {
          await billingService.getSubscription().catch(() => null);
        }
        debugLogger.log('AuthService: Permissions updated successfully');
      } catch (error) {
        debugLogger.warn('AuthService: Failed to update permissions:', error);
      }
    }, 60000);
  },

  stopPermissionsUpdate() {
    if (this._state.permissionsUpdateInterval) {
      clearInterval(this._state.permissionsUpdateInterval);
      this._state.permissionsUpdateInterval = null;
    }
  },

  startNetworkMonitoring() {
    if (this._state.networkMonitoringStarted) {
      return;
    }

    if (typeof window !== 'undefined') {
      this._state.boundHandleNetworkOnline ||= this.handleNetworkOnline.bind(this) as EventListener;
      this._state.boundHandleNetworkOffline ||= this.handleNetworkOffline.bind(this) as EventListener;
      this._state.boundHandleTokenRefreshed ||= this.handleTokenRefreshed.bind(this) as EventListener;
      window.addEventListener('online', this._state.boundHandleNetworkOnline);
      window.addEventListener('offline', this._state.boundHandleNetworkOffline);
      window.addEventListener('api:token-refreshed', this._state.boundHandleTokenRefreshed);
      this._state.networkMonitoringStarted = true;
    }
  },

  handleTokenRefreshed(_event: CustomEvent<{ token: string }>) {
    debugLogger.log('AuthService: Token refreshed event received');
  },

  startNetworkRecovery(currentUser: WAContact, locale?: string) {
    if (this._state.networkCheckInterval) {
      clearInterval(this._state.networkCheckInterval);
    }

    const generation = this._sessionGeneration;
    this._state.networkCheckInterval = setInterval(async () => {
      if (generation !== this._sessionGeneration) {
        clearInterval(this._state.networkCheckInterval!);
        this._state.networkCheckInterval = null;
        return;
      }
      if (!this._state.isOnline) {
        try {
          await this.identify(currentUser, locale, true);
          if (this._state.isOnline) {
            this.handleNetworkRecovery();
          }
        } catch (error) {
          debugLogger.warn('AuthService: Failed to check network recovery:', error);
        }
      }
    }, 30000);
  },

  handleNetworkOnline(): void {
    debugLogger.log('AuthService: Network came online');
    this._state.isOnline = true;
    this.handleNetworkRecovery();
  },

  handleNetworkOffline(): void {
    debugLogger.log('AuthService: Network went offline');
    this._state.isOnline = false;
    if (this._state.userAuth) onlineGrants.delete(this._state.userAuth);
  },

  handleNetworkRecovery(): void {
    if (this._state.isOnline) {
      if (this._state.networkCheckInterval) {
        clearInterval(this._state.networkCheckInterval);
        this._state.networkCheckInterval = null;
      }

      if (apiClient.getAuthToken()) {
        this.startPermissionsUpdate();
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:network-recovered'));
      }
    }
  },

  getState(): AuthServiceState {
    return this._state;
  },

  getUserId(): number {
    const userId = this._state.userId;
    if (!userId) {
      return 0;
    }
    return userId;
  },

  cleanup(): void {
    this.stopPermissionsUpdate();

    if (this._state.networkCheckInterval) {
      clearInterval(this._state.networkCheckInterval);
      this._state.networkCheckInterval = null;
    }

    if (typeof window !== 'undefined') {
      if (this._state.boundHandleNetworkOnline) {
        window.removeEventListener('online', this._state.boundHandleNetworkOnline);
      }
      if (this._state.boundHandleNetworkOffline) {
        window.removeEventListener('offline', this._state.boundHandleNetworkOffline);
      }
      if (this._state.boundHandleTokenRefreshed) {
        window.removeEventListener('api:token-refreshed', this._state.boundHandleTokenRefreshed);
      }
      this._state.networkMonitoringStarted = false;
    }
  },

  generateUniqueId(prefix: string = ''): string {
    return `${this._state.userId}_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, -1)}`;
  },
};

// The AI gate asks whether a user is signed in (a guest may also hold a token).
apiClient.setSignedInCheck(() => authService.isAuthenticated());
apiClient.setNumberConfirmedCheck(() => authService.isNumberConfirmed());

export type { IdentifyUserResponse };

if (typeof window !== 'undefined') {
  window.addEventListener('billing:subscription-updated', (event) => {
    const snapshot = (event as CustomEvent<SubscriptionSnapshot | null>).detail;
    if (!snapshot) return;
    if (!snapshot.emailVerificationRequired && !authService.isAuthenticated()) return;
    const state = authService.getState();
    const session = state.userAuth;
    const grants = session && onlineGrants.get(session);
    if (session && grants) {
      authService._emitPermissionsUpdated(limitToPlan(grants, session, snapshot));
      persistSession(session);
      return;
    }
    // Without a fresh server read, a plan can only narrow the existing access.
    const current = normalizeExtensionPermissions(state.lastPermissions);
    const plan = normalizeExtensionPermissions(snapshot.emailVerificationRequired ? null : snapshot);
    authService._emitPermissionsUpdated(intersectPermissions(current, plan));
  });
}
