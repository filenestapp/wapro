import type { WAContact } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { SESSION_CHANGED, apiClient, type APIError } from './apiClient';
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
import { accountOf } from './account';
import { claimDatabase, needsAnotherDatabase, readOwner, waitsForOwner } from './accountDatabase';
import { reloadDone } from './auth/reloadOnce';
import { getConnection, getCover, isUndecided, mayWorkLocally, setConnection, setCover } from './access';
import { bindResult } from './auth/seatRefusal';
import { withGuestBulkAllowance } from './guestBulkLimit';
import {
  ACCOUNT_REPLACED_EVENT, SIGN_IN_LOST_EVENT, getOpenNumber, readSession, readSignIn, remove, sameAccount, sessionKey, setOpenNumber, signInKey, write,
  type StoredSession,
} from './auth/sessionStore';

// Where one sign-in per device was saved before. Not read any more.
const FORMER_KEYS = ['wa-plus-auth-token', 'wapro-refresh-token', 'wapro-auth-session'];

/** Where the sign-in of this panel is saved: as a new one with an ID, or as the connected one of the number. */
interface SavedAs {
  number: string;
  signInId?: string;
  /** The storage refused it, so it is only in this page. */
  unsaved: boolean;
}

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

const toStored = ({ token, refreshToken, user, tenant, expiresAt, permissions }: IdentifyUserResponse): StoredSession =>
  ({ token, refreshToken, user, tenant, expiresAt, permissions });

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
  } as AuthServiceState,

  // Bumped whenever the signed-in account changes (sign-in, sign-out). A request that started
  // under an older value must not install its answer.
  _sessionGeneration: 0,
  _permissionRequest: 0,
  // The session whose person has agreed that its number uses one more seat. A repeated try does not ask again.
  _seatConfirmedFor: -1,
  // null while signed out, and for a session that is not saved at all (identify).
  _savedAs: null as SavedAs | null,
  // The last account that the server connected in this page, and its number.
  _workedFor: null as { number: string; session: IdentifyUserResponse } | null,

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
    return !isUndecided();
  },

  /** From the sign-in or the start until the server has connected the account to the number, and while the panel is covered. What runs by schedule waits. */
  isWaitingForNumber(): boolean {
    return isUndecided() || !mayWorkLocally();
  },

  /** Whether the saved sign-in is still the one of this page. Another tab may have signed out or in meanwhile. */
  isStillSaved(): boolean {
    const session = this._state.userAuth;
    if (!this._savedAs || !session) return false;
    const { number, signInId, unsaved } = this._savedAs;
    if (signInId) {
      const stored = readSignIn(number);
      return stored ? stored.id === signInId : unsaved;
    }
    const stored = readSession(number);
    return stored ? sameAccount(stored, session) : unsaved;
  },

  _savedToken(): string | null {
    const savedAs = this._savedAs;
    const stored = savedAs && (savedAs.signInId ? readSignIn(savedAs.number) : readSession(savedAs.number));
    return stored?.token ?? apiClient.getAuthToken();
  },

  /** Saves new permissions, names or a renewed token of the same account. */
  _saveSession(): void {
    const savedAs = this._savedAs;
    if (!savedAs || !this.isStillSaved()) return;
    const session = toStored(this._state.userAuth!);
    savedAs.unsaved = savedAs.signInId
      ? !write(signInKey(savedAs.number), { ...session, id: savedAs.signInId })
      : !write(sessionKey(savedAs.number), session);
  },

  /** The server has connected the sign-in of this page to the number. The answer may name another seat of the workspace. */
  _saveConnected(): void {
    const savedAs = this._savedAs;
    if (!savedAs) return;
    this._workedFor = { number: savedAs.number, session: this._state.userAuth! };
    const saved = write(sessionKey(savedAs.number), toStored(this._state.userAuth!));
    // If it could not be saved, the next start connects the new sign-in once more.
    if (savedAs.signInId && !saved) return;
    if (savedAs.signInId) remove(signInKey(savedAs.number));
    this._savedAs = { number: savedAs.number, unsaved: !saved };
  },

  _applyAuthenticatedSession(data: IdentifyUserResponse, startupManaged = false, numberConfirmed = true): IdentifyUserResponse {
    if (!data || typeof data.token !== 'string' || !data.token || !data.user || typeof data.user.id !== 'number') {
      throw new Error('Unexpected sign-in response');
    }
    if (data.subscription && data.subscription.tenantId !== data.tenant?.id) {
      throw new Error('Workspace mismatch in sign-in response');
    }
    this._sessionGeneration += 1;
    // An account that is refused stays covered until the server has answered for the new sign-in.
    if (numberConfirmed) setCover(null);
    else this._coverOther(data);
    setConnection(!data.token || data.guest ? 'none' : numberConfirmed ? 'connected' : 'connecting');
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

      if (numberConfirmed) {
        initializeWebSocketEvents();
        websocketService.connect(data.token, true)
          .catch((error) => debugLogger.error('AuthService: Failed to connect WebSocket:', error));
      }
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

  /** The panel is covered until the server has connected an account that needs another database. */
  _coverOther(session: Pick<StoredSession, 'user' | 'tenant'>): void {
    if (needsAnotherDatabase(session)) setCover(getCover() ?? 'CONNECTING');
    else if (getCover() === 'CONNECTING') setCover(null);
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
    setConnection(getConnection() === 'asked' ? 'asked' : 'waiting');
    onlineGrants.delete(session);
    this._emitPermissionsUpdated(offlinePermissions(session, externalId));
  },

  /** Loads what is saved for this WhatsApp number. A new sign-in that is not connected yet comes first, unless only the connected one is wanted. */
  restoreSession(number: string, startupManaged = false, connectedOnly = false): boolean {
    setOpenNumber(number);
    FORMER_KEYS.forEach(remove);
    const signIn = connectedOnly ? null : readSignIn(number);
    const stored = signIn ?? readSession(number);
    // The plan is saved once per device, so it may belong to the account of another number.
    const snapshot = getCachedSubscriptionSnapshot();
    if (snapshot && 'tenantId' in snapshot && snapshot.tenantId !== stored?.tenant?.id) cacheSubscriptionSnapshot(null);
    if (!stored) return false;

    const { id: _id, ...session } = stored as StoredSession & { id?: string };
    apiClient.setAuthToken(session.token);
    apiClient.setRefreshToken(session.refreshToken || null);
    apiClient.setTokenExpiresAt(session.expiresAt || 0);
    const permissions = offlinePermissions(session as IdentifyUserResponse, number);
    this._savedAs = { number, signInId: signIn?.id, unsaved: false };
    this._state.userAuth = { ...(session as IdentifyUserResponse), expiresAt: session.expiresAt || 0, permissions };
    this._state.lastIdentifyResult = this._state.userAuth;
    this._state.userId = session.user.id;
    this._state.isAuthenticated = true;
    this._coverOther(session);
    setConnection('connecting');
    this._emitPermissionsUpdated(permissions);
    this._emitSessionChanged(startupManaged);
    return true;
  },

  /** Whether another connected sign-in is saved for the number while this page uses a new or replaced one. */
  hasFormerSession(): boolean {
    return Boolean(this._savedAs && readSession(this._savedAs.number) && (this._savedAs.signInId || !this.isStillSaved()));
  },

  /**
   * Whether another tab has saved another account than the one that this page has worked for. Then the panel stops and is
   * loaded again. The sign-in of this page that is not connected yet is over.
   */
  stopIfChangedElsewhere(): boolean {
    if (!this._savedAs || !this._workedFor) return false;
    const { number, signInId } = this._savedAs;
    const stored = readSession(number);
    if (!stored || this._workedFor.number !== number || sameAccount(stored, this._workedFor.session)) return false;
    if (signInId && readSignIn(number)?.id === signInId) remove(signInKey(number));
    this.stopPermissionsUpdate();
    if (getCover() !== 'CHANGED_ELSEWHERE') setCover('SWITCHING');
    window.dispatchEvent(new Event(ACCOUNT_REPLACED_EVENT));
    return true;
  },

  /** Drops the sign-in of this page and loads the connected one of the number. False without another one. */
  returnToFormerSession(): boolean {
    if (!this.hasFormerSession()) return false;
    const { number, signInId } = this._savedAs!;
    if (signInId && readSignIn(number)?.id === signInId) remove(signInKey(number));
    this._sessionGeneration += 1;
    setCover(null);
    this.stopPermissionsUpdate();
    websocketService.disconnect();
    return this.restoreSession(number, true, true);
  },

  /** How the person knows the signed-in account. */
  getAccountName(): string {
    const user = this._state.userAuth?.user;
    return user?.email || user?.displayName || this._savedAs?.number.split('@')[0] || '';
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
      this._saveSession();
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
  async _applyIfCurrent(data: IdentifyUserResponse | undefined, options?: SignInOptions): Promise<IdentifyUserResponse> {
    // Decides whether the panel is covered.
    await readOwner();
    if (options?.isCurrent && !options.isCurrent()) {
      throw new StaleSignInError();
    }
    if (options?.expectEmail) {
      const got = String((data?.user as { email?: string } | undefined)?.email || '').trim().toLowerCase();
      if (got !== options.expectEmail.trim().toLowerCase()) {
        throw new GoogleAccountMismatchError();
      }
    }
    const session = this._applyAuthenticatedSession(data as IdentifyUserResponse, false, false);
    // Saved at once, so that a reload before it is connected does not lose it.
    const number = getOpenNumber();
    if (number) {
      const id = crypto.randomUUID();
      this._savedAs = { number, signInId: id, unsaved: !write(signInKey(number), { ...toStored(session), id }) };
    }
    return session;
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

  /** Afterwards the panel may be covered as `SWITCHING`: the account is connected, and the caller calls `switchAccount`. */
  async bindWhatsApp(currentUser: WAContact, locale?: string, options?: SignInOptions & { startupManaged?: boolean; confirmNewSeat?: boolean }): Promise<IdentifyUserResponse> {
    const generation = this._sessionGeneration;
    // It is saved for one number, and another tab may have ended it.
    if (this._savedAs && (this._savedAs.number !== currentUser.id || !this.isStillSaved())) throw new StaleSignInError();
    if (options?.confirmNewSeat) this._seatConfirmedFor = generation;
    const signedInAs = this._state.userAuth ? accountOf(this._state.userAuth) : undefined;
    let token: string | null = null;
    const response = await apiClient.request<IdentifyUserResponse, BindWhatsAppPayload>('/auth/bind-whatsapp', {
      method: 'POST',
      skipWebSocket: true,
      timeout: 15_000,
      // The dialog and the panel say what the answer means, see _onBindFailed.
      suppressErrorToast: true,
      // Renewing the token may take a while, and another tab may have ended the sign-in meanwhile.
      maySend: () => {
        token = apiClient.getAuthToken();
        return generation === this._sessionGeneration && (!this._savedAs || this.isStillSaved());
      },
      body: {
        externalId: currentUser.id,
        displayName: currentUser.displayName || currentUser.name,
        phone: currentUser.phone,
        locale,
        profileImage: currentUser.profilePicThumb,
        ...(this._seatConfirmedFor === generation ? { confirmNewSeat: true as const } : {}),
      },
    }).catch((error) => {
      if ((error as APIError)?.code === SESSION_CHANGED) throw new StaleSignInError();
      if (generation === this._sessionGeneration && options?.isCurrent?.() !== false) {
        // Another tab ended or replaced it: whatever the server says about it does not count any more.
        if (this._savedAs && !this.isStillSaved()) throw new StaleSignInError();
        // The same account has a newer token meanwhile, so the refused one says nothing. It is tried again.
        if (bindResult(error) === 'ended' && this._savedToken() !== token) error = new Error('The token was renewed meanwhile');
        this._onBindFailed(error);
      }
      throw error;
    });
    // Signed out or into another account meanwhile: this answer belongs to the old session.
    if (generation !== this._sessionGeneration || (this._savedAs && !this.isStillSaved())) throw new StaleSignInError();
    const answeredNumber = response.data?.user?.externalId;
    const answeredTenant = response.data?.tenant?.id;
    // The seat may be another user of the same workspace.
    if (!response.data?.user?.id || (answeredNumber && answeredNumber !== currentUser.id) ||
        (answeredTenant && answeredTenant !== this._state.userAuth?.tenant?.id)) {
      const error = new Error('WhatsApp binding response was not for this number');
      this._onBindFailed(error);
      throw error;
    }
    const isWanted = () => generation === this._sessionGeneration && (!this._savedAs || this.isStillSaved()) && options?.isCurrent?.() !== false;
    if (!isWanted()) throw new StaleSignInError();
    const isOpen = await claimDatabase(currentUser.id, accountOf(response.data), signedInAs).catch((error) => {
      if (isWanted()) this._onBindFailed(error);
      throw error;
    });
    if (!isWanted()) throw new StaleSignInError();
    if (!isOpen) setCover('SWITCHING');
    const session = this._applyAuthenticatedSession(response.data, options?.startupManaged, isOpen);
    this._saveConnected();
    // The next start would not find it, so loading the panel again does not help.
    if (!isOpen && this._savedAs && (this._savedAs.unsaved || this._savedAs.signInId)) setCover('NOT_SAVED');
    if (isOpen) reloadDone();
    return session;
  },

  /** One rule for the start, the dialog, a later try and an ended token. */
  _onBindFailed(error: unknown): void {
    const result = bindResult(error);
    if (result === 'ended') return;
    // The panel is covered meanwhile.
    const open = this._state.userAuth && needsAnotherDatabase(this._state.userAuth) ? 'CONNECTING' : null;
    if (result === 'asked') {
      setCover(open);
      setConnection('asked');
      return;
    }
    const known = getCover() === result;
    setCover(result === 'temporary' ? open : result);
    setConnection('waiting');
    // Opens the upgrade dialog, but not again with each try. The page has a button for it.
    if (result === 'SEAT_LIMIT_REACHED' && !known) (error as APIError).dispatchErrorEvent({ includeApiError: false });
  },

  /**
   * Signs this number out, in every tab.
   * `refused`: the server refused the sign-in of this page. What another tab saved meanwhile stays.
   * `savedElsewhere`: another tab has signed out, so nothing is left to remove.
   */
  logout(options?: { startupManaged?: boolean; refused?: boolean; savedElsewhere?: boolean }): void {
    const number = this._savedAs?.number ?? getOpenNumber();
    if (number && !options?.savedElsewhere) {
      const signIn = readSignIn(number);
      if (!options?.refused || signIn?.id === this._savedAs?.signInId) remove(signInKey(number));
      if (!options?.refused || readSession(number)?.token === apiClient.getAuthToken()) remove(sessionKey(number));
    }
    this._savedAs = null;
    this._sessionGeneration += 1;
    setCover(null);
    setConnection('none');
    this.stopPermissionsUpdate();
    apiClient.setAuthToken(null);
    apiClient.setRefreshToken(null);
    websocketService.disconnect();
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
      // The answer is not saved, and must not be written over a saved sign-in either.
      this._savedAs = null;
      if (data?.token && await claimDatabase(currentUser.id, accountOf(data))) {
        if (!current()) throw new StaleSignInError();
        return this._applyAuthenticatedSession(data, Boolean(startupCurrent));
      }

      // Guest Free mode returned by backend (requiresAuth=true, token="")
      const permissions = withGuestBulkAllowance(normalizeExtensionPermissions(data?.token ? undefined : data?.permissions));
      const guestResult: IdentifyUserResponse = {
        guest: true,
        requiresAuth: data?.requiresAuth ?? true,
        plan: data?.plan || 'free',
        user: (!data?.token && data?.user) || {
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
      this._savedAs = null;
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
      this._saveSession();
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
      window.addEventListener('online', this._state.boundHandleNetworkOnline);
      window.addEventListener('offline', this._state.boundHandleNetworkOffline);
      this._state.networkMonitoringStarted = true;
    }
  },

  _onTokenRefreshed(token: string, expiresAt?: number): void {
    const session = this._state.userAuth;
    if (!session || !this._state.isAuthenticated) return;
    session.token = token;
    if (expiresAt) session.expiresAt = expiresAt;
    websocketService.renewToken(token);
    this._saveSession();
  },

  /** The open database may belong to another account than the one that signs in here or works with the number in another tab. */
  _followOwner(): void {
    const number = getOpenNumber();
    if (this._savedAs && this._state.userAuth) {
      if (getConnection() !== 'connected') this._coverOther(this._state.userAuth);
      return;
    }
    const stored = number && readSession(number);
    if (!stored || !needsAnotherDatabase(stored)) return;
    setCover('SWITCHING');
    window.dispatchEvent(new Event(ACCOUNT_REPLACED_EVENT));
  },

  /** Another tab changed something in the storage. A new sign-in there counts only once it is connected. */
  _onStorageChanged(key: string | null): void {
    const session = this._state.userAuth;
    const openNumber = getOpenNumber();
    const isSession = Boolean(openNumber) && (key === null || key === sessionKey(openNumber!));
    // The other tab may have connected the first account of the database.
    if (isSession && waitsForOwner()) void readOwner().then(owner => { if (owner) this._followOwner(); });
    if (!this._savedAs || !session) {
      if (isSession) this._followOwner();
      return;
    }
    if (this._savedAs.signInId) {
      if (!this.isStillSaved()) window.dispatchEvent(new Event(SIGN_IN_LOST_EVENT));
      return;
    }
    const { number } = this._savedAs;
    if (key !== null && key !== sessionKey(number)) return;
    const stored = readSession(number);
    if (!stored) {
      this.logout({ savedElsewhere: true });
    } else if (!sameAccount(stored, session)) {
      if (!this.stopIfChangedElsewhere()) window.dispatchEvent(new Event(SIGN_IN_LOST_EVENT));
    } else if (stored.token !== session.token) {
      session.token = stored.token;
      session.expiresAt = stored.expiresAt;
      apiClient.setAuthToken(stored.token);
      apiClient.setTokenExpiresAt(stored.expiresAt);
      websocketService.renewToken(stored.token);
    }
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
      this._state.networkMonitoringStarted = false;
    }
  },

  generateUniqueId(prefix: string = ''): string {
    return `${this._state.userId}_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, -1)}`;
  },
};

// The AI gate asks whether a user is signed in (a guest may also hold a token).
apiClient.setSignedInCheck(() => authService.isAuthenticated());
apiClient.setTokenRenewedHandler((token, expiresAt) => authService._onTokenRefreshed(token, expiresAt));
apiClient.setAccountCheck(() => {
  const { userId, userAuth, isAuthenticated } = authService.getState();
  return isAuthenticated ? `${userAuth?.tenant?.id ?? 0}:${userId}` : '';
});

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => authService._onStorageChanged(event.key));
}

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
      authService._saveSession();
      return;
    }
    // Without a fresh server read, a plan can only narrow the existing access.
    const current = normalizeExtensionPermissions(state.lastPermissions);
    const plan = normalizeExtensionPermissions(snapshot.emailVerificationRequired ? null : snapshot);
    authService._emitPermissionsUpdated(intersectPermissions(current, plan));
  });
}
