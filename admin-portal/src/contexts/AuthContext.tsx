import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import apiService, {
  ApiError,
  type GoogleSignInRequest,
  type RegisterWorkspaceRequest,
  type SubscriptionSnapshot,
} from '../services/api';
import { useTeamPortal } from '../hooks/useTeamPortal';
import { planAllows } from '../config/planAccess';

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
  // Why the stored session could not be checked; null when it was.
  restoreError: unknown;
  // Sign-in calls resolve true when they set the session, false when the attempt was cancelled
  // (cancelPendingSignIn or a newer sign-in); errors of a cancelled attempt are dropped.
  login: (username: string, password: string, tenantCode?: string) => Promise<boolean>;
  registerWorkspace: (data: RegisterWorkspaceRequest) => Promise<boolean>;
  // The login page: an existing admin only.
  loginWithGoogle: (idToken: string) => Promise<boolean>;
  // The register page: creates a workspace for a new Google account.
  registerWithGoogle: (data: GoogleSignInRequest) => Promise<boolean>;
  cancelPendingSignIn: () => void;
  // A marker that changes whenever a sign-in starts or is cancelled.
  currentAttempt: () => number;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  tenantScopeId?: number;
  // The role of the user and the plan of the workspace both have to allow it.
  hasPermission: (permission: string) => boolean;
  // Only the role, for the few parts of a gated page that every plan can use.
  roleAllows: (permission: string) => boolean;
  // null until the plan of the workspace is known.
  teamPortal: boolean | null;
  planReadFailed: boolean;
  updatePlan: (subscription: SubscriptionSnapshot) => void;
}

// Client-side error code: the Google account on the register page got no Admin Portal session.
const NO_PORTAL_SESSION = 'NO_PORTAL_SESSION';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoreError, setRestoreError] = useState<unknown>(null);
  // Every sign-in attempt takes a number; only the latest attempt may set the session.
  const attemptRef = useRef(0);
  const beginAttempt = () => {
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    return () => attempt === attemptRef.current;
  };
  const cancelPendingSignIn = () => {
    attemptRef.current += 1;
  };
  const currentAttempt = () => attemptRef.current;

  // Loads the profile for a token a sign-in just received and keeps the token only if that
  // succeeds and the attempt is still the latest; a stale attempt changes nothing. A 401 here is
  // handled by the caller, not by the global session-expired redirect.
  const establishSession = async (token: string, isCurrent: () => boolean): Promise<boolean> => {
    if (!isCurrent()) return false;
    const session = await apiService.me({ skipAuthRedirect: true, token });
    if (!isCurrent()) return false;
    commitSession(token, session.user, session.permissions);
    return true;
  };

  const commitSession = (token: string, nextUser: User, nextPermissions: string[]) => {
    apiService.setAuthToken(token);
    setUser(nextUser);
    setPermissions(nextPermissions);
    // Pre-fill the workspace the user actually signed in to next time; a tenantless profile
    // (super admin) forgets it, so a stale code cannot block a later email sign-in.
    if (nextUser?.tenantCode) {
      localStorage.setItem('admin_last_tenant_code', nextUser.tenantCode);
    } else {
      localStorage.removeItem('admin_last_tenant_code');
    }
  };

  // Runs a sign-in attempt; a stale attempt's result and errors are dropped (resolves false).
  const runAttempt = async (work: (isCurrent: () => boolean) => Promise<boolean>): Promise<boolean> => {
    const isCurrent = beginAttempt();
    try {
      return (await work(isCurrent)) && isCurrent();
    } catch (error) {
      if (!isCurrent()) return false;
      throw error;
    }
  };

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
    try {
      const result = await apiService.restoreSession();
      if (result) {
        setUser(result.user);
        setPermissions(result.permissions);
      }
    } catch (error) {
      setRestoreError(error);
    } finally {
      setLoading(false);
    }
  };

  const login = (username: string, password: string, tenantCode?: string) =>
    runAttempt(async (isCurrent) => {
      const result = await apiService.login({ username, password, tenantCode });
      if (!isCurrent()) return false;
      commitSession(result.token, result.user, result.permissions);
      return true;
    });

  const registerWorkspace = (data: RegisterWorkspaceRequest) =>
    runAttempt(async (isCurrent) => {
      const result = await apiService.registerWorkspace(data);
      // The new workspace code is remembered when the session commits (commitSession).
      try {
        // The register response carries a reduced user object; load the full
        // admin profile and permissions the same way a session restore does.
        return await establishSession(result.token, isCurrent);
      } catch {
        // The workspace exists; the user signs in with the new credentials.
        throw new ApiError('Your workspace was created. Sign in to continue.', 'SIGN_IN_REQUIRED');
      }
    });

  const loginWithGoogle = (idToken: string) =>
    runAttempt(async (isCurrent) => {
      const result = await apiService.loginWithGoogle(idToken);
      if (!isCurrent()) return false;
      commitSession(result.token, result.user, result.permissions);
      return true;
    });

  // Google sign-up (contract §4.1 item 8). The Admin Portal session is the response's
  // `adminToken`; an account without workspace admin access gets no session here.
  const registerWithGoogle = (data: GoogleSignInRequest) =>
    runAttempt(async (isCurrent) => {
      const result = await apiService.googleSignIn(data);
      if (!isCurrent()) return false;
      if (!result.adminToken) {
        throw new ApiError('This Google account has no Admin Portal access.', NO_PORTAL_SESSION);
      }
      return establishSession(result.adminToken, isCurrent);
    });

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
      setRestoreError(null);
    }
  };

  const { teamPortal, planReadFailed, updatePlan } = useTeamPortal(user?.id, Boolean(user?.isSuperAdmin));

  const roleAllows = (permission: string) => {
    if (!user) return false;
    return user.isSuperAdmin || permissions.some((granted) => permissionMatches(granted, permission));
  };

  const hasPermission = (permission: string) =>
    roleAllows(permission) && (Boolean(user?.isSuperAdmin) || planAllows(permission, teamPortal === true));

  const value: AuthContextType = {
    user,
    permissions,
    loading,
    restoreError,
    login,
    registerWorkspace,
    loginWithGoogle,
    registerWithGoogle,
    cancelPendingSignIn,
    currentAttempt,
    logout,
    isAuthenticated: !!user,
    isSuperAdmin: !!user?.isSuperAdmin,
    tenantScopeId: user?.tenantId,
    hasPermission,
    roleAllows,
    teamPortal,
    planReadFailed,
    updatePlan,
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
