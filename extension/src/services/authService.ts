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
  user: {
    id: number;
    externalId: string;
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
    name: user.displayName,
    phone: user.phone,
    locale,
    profilePicUrl: user.profilePicThumb,
  },
});

interface AuthServiceState {
  isOnline: boolean;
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
  // Internal state.
  _state: {
    isOnline: true,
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

  /**
   * Identify the user with network fallback support.
   */
  async identify(currentUser: WAContact, locale?: string, catchNetworkError?: boolean): Promise<IdentifyUserResponse> {
    const payload = buildPayload(currentUser, locale);

    try {
      // Start network status monitoring.
      this.startNetworkMonitoring();
      const response = await apiClient.request<IdentifyUserResponse, IdentifyUserPayload>('/auth/identify', {
        method: 'POST',
        body: payload,
        skipTokenRefresh: true,
        skipWebSocket: true,
      });
      if (response.data) {
        response.data.permissions = normalizeExtensionPermissions(response.data.permissions);
      }

      if (response.data?.token) {
        apiClient.setAuthToken(response.data.token);
        try {
          localStorage.setItem('wa-plus-auth-token', response.data.token);
        } catch (storageError) {
          debugLogger.warn('AuthService: Failed to persist auth token:', storageError);
        }

        // Save the refresh token and expiration time.
        if (response.data.refreshToken) {
          apiClient.setRefreshToken(response.data.refreshToken);
        }
        if (response.data.expiresAt) {
          apiClient.setTokenExpiresAt(response.data.expiresAt);
        }

        // Connect to WebSocket after authentication
        const token = response.data.token;
        debugLogger.log('AuthService: ===== WEBSOCKET CONNECTION INITIATED =====');
        debugLogger.log('AuthService: Token available:', !!token);
        debugLogger.log('AuthService: Token length:', token?.length || 0);
        debugLogger.log('AuthService: Connecting to WebSocket...');
        websocketService.connect(token, true)
          .then(() => {
            debugLogger.log('AuthService: ===== WEBSOCKET CONNECTED SUCCESSFULLY =====');
            debugLogger.log('AuthService: WebSocket connected successfully');

            // Initialize all configured WebSocket events
            debugLogger.log('AuthService: Initializing WebSocket events...');
            initializeWebSocketEvents();
            debugLogger.log('AuthService: WebSocket events initialized');
          })
          .catch((error) => {
            debugLogger.error('AuthService: ===== WEBSOCKET CONNECTION FAILED =====');
            debugLogger.error('AuthService: Failed to connect WebSocket:', error);
            debugLogger.error('AuthService: Error details:', {
              message: error?.message,
              stack: error?.stack
            });
            // WebSocket connection is optional, don't block app initialization
          });

        this._state.lastIdentifyResult = response.data;
        this._state.isOnline = true;
        this._state.userId = response.data.user.id;
        this._state.userAuth = response.data;
        // Start periodic permission updates after success; do not proactively refresh the token.
        this.startPermissionsUpdate();
      }
      this._state.userAuth = response.data || null;
      return response.data as IdentifyUserResponse;
    } catch (error) {
      if (catchNetworkError) {
        throw error;
      }
      debugLogger.warn('AuthService: Network identify failed, entering offline mode:', error);
      this._state.isOnline = false;

      // Return a default response after a network failure to support offline mode.
      const offlineResponse: IdentifyUserResponse = {
        user: {
          id: 0,
          externalId: currentUser.id,
          displayName: currentUser.name || 'User',
          phone: currentUser.phone || '',
          locale: locale || 'en',
          role: 'user',
        },
        permissions: this.getDefaultPermissionSet(),
        token: 'offline-token',
        expiresAt: Date.now() + 3600 * 1000 * 24 * 30, // 30 days from now
      };

      // Start network recovery monitoring.
      this._state.lastIdentifyResult = offlineResponse;

      // Start network recovery monitoring.
      this.startNetworkRecovery(currentUser, locale);

      // Return the default response.
      this._state.userAuth = offlineResponse;
      return offlineResponse;
    }
  },

  /**
   * Get permissions with cached fallback support.
   */
  async getPermissions(): Promise<ExtensionPermissionSet> {
    try {
      const response = await apiClient.request<Partial<ExtensionPermissionSet>>('/auth/permissions');
      const permissions = normalizeExtensionPermissions(response.data);
    this._state.lastPermissions = permissions;
    this._state.isOnline = true;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:permissions-updated', { detail: permissions }));
    }
    return permissions;
    } catch (error) {
      debugLogger.warn('AuthService: Failed to get permissions, using cached/default:', error);
      this._state.isOnline = false;

      // Use cached or default permissions.
      const fallbackPermissions = this._state.lastPermissions || this.getDefaultPermissionSet();
      return fallbackPermissions;
    }
  },

  /**
   * Get tenant information.
   */
  async getTenantInfo(tenantCode: string): Promise<TenantInfo> {
    const response = await apiClient.request<TenantInfo>(`/auth/tenant/${tenantCode}`);
    return response.data!;
  },

  /**
   * Bind the user to a tenant.
   */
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

        // Save the refresh token and expiration time.
      if (response.data.refreshToken) {
        apiClient.setRefreshToken(response.data.refreshToken);
      }
      if (response.data.expiresAt) {
        apiClient.setTokenExpiresAt(response.data.expiresAt);
      }
    }
    return response.data!;
  },

  /**
   * Get default permissions.
   */
  getDefaultPermissions(): Record<string, boolean> {
    return { ...defaultExtensionPages };
  },

  getDefaultPermissionSet(): ExtensionPermissionSet {
    return {
      pages: { ...defaultExtensionPages },
      operations: { ...defaultExtensionOperations },
    };
  },

  /**
   * Start the periodic permission update mechanism.
   */
  startPermissionsUpdate() {
    // Clear the existing timer.
    if (this._state.permissionsUpdateInterval) {
      clearInterval(this._state.permissionsUpdateInterval);
    }

    // Update permissions once per minute.
    this._state.permissionsUpdateInterval = setInterval(async () => {
      try {
        // Update permissions.
        await this.getPermissions();
        debugLogger.log('AuthService: Permissions updated successfully');
      } catch (error) {
        debugLogger.warn('AuthService: Failed to update permissions:', error);
      }
    }, 60000); // 60 seconds.
  },

  /**
   * Stop periodic permission updates.
   */
  stopPermissionsUpdate() {
    if (this._state.permissionsUpdateInterval) {
      clearInterval(this._state.permissionsUpdateInterval);
      this._state.permissionsUpdateInterval = null;
    }
  },

  /**
   * Start network status monitoring.
   */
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

  /**
   * Handle a token refresh event.
   */
  handleTokenRefreshed(event: CustomEvent<{ token: string }>) {
    debugLogger.log('AuthService: Token refreshed event received');
    // The API client already updated the token; this only records the event.
    // Trigger any additional updates here if needed.
  },

  /**
   * Start network recovery monitoring.
   */
  startNetworkRecovery(currentUser: WAContact, locale?: string) {
    if (this._state.networkCheckInterval) {
      clearInterval(this._state.networkCheckInterval);
    }

    // Check every 30 seconds for network recovery.
    this._state.networkCheckInterval = setInterval(async () => {
      if (!this._state.isOnline) {
        try {
          // Use identify to check whether the connection has recovered.
          await this.identify(currentUser, locale, true);
          if (this._state.isOnline) {
            this.handleNetworkRecovery();
          } else {
            debugLogger.log('AuthService: Network still offline');
          }
        } catch (error) {
          debugLogger.warn('AuthService: Failed to check network recovery:', error);
        }
      }
    }, 30000); // 30 seconds.
  },

  /**
   * Handle the network online event.
   */
  handleNetworkOnline(): void {
    debugLogger.log('AuthService: Network came online');
    this._state.isOnline = true;
    this.handleNetworkRecovery();
  },

  /**
   * Handle the network offline event.
   */
  handleNetworkOffline(): void {
    debugLogger.log('AuthService: Network went offline');
    this._state.isOnline = false;
  },

  /**
   * Handle network recovery.
   */
  handleNetworkRecovery(): void {
    if (this._state.isOnline) {
      // Stop the network check timer.
      if (this._state.networkCheckInterval) {
        clearInterval(this._state.networkCheckInterval);
        this._state.networkCheckInterval = null;
      }

      // Restart permission updates.
      this.startPermissionsUpdate();

      // Dispatch the network recovery event.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:network-recovered'));
      }
    }
  },

  /**
   * Get the current state.
   */
  getState(): AuthServiceState {
    return this._state;
  },

  getUserId(): number  {
    const userId = this._state.userId;
    if (!userId) {
      debugLogger.warn('AuthService: User ID not found');
      return 0;
    }
    return userId;
  },

  /**
   * Clean up resources.
   */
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

  generateUniqueId(prefix: string = ''): string  {
    return `${this._state.userId}_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, -1)}`;
  }
};

export type { IdentifyUserResponse };
