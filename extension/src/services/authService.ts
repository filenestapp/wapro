import type { WAContact } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { apiClient, EMAIL_VERIFICATION_REQUIRED_EVENT } from './apiClient';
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
  type SubscriptionSnapshot,
} from './billingService';
import { guestBulkLimit, withGuestBulkAllowance } from './guestBulkLimit';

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
}

interface TenantInfo {
  id: number;
  code: string;
  name: string;
}

interface BindToTenantPayload {
  tenantCode: string;
}

interface BindToTenantResponse {
  user: {
    id: string;
    displayName: string;
    phone: string;
    locale: string;
    role: string;
  };
  tenant: {
    id: number;
    code: string;
    name: string;
  };
  permissions: ExtensionPermissionSet;
  token: string;
  refreshToken?: string;
  expiresAt: number;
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
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:permissions-updated', { detail: permissions }));
    }
  },

  _applyAuthenticatedSession(data: IdentifyUserResponse, startupManaged = false): IdentifyUserResponse {
    if (!data || typeof data.token !== 'string' || !data.token || !data.user || typeof data.user.id !== 'number') {
      throw new Error('Unexpected sign-in response');
    }
    this._sessionGeneration += 1;
    const normalizedPerms = normalizeExtensionPermissions(data.permissions);
    // Signed in: the guest BulkMessage allowance no longer applies (contract §4.1.2).
    guestBulkLimit.reset();
    data.permissions = normalizedPerms;

    if (data.token) {
      apiClient.setAuthToken(data.token);
      if (data.refreshToken) {
        apiClient.setRefreshToken(data.refreshToken);
      }
      if (data.expiresAt) {
        apiClient.setTokenExpiresAt(data.expiresAt);
      }
      try {
        localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        if (data.refreshToken) {
          localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
        }
        localStorage.setItem(SESSION_USER_KEY, JSON.stringify({
          user: data.user,
          tenant: data.tenant,
          expiresAt: data.expiresAt,
        }));
      } catch (storageError) {
        debugLogger.warn('AuthService: Failed to persist auth session:', storageError);
      }

      websocketService.connect(data.token, true)
        .then(() => {
          initializeWebSocketEvents();
        })
        .catch((error) => {
          debugLogger.error('AuthService: Failed to connect WebSocket:', error);
        });
    }

    if (data.subscription) {
      cacheSubscriptionSnapshot(data.subscription);
    }

    this._state.lastIdentifyResult = data;
    this._state.userAuth = data;
    this._state.userId = data.user?.id || 0;
    this._state.isOnline = true;
    this._state.isAuthenticated = Boolean(data.token && !data.guest);

    this._emitPermissionsUpdated(normalizedPerms);
    this._emitSessionChanged(startupManaged);

    if (data.token) {
      this.startPermissionsUpdate();
    }
    return data;
  },

  _buildGuestFallback(currentUser: WAContact, locale?: string, startupManaged = false): IdentifyUserResponse {
    const lease = getValidOfflineEntitlementLease();
    const permissions = withGuestBulkAllowance(lease ? lease.permissions : this.getDefaultPermissionSet());

    const guestResponse: IdentifyUserResponse = {
      guest: true,
      requiresAuth: true,
      plan: lease?.planCode || 'free',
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
    const lease = session.user?.externalId === externalId ? getValidOfflineEntitlementLease() : null;
    session.permissions = lease?.permissions || this.getDefaultPermissionSet();
    this._emitPermissionsUpdated(session.permissions);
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
        const lease = !externalId || parsed.user?.externalId === externalId
          ? getValidOfflineEntitlementLease() : null;
        const permissions = lease?.permissions || this.getDefaultPermissionSet();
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
  _applyIfCurrent(data: IdentifyUserResponse | undefined, options?: SignInOptions): IdentifyUserResponse {
    if (options?.isCurrent && !options.isCurrent()) {
      throw new StaleSignInError();
    }
    if (options?.expectEmail) {
      const got = String((data?.user as { email?: string } | undefined)?.email || '').trim().toLowerCase();
      if (got !== options.expectEmail.trim().toLowerCase()) {
        throw new GoogleAccountMismatchError();
      }
    }
    return this._applyAuthenticatedSession(data as IdentifyUserResponse);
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

  async bindWhatsApp(currentUser: WAContact, locale?: string, options?: SignInOptions & { resume?: boolean }): Promise<IdentifyUserResponse> {
    const generation = this._sessionGeneration;
    const response = await apiClient.request<IdentifyUserResponse, BindWhatsAppPayload>('/auth/bind-whatsapp', {
      method: 'POST',
      skipWebSocket: true,
      timeout: 15_000,
      body: {
        externalId: currentUser.id,
        displayName: currentUser.displayName || currentUser.name,
        phone: currentUser.phone,
        locale,
        profileImage: currentUser.profilePicThumb,
      },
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
    return this._applyIfCurrent(response.data, options);
  },

  logout(options?: { startupManaged: boolean }): void {
    this._sessionGeneration += 1;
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
      const lease = getValidOfflineEntitlementLease();
      const permissions = withGuestBulkAllowance(lease ? lease.permissions : this.getDefaultPermissionSet());
      this._emitPermissionsUpdated(permissions);
      return permissions;
    }

    try {
      const generation = emailVerificationGeneration();
      const response = await apiClient.request<Partial<ExtensionPermissionSet>>('/auth/permissions');
      if (generation !== emailVerificationGeneration()) {
        // The verification state changed meanwhile; this reply is from before it.
        return this._state.lastPermissions || this.getDefaultPermissionSet();
      }
      const permissions = normalizeExtensionPermissions(response.data);
      this._state.isOnline = true;
      this._emitPermissionsUpdated(permissions);
      return permissions;
    } catch (error) {
      debugLogger.warn('AuthService: Failed to get permissions, checking offline entitlement lease:', error);
      this._state.isOnline = false;
      const lease = getValidOfflineEntitlementLease();
      const fallbackPermissions = lease ? lease.permissions : this.getDefaultPermissionSet();
      this._emitPermissionsUpdated(fallbackPermissions);
      return fallbackPermissions;
    }
  },

  async getTenantInfo(tenantCode: string): Promise<TenantInfo> {
    const response = await apiClient.request<TenantInfo>(`/auth/tenant/${tenantCode}`);
    return response.data!;
  },

  async bindToTenant(tenantCode: string): Promise<BindToTenantResponse> {
    const payload: BindToTenantPayload = { tenantCode };
    const response = await apiClient.request<BindToTenantResponse, BindToTenantPayload>('/auth/bind-tenant', {
      method: 'POST',
      body: payload,
    });
    if (response.data) {
      response.data.permissions = normalizeExtensionPermissions(response.data.permissions);
    }
    if (response.data?.token) {
      apiClient.setAuthToken(response.data.token);
      if (response.data.refreshToken) {
        apiClient.setRefreshToken(response.data.refreshToken);
      }
      if (response.data.expiresAt) {
        apiClient.setTokenExpiresAt(response.data.expiresAt);
      }
    }
    return response.data!;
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

export type { IdentifyUserResponse };

// Contract §4.1 item 10: a request refused until the account email is verified switches the
// panel's permissions to Free at once (billingService drops the offline lease on the same event).
if (typeof window !== 'undefined') {
  window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, () => {
    if (authService.isAuthenticated()) {
      authService._emitPermissionsUpdated(authService.getDefaultPermissionSet());
    }
  });
}
