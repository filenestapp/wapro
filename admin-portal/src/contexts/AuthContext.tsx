import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import apiService, { type RegisterWorkspaceRequest, type RegisterWorkspaceResponse } from '../services/api';

interface User {
  id: number;
  tenantId?: number;
  tenantCode?: string;
  tenantName?: string;
  username: string;
  email: string;
  displayName: string;
  role: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

interface AuthContextType {
  user: User | null;
  permissions: string[];
  loading: boolean;
  login: (username: string, password: string, tenantCode?: string) => Promise<void>;
  registerWorkspace: (data: RegisterWorkspaceRequest) => Promise<RegisterWorkspaceResponse>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  tenantScopeId?: number;
  hasPermission: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if user is already logged in
    const token = localStorage.getItem('admin_token');
    if (token) {
      apiService.setAuthToken(token);
      checkAuth();
    } else {
      setLoading(false);
    }
  }, []);

  const checkAuth = async () => {
    console.log('🔍 Checking authentication...');
    try {
      const result = await apiService.me();
      console.log('✅ Auth check successful:', result.user);
      setUser(result.user);
      setPermissions(result.permissions);
    } catch (error) {
      console.log('❌ Auth check failed, clearing token');
      // Token is invalid, clear it
      apiService.clearAuth();
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  };

  const login = async (username: string, password: string, tenantCode?: string) => {
    console.log('🔐 AuthContext login for:', username);
    const result = await apiService.login({ username, password, tenantCode });
    console.log('✅ AuthContext login successful, setting user:', result.user);
    apiService.setAuthToken(result.token);
    setUser(result.user);
    setPermissions(result.permissions);
  };

  const registerWorkspace = async (data: RegisterWorkspaceRequest) => {
    const result = await apiService.registerWorkspace(data);
    apiService.setAuthToken(result.token);
    // Remember the new workspace code so the next sign-in pre-fills it.
    localStorage.setItem('admin_last_tenant_code', result.tenant.code);
    try {
      // The register response carries a reduced user object; load the full
      // admin profile and permissions the same way a session restore does.
      const session = await apiService.me();
      setUser(session.user);
      setPermissions(session.permissions);
    } catch (error) {
      apiService.clearAuth();
      throw new Error('Your workspace was created, but signing in failed. Please sign in with your email and password.');
    }
    return result;
  };

  const logout = async () => {
    try {
      await apiService.logout();
    } catch (error) {
      // Even if logout fails on server, clear local state
      console.error('Logout error:', error);
    } finally {
      apiService.clearAuth();
      setUser(null);
      setPermissions([]);
    }
  };

  const hasPermission = (permission: string) => {
    if (!user) return false;
    if (user.isSuperAdmin) return true;
    return permissions.some((granted) => permissionMatches(granted, permission));
  };

  const value: AuthContextType = {
    user,
    permissions,
    loading,
    login,
    registerWorkspace,
    logout,
    isAuthenticated: !!user,
    isSuperAdmin: !!user?.isSuperAdmin,
    tenantScopeId: user?.tenantId,
    hasPermission,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

const permissionMatches = (granted: string, requested: string) => {
  if (granted === '*' || granted === requested) return true;

  const grantedParts = granted.split(':');
  const requestedParts = requested.split(':');
  if (grantedParts.length !== 2 || requestedParts.length !== 2) return false;

  const grantedAction = grantedParts[1];
  const grantedResource = grantedParts[0];
  const requestedAction = requestedParts[1];
  const requestedResource = requestedParts[0];

  if (grantedResource === 'tenants' && requestedResource === 'tenant_public_configs') {
    return (grantedAction === 'read' && requestedAction === 'get') ||
      (grantedAction === 'update' && requestedAction === 'update');
  }

  if (grantedResource === 'messages' && requestedResource === 'call_logs') {
    return (grantedAction === 'read' && ['list', 'get'].includes(requestedAction)) ||
      (grantedAction === 'delete' && requestedAction === 'delete');
  }

  if (grantedResource !== requestedResource) return false;

  if (grantedAction === 'read') {
    return [
      'list',
      'get',
      'dashboard',
      'tenant_growth',
      'user_activity',
      'top_tenants',
      'system_health',
      'recent_activity',
      'list_chats',
      'get_chat',
      'get_contact_messages',
      'test_contact_messages',
      'popular',
      'stats',
      'get_permissions',
      'get_actions',
      'error_statistics',
    ].includes(requestedAction);
  }

  if (grantedAction === 'update') {
    return ['deactivate', 'deactivate_user', 'update_permissions', 'update_actions'].includes(requestedAction);
  }

  if (grantedAction === 'delete') {
    return requestedAction === 'cleanup';
  }

  return false;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
