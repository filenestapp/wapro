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
  getValidOfflineEntitlementLease,
  type SubscriptionSnapshot,
} from './billingService';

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

  _emitSessionChanged(): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:session-changed', {
        detail: {
          isAuthenticated: this._state.isAuthenticated,
          userAuth: this._state.userAuth,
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

  _applyAuthenticatedSession(data: IdentifyUserResponse): IdentifyUserResponse {
    const normalizedPerms = normalizeExtensionPermissions(data.permissions);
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
    this._emitSessionChanged();

    if (data.token) {
      this.startPermissionsUpdate();
    }
    return data;
  },

  _buildGuestFallback(currentUser: WAContact, locale?: string): IdentifyUserResponse {
    const lease = getValidOfflineEntitlementLease();
    const permissions = lease ? lease.permissions : this.getDefaultPermissionSet();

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
    this._emitSessionChanged();
    return guestResponse;
  },

  isAuthenticated(): boolean {
    return this._state.isAuthenticated && Boolean(apiClient.getAuthToken());
  },

  restoreSession(): boolean {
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
        const lease = getValidOfflineEntitlementLease();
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

  async register(payload: RegisterPayload): Promise<IdentifyUserResponse> {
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
    return this._applyAuthenticatedSession(response.data);
  },

  async login(payload: LoginPayload): Promise<IdentifyUserResponse> {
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
    return this._applyAuthenticatedSession(response.data);
  },

  async bindWhatsApp(currentUser: WAContact, locale?: string): Promise<IdentifyUserResponse> {
    const response = await apiClient.request<IdentifyUserResponse, BindWhatsAppPayload>('/auth/bind-whatsapp', {
      method: 'POST',
      skipWebSocket: true,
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
    return this._applyAuthenticatedSession(response.data);
  },

  logout(): void {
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

    const defaults = this.getDefaultPermissionSet();
    this._state.isAuthenticated = false;
    this._state.userId = 0;
    this._state.userAuth = null;
    this._state.lastIdentifyResult = null;
    this._emitPermissionsUpdated(defaults);
    this._emitSessionChanged();
  },

  /**
   * Identify the user (guest Free mode when ALLOW_LEGACY_IDENTIFY=false or offline).
   * Respects 24h signed offline entitlementToken lease when available; never issues an offline-token.
   */
  async identify(currentUser: WAContact, locale?: string, catchNetworkError?: boolean): Promise<IdentifyUserResponse> {
    const payload = buildPayload(currentUser, locale);

    try {
      this.startNetworkMonitoring();
      const response = await apiClient.request<IdentifyUserResponse, IdentifyUserPayload>('/auth/identify', {
        method: 'POST',
        body: payload,
        skipTokenRefresh: true,
        skipWebSocket: true,
      });

      const data = response.data;
      if (data?.token) {
        return this._applyAuthenticatedSession(data);
      }

      // Guest Free mode returned by backend (requiresAuth=true, token="")
      const permissions = normalizeExtensionPermissions(data?.permissions);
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
      this._emitSessionChanged();
      return guestResult;
    } catch (error) {
      if (catchNetworkError) {
        throw error;
      }
      debugLogger.warn('AuthService: Network identify failed, applying fail-closed/leased permissions:', error);
      this._state.isOnline = false;
      this.startNetworkRecovery(currentUser, locale);
      return this._buildGuestFallback(currentUser, locale);
    }
  },

  /**
   * Get permissions with 24h signed lease fallback or fail-closed Free defaults.
   */
  async getPermissions(): Promise<ExtensionPermissionSet> {
    if (!apiClient.getAuthToken()) {
      const lease = getValidOfflineEntitlementLease();
      const permissions = lease ? lease.permissions : this.getDefaultPermissionSet();
      this._emitPermissionsUpdated(permissions);
      return permissions;
    }

    try {
      const response = await apiClient.request<Partial<ExtensionPermissionSet>>('/auth/permissions');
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

    this._state.networkCheckInterval = setInterval(async () => {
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

export type { IdentifyUserResponse };
