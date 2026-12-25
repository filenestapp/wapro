import type { ApiResponse, HttpMethod, PaginatedResponse, RequestOptions, ServerErrorResponse } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { API_BASE_URL } from '../config/apiConfig';
import { websocketService } from './websocketService';
import { openSignInPrompt } from './auth/signInPrompt';
import { mayUseCloud } from './access';

type RefreshOutcome = 'complete' | 'rejected' | 'unavailable';

type ApiTransport = 'http' | 'websocket' | 'sse';

export interface SSESessionIdentity {
  signedIn: boolean;
  userId: number | string;
  tenantId: number | string | null;
  externalId?: string;
}

interface AuthRecoveryResult {
  recovered: boolean;
  dialogOpened: boolean;
}

interface ApiRequestTrace {
  id: string;
  method: string;
  path: string;
  transport: ApiTransport;
  startedAt: number;
}

// Public sign-in, registration and recovery endpoints (contract §4.1). Their errors belong to the
// sign-in form: no session recovery or replay (a Google code is single-use), no global error toast,
// and their responses (which carry tokens) are not re-posted to the window.
const PUBLIC_AUTH_PATHS = [
  '/auth/register',
  '/auth/login',
  '/auth/google',
  '/auth/google/exchange',
  '/auth/email/send-code',
  '/auth/password/reset',
];

export function isAiPath(path: string): boolean {
  return sanitizeApiPath(path).split('?')[0].includes('/user/ai/');
}

/**
 * What a signed-in person can use before the account is connected to the WhatsApp number: the sign-in itself, the
 * account and the payment. Every other request waits for the connection.
 */
export const PATHS_WITHOUT_NUMBER: readonly string[] = [
  ...PUBLIC_AUTH_PATHS,
  '/auth/bind-whatsapp',
  '/auth/identify',
  '/auth/refresh-token',
  '/auth/permissions',
  '/auth/profile',
  '/auth/email/verification',
  '/auth/email/verification/send-code',
  '/auth/email/verification/confirm',
  '/auth/email/attach/send-code',
  '/auth/email/attach/confirm',
  '/billing/plans',
  '/billing/subscription',
  '/billing/checkout-session',
  '/billing/portal-session',
];

/** The sign-in changed while a request was on its way. Its answer is dropped, and it is not sent again. */
export const SESSION_CHANGED = 'SESSION_CHANGED';
const sessionChanged = () => new APIError('The sign-in changed', 0, SESSION_CHANGED, null, false);

export function isPublicAuthPath(path: string): boolean {
  const clean = sanitizeApiPath(path).split('?')[0].replace(/\/+$/, '');
  return PUBLIC_AUTH_PATHS.some((suffix) => clean.endsWith(suffix));
}

export function sanitizeApiPath(path: string): string {
  const pathWithoutQuery = path.split(/[?#]/, 1)[0];

  try {
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(pathWithoutQuery)) {
      const url = new URL(pathWithoutQuery);
      return `${url.origin}${url.pathname}`;
    }
  } catch {
    // Fall back to the safely truncated input below.
  }

  return pathWithoutQuery.slice(0, 512);
}

export const EMAIL_VERIFICATION_REQUIRED = 'EMAIL_VERIFICATION_REQUIRED';
export const EMAIL_VERIFICATION_REQUIRED_EVENT = 'billing:email-verification-required';

function sameIdentity(a: SSESessionIdentity, b: SSESessionIdentity): boolean {
  return (
    a.signedIn === b.signedIn &&
    a.userId === b.userId &&
    (a.tenantId ?? null) === (b.tenantId ?? null) &&
    (a.externalId ?? '') === (b.externalId ?? '')
  );
}

/**
 * Contract §4.1.2: a gated request was refused until the workspace verifies (or binds) its account
 * email. Raised for every transport (HTTP, WebSocket, streaming) and whether or not the caller
 * suppresses toasts; listeners drop cached paid entitlements and open the verification dialog.
 */
export function notifyIfEmailVerificationRequired(code: unknown): void {
  if (code !== EMAIL_VERIFICATION_REQUIRED || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
}

const PAYWALL_ERROR_CODES = new Set([
  'UPGRADE_REQUIRED',
  'SEAT_LIMIT_REACHED',
  'AI_QUOTA_EXCEEDED',
  'STORAGE_LIMIT_REACHED',
]);

export function isPaywallErrorCode(code: unknown): code is 'UPGRADE_REQUIRED' | 'SEAT_LIMIT_REACHED' | 'AI_QUOTA_EXCEEDED' | 'STORAGE_LIMIT_REACHED' {
  return typeof code === 'string' && PAYWALL_ERROR_CODES.has(code);
}

function getSafeErrorDetails(error: unknown): {
  name: string;
  message: string;
  status?: number;
  code?: number | string;
} {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const message = rawMessage
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .slice(0, 300);

  return {
    name: error instanceof Error ? error.name : 'Error',
    message,
    status: error instanceof APIError ? error.status : undefined,
    code: error instanceof APIError ? error.code : undefined,
  };
}

export class APIError extends Error {
  status: number;
  code: number | string;
  data?: any;
  /** The answer named no code, such as the one of a proxy. `code` is only its HTTP status. */
  withoutCode = false;

  constructor(message: string, status: number, code: number | string, data?: any, dispatchError = true) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.code = code;
    this.data = data;

    // Dispatch error event for UI to handle
    if (dispatchError) {
      this.dispatchErrorEvent();
    }
  }

  dispatchErrorEvent(options?: { includeApiError?: boolean }) {
    if (typeof window === 'undefined') {
      return;
    }

    const isPaywall =
      (this.status === 402 || this.status === 429) && isPaywallErrorCode(this.code);

    if (isPaywall) {
      window.dispatchEvent(new CustomEvent('billing:paywall-required', {
        detail: {
          status: this.status,
          code: this.code,
          message: this.message,
          feature: this.data?.feature,
          remaining: this.data?.remaining,
          limit: this.data?.limit,
          data: this.data,
        },
      }));
    }

    if (options?.includeApiError !== false) {
      window.dispatchEvent(new CustomEvent('api:error', {
        detail: {
          message: this.message,
          status: this.status,
          code: this.code,
          data: this.data,
          isPaywall,
        },
      }));
    }
  }

  toApiResponse<T>(): ApiResponse<T> {
    return {
      // 0 would mean that it worked.
      code: (typeof this.code === 'number' ? this.code : this.status) || -1,
      data: this.data,
      message: this.message,
    };
  }
}

/** The HTTP status of the codes that are names. An answer over WebSocket does not carry it. */
const CODE_STATUS: Record<string, number> = {
  UPGRADE_REQUIRED: 402,
  SEAT_LIMIT_REACHED: 402,
  SEAT_CONFIRMATION_REQUIRED: 409,
  [EMAIL_VERIFICATION_REQUIRED]: 403,
  AI_QUOTA_EXCEEDED: 429,
  STORAGE_LIMIT_REACHED: 402,
  FILE_TOO_LARGE: 413,
};

/** The error for an answer whose code is not 0, the same for every transport. */
function errorFromAnswer(answer: Partial<ServerErrorResponse>, httpStatus?: number): APIError {
  const { code, message, data } = answer;
  const isStatus = typeof code === 'number' && code >= 100 && code < 600;
  const status = httpStatus ?? (isStatus ? code : CODE_STATUS[String(code)] ?? 500);
  const extra = Object.fromEntries((['feature', 'remaining', 'limit', 'usedBytes', 'limitBytes', 'retryAfterSeconds', 'seatsUsed', 'seatLimit'] as const)
    .filter(key => answer[key] !== undefined).map(key => [key, answer[key]]));
  const error = new APIError(message || 'Request failed', status, code || status,
    { ...(typeof data === 'object' && data !== null ? data : { rawData: data }), ...extra }, false);
  error.withoutCode = !code;
  return error;
}

/** The account is not connected to the WhatsApp number, so the request was not sent. */
export const NUMBER_NOT_CONFIRMED = 'NUMBER_NOT_CONFIRMED';

/** The code of a write that may or may not have reached the server. */
export const UNKNOWN_OUTCOME = -3;

/**
 * Whether a second identical request changes nothing more: reads, writes that set or delete one
 * record, sync pushes, which the server compares with what it has, and WhatsApp events. Other POST requests can
 * create, send or charge again.
 */
function isRepeatable(method: string, path: string): boolean {
  return method !== 'POST' || /^\/(user\/)?sync\/|^\/events\/|^\/auth\/refresh-token$/.test(sanitizeApiPath(path));
}

/** The texts of AIErrorMessage in server/internal/services/ai_error.go. */
const AI_ERROR_TEXTS = [
  'AI request timed out',
  'AI service rate limit reached',
  'AI service authentication failed',
  'AI service server error',
  'AI service network error',
];
/** The server sends a heartbeat every 10 seconds, so this much silence means a dead connection. */
const STREAM_IDLE_TIMEOUT_MS = 60 * 1000;

/** The connection ended or went silent before the server said that the answer is complete. */
const streamInterrupted = () =>
  Object.assign(new Error('The stream ended before it was complete'), { code: 'STREAM_INTERRUPTED' });

const LEGACY_AI_ERROR_CHUNK = /^event:error\ndata:\{"message":".*","type":"[A-Z_]+"\}\n\n$/s;

class APIClient {
  private baseUrl: string;
  private authToken: string | null = null;
  private refreshToken: string | null = null;
  private tokenExpiresAt: number | null = null;
  private tokenRefreshPromise: Promise<RefreshOutcome> | null = null;
  private unauthorizedHandler: (() => Promise<boolean>) | null = null;
  private unauthorizedRecoveryPromise: Promise<AuthRecoveryResult> | null = null;
  private authRecoveryInProgress = false;
  private requestSequence = 0;

  constructor(baseUrl: string = API_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  setAuthToken(token: string | null) {
    this.authToken = token || null;
  }

  // Set by authService: whether a user is signed in (a token alone may be a guest's).
  private signedInCheck: () => boolean = () => Boolean(this.getAuthToken());
  // The workspace and user that is signed in, or '' without one. The same after a renewed token or a repeated bind.
  private accountCheck: () => string = () => '';
  private tokenRenewedHandler: (token: string, expiresAt?: number) => void = () => {};
  // Many pages show the text of an error as it is.
  private numberText: () => string = () => 'The WhatsApp number is not connected yet';
  setNumberText(text: () => string): void {
    this.numberText = text;
  }
  setSignedInCheck(check: () => boolean): void {
    this.signedInCheck = check;
  }
  setAccountCheck(check: () => string): void {
    this.accountCheck = check;
  }
  setTokenRenewedHandler(handler: (token: string, expiresAt?: number) => void): void {
    this.tokenRenewedHandler = handler;
  }
  private isSignedIn(): boolean {
    return this.signedInCheck();
  }

  getAuthToken(): string | null {
    return this.authToken;
  }

  setUnauthorizedHandler(handler: (() => Promise<boolean>) | null) {
    this.unauthorizedHandler = handler;
  }

  setRefreshToken(token: string | null) {
    this.refreshToken = token || null;
  }

  getRefreshToken(): string | null {
    return this.refreshToken;
  }

  setTokenExpiresAt(timestamp: number) {
    this.tokenExpiresAt = timestamp;
  }

  getTokenExpiresAt(): number | null {
    return this.tokenExpiresAt;
  }

  private startTrace(
    method: string,
    path: string,
    transport: ApiTransport
  ): ApiRequestTrace {
    const trace = {
      id: `api-${++this.requestSequence}`,
      method: method.toUpperCase(),
      path: sanitizeApiPath(path),
      transport,
      startedAt: Date.now(),
    };

    debugLogger.log(
      `[API] ${trace.id} -> ${trace.method} ${trace.path}`,
      { transport: trace.transport }
    );
    return trace;
  }

  private logTraceSuccess(
    trace: ApiRequestTrace,
    result: { status?: number; code?: number } = {}
  ): void {
    debugLogger.log(
      `[API] ${trace.id} <- ${trace.method} ${trace.path}`,
      {
        transport: trace.transport,
        status: result.status,
        code: result.code,
        durationMs: Math.max(0, Date.now() - trace.startedAt),
      }
    );
  }

  private logTraceFailure(trace: ApiRequestTrace, error: unknown): void {
    debugLogger.warn(
      `[API] ${trace.id} !! ${trace.method} ${trace.path}`,
      {
        transport: trace.transport,
        durationMs: Math.max(0, Date.now() - trace.startedAt),
        error: getSafeErrorDetails(error),
      }
    );
  }

  /**
   * Check if token is expired or about to expire (within 5 minutes)
   */
  isTokenExpired(): boolean {
    if (!this.tokenExpiresAt) return false;
    const currentTime = Math.floor(Date.now() / 1000);
    const expiryBuffer = 300; // 5 minutes in seconds
    return currentTime > (this.tokenExpiresAt - expiryBuffer);
  }

  /**
   * Refresh token if needed. A failed refresh shows no error message: the request that needed the
   * token reports its own error.
   */
  async refreshTokenIfNeeded(): Promise<RefreshOutcome> {
    // If already refreshing, wait for that to complete
    if (this.tokenRefreshPromise) {
      return this.tokenRefreshPromise;
    }

    // Create refresh promise
    this.tokenRefreshPromise = this._performTokenRefresh();

    try {
      return await this.tokenRefreshPromise;
    } finally {
      this.tokenRefreshPromise = null;
    }
  }

  private async _performTokenRefresh(): Promise<RefreshOutcome> {
    const token = this.authToken;
    if (!token) return 'unavailable';

    try {
      const response = await this.request<{ token: string; refreshRequired: boolean; expiresAt: number }>(
        '/auth/refresh-token',
        {
          method: 'POST',
          skipTokenRefresh: true, // Prevent infinite loop
          timeout: 15_000,
          suppressErrorToast: true,
        }
      );

      if (this.authToken !== token) return 'unavailable';
      if (response?.data?.refreshRequired && response.data.token) {
        debugLogger.log('APIClient: Token refreshed successfully');
        this.setAuthToken(response.data.token);

        // Update expiry time if provided
        if (response.data.expiresAt) {
          this.setTokenExpiresAt(response.data.expiresAt);
        }

        this.tokenRenewedHandler(response.data.token, response.data.expiresAt);
      }
      return 'complete';
    } catch (error) {
      debugLogger.warn('APIClient: Failed to refresh token:', getSafeErrorDetails(error));
      return error instanceof APIError && (error.status === 401 || error.status === 403)
        ? 'rejected' : 'unavailable';
    }
  }

  async request<TResponse, TBody = unknown>(path: string, options: RequestOptions<TBody> = {}): Promise<ApiResponse<TResponse>> {
    this.requireAccountForAi(path);
    // The page scripts pass on the method as they got it.
    if (options.method) options = { ...options, method: options.method.toUpperCase() as HttpMethod };
    this.requireNumber(path);
    const account = this.accountCheck();
    // The answers of the sign-in form are checked by the form: they come before there is an account.
    const sameAccount = () => isPublicAuthPath(path) || this.accountCheck() === account;
    const ownRequest: RequestOptions<TBody> = { ...options, maySend: () => sameAccount() && options.maySend?.() !== false };

    let errorToThrow: unknown;

    try {
      return await this.requestOnce<TResponse, TBody>(path, ownRequest, sameAccount);
    } catch (error) {
      errorToThrow = error;
      // Nothing waits for a cancelled request, so it does not start a sign-in.
      if (!options.signal?.aborted && this.canReauthenticate(path) && this.isUnauthorizedError(error)) {
        if (await this.reauthenticate()) {
          try {
            return await this.requestOnce<TResponse, TBody>(path, ownRequest, sameAccount);
          } catch (retryError) {
            errorToThrow = retryError;
          }
        }
      }
    }

    if (errorToThrow instanceof APIError) {
      notifyIfEmailVerificationRequired(errorToThrow.code);
      if (!isPublicAuthPath(path) && errorToThrow.code !== SESSION_CHANGED && errorToThrow.code !== NUMBER_NOT_CONFIRMED) {
        if (options.suppressErrorToast) {
          if (options.keepPaywallEvent) {
            errorToThrow.dispatchErrorEvent({ includeApiError: false });
          }
        } else if (!this.authRecoveryInProgress) {
          errorToThrow.dispatchErrorEvent();
        }
      }
    }
    throw errorToThrow;
  }

  /** Neither an answer nor an error reaches the caller, the window or a dialog after the account has changed. */
  private async requestOnce<TResponse, TBody = unknown>(path: string, options: RequestOptions<TBody>, sameAccount: () => boolean): Promise<ApiResponse<TResponse>> {
    try {
      return await this.sendOnce<TResponse, TBody>(path, options, sameAccount);
    } catch (error) {
      throw sameAccount() ? error : sessionChanged();
    }
  }

  private async sendOnce<TResponse, TBody>(path: string, options: RequestOptions<TBody>, sameAccount: () => boolean): Promise<ApiResponse<TResponse>> {
    // Check if token is expired or about to expire before making request
    // Skip refresh if explicitly requested (to prevent infinite loop)
    if (!options.skipTokenRefresh && this.isTokenExpired() && this.refreshToken) {
      const refreshToken = this.refreshToken;
      const outcome = await this.refreshTokenIfNeeded();
      if (path === '/auth/bind-whatsapp') {
        if (this.refreshToken !== refreshToken) throw new Error('Session changed before binding');
        // A bind with stale credentials could turn a temporary refresh outage into a logout.
        if (outcome === 'unavailable' && this.isTokenExpired()) {
          throw new APIError('Session refresh unavailable', 0, 'REFRESH_UNAVAILABLE', null, false);
        }
      }
    }

    // Not after the caller gave up while the token was refreshed.
    if (options.signal?.aborted) throw new Error('The request was cancelled');

    // Try WebSocket first if connected (unless skipped)
    if (!options.skipWebSocket && '/upload' !== path && websocketService.isConnected()) {
      try {
        return await this._requestViaWebSocket<TResponse, TBody>(path, options, sameAccount);
      } catch (wsError) {
        // The server answered.
        if (wsError instanceof APIError) throw wsError;
        // The caller gave up, so do not send it again with HTTP.
        if (options.signal?.aborted) throw wsError;
        const isReconnecting = (wsError as any).code === 'WEBSOCKET_RECONNECTING';
        const errorMessage = wsError instanceof Error ? wsError.message : String(wsError);

        // Check for QUIC/protocol errors even in WebSocket errors
        if (errorMessage.includes('ERR_QUIC_PROTOCOL_ERROR') ||
            errorMessage.includes('ERR_QUIC') ||
            errorMessage.includes('QUIC_PROTOCOL_ERROR')) {
          debugLogger.warn('[API] WebSocket transport unavailable; retrying with HTTP', {
            reason: 'QUIC_PROTOCOL_ERROR',
          });
          // Fall through to HTTP request
        } else if (!isReconnecting) {
          debugLogger.warn('[API] WebSocket transport unavailable; retrying with HTTP', {
            reason: getSafeErrorDetails(wsError),
          });

        } else {
          debugLogger.warn('[API] WebSocket reconnecting; retrying request with HTTP');
        }
        const method = options.method ?? 'GET';
        if (!(wsError as any).notSent && !isRepeatable(method, path)) {
          throw new APIError('The connection was interrupted. The request may have been completed.', 0,
            UNKNOWN_OUTCOME, { type: 'UNKNOWN_OUTCOME' }, false);
        }
        if (method === 'DELETE' && !(wsError as any).notSent) {
          try {
            return await this._requestViaHTTP<TResponse, TBody>(path, options, sameAccount);
          } catch (error) {
            // The first request deleted it.
            if (error instanceof APIError && error.status === 404) return { code: 0, data: undefined };
            throw error;
          }
        }
        // Fall through to HTTP request
      }
    }
    // Fallback to HTTP request
    return this._requestViaHTTP<TResponse, TBody>(path, options, sameAccount);
  }

  /** The callers wait as well. This holds back what does not ask first. */
  private requireNumber(path: string): void {
    const clean = sanitizeApiPath(path).replace(this.baseUrl, '').replace(/\/+$/, '');
    if (!mayUseCloud() && !PATHS_WITHOUT_NUMBER.includes(clean)) {
      throw new APIError(this.numberText(), 0, NUMBER_NOT_CONFIRMED, null, false);
    }
  }

  /** Directly before each send. Renewing the token or a first try may have taken a while. */
  private requireSendable(path: string, options: RequestOptions<any>): void {
    if (options.maySend?.() === false) throw sessionChanged();
    this.requireNumber(path);
  }

  // Option A: AI features are metered per account. Without one, ask the user to sign in instead
  // of calling the server (which would answer 401). Applies to normal and streaming requests.
  private requireAccountForAi(path: string): void {
    if (isAiPath(path) && !this.isSignedIn()) {
      openSignInPrompt('authRequiredAi');
      throw new APIError('', 401, 'SIGN_IN_REQUIRED', null, false);
    }
  }

  private canReauthenticate(path: string): boolean {
    // The recovery handler itself binds the seat. Re-entering it from bind or
    // refresh would wait on the request that triggered recovery.
    const endpoint = sanitizeApiPath(path).replace(/\/+$/, '');
    return !/\/auth\/(identify|bind-whatsapp|refresh-token)$/.test(endpoint) && !isPublicAuthPath(path);
  }

  private isUnauthorizedError(error: unknown): boolean {
    if (error instanceof APIError) {
      return error.status === 401 || error.code === 401 || /\b401\b|invalidtoken/i.test(error.message);
    }
    const status = (error as any)?.status;
    const code = (error as any)?.code;
    return status === 401 || code === 401;
  }

  private async reauthenticateWithDetails(): Promise<AuthRecoveryResult> {
    if (!this.unauthorizedHandler) {
      return { recovered: false, dialogOpened: false };
    }
    if (this.unauthorizedRecoveryPromise) {
      return this.unauthorizedRecoveryPromise;
    }

    const recoveryPromise = (async (): Promise<AuthRecoveryResult> => {
      const result: AuthRecoveryResult = { recovered: false, dialogOpened: false };
      const markAuthDialog = () => {
        result.dialogOpened = true;
      };
      const markEmailVerifyDialog = () => {
        if (this.isSignedIn()) {
          result.dialogOpened = true;
        }
      };
      const resetDialog = () => {
        result.dialogOpened = false;
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('billing:open-auth', markAuthDialog);
        window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, markEmailVerifyDialog);
        window.addEventListener('auth:session-changed', resetDialog);
      }
      this.authRecoveryInProgress = true;
      try {
        result.recovered = await this.unauthorizedHandler!();
        return result;
      } catch (error) {
        debugLogger.warn('APIClient: Re-authentication after 401 failed:', getSafeErrorDetails(error));
        return result;
      } finally {
        this.authRecoveryInProgress = false;
        if (typeof window !== 'undefined') {
          window.removeEventListener('billing:open-auth', markAuthDialog);
          window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, markEmailVerifyDialog);
          window.removeEventListener('auth:session-changed', resetDialog);
        }
      }
    })();
    this.unauthorizedRecoveryPromise = recoveryPromise;

    try {
      return await recoveryPromise;
    } finally {
      if (this.unauthorizedRecoveryPromise === recoveryPromise) {
        this.unauthorizedRecoveryPromise = null;
      }
    }
  }

  private async reauthenticate(): Promise<boolean> {
    const { recovered } = await this.reauthenticateWithDetails();
    return recovered;
  }

  private assertSameSSESession(
    wasSignedIn: boolean,
    initial: SSESessionIdentity | null,
    getSessionIdentity?: () => SSESessionIdentity | null
  ): string {
    const currentToken = this.getAuthToken();
    if (!currentToken || (wasSignedIn && !this.isSignedIn())) {
      throw new APIError('Session or workspace changed during renewal', 0, 'SESSION_CHANGED', null, false);
    }

    const current = getSessionIdentity ? getSessionIdentity() : null;
    if (!initial || !current || !sameIdentity(initial, current)) {
      throw new APIError('Session or workspace changed during renewal', 0, 'SESSION_CHANGED', null, false);
    }

    return currentToken;
  }

  /**
   * Make request via WebSocket
   */
  private async _requestViaWebSocket<TResponse, TBody>(
    path: string,
    options: RequestOptions<TBody>,
    sameAccount: () => boolean
  ): Promise<ApiResponse<TResponse>> {
    const method = options.method ?? 'GET';
    this.requireSendable(path, options);
    const trace = this.startTrace(method, path, 'websocket');

    // Convert HTTP request to WebSocket action format
    const action = this._convertToWebSocketAction(path, method);

    // Prepare request parameters
    const params: any = {};
    if (options.body && options.method !== 'GET') {
      params.body = options.body;
    }

    // Add query parameters from URL
    if (path.includes('?')) {
      const [_, queryString] = path.split('?');
      const urlParams = new URLSearchParams(queryString);
      urlParams.forEach((value, key) => {
        params[key] = value;
      });
    }

    // Make WebSocket request with timeout and metadata
    const timeout = options.timeout ?? 300000; // Default 300 seconds
    const metadata = {
      cancellableOnReconnect: options.cancellableOnReconnect,
      requestPath: path
    };
    try {
      const response = await websocketService.request<any>(action, params, undefined, timeout, metadata);
      if (!sameAccount()) throw sessionChanged();
      // An answer without a body, such as 204.
      const responseData: ApiResponse<TResponse> = response.data ?? { code: 0, data: undefined };
      if (responseData.code !== 0) throw errorFromAnswer(responseData);
      this.logTraceSuccess(trace, { code: responseData?.code });
      if (!isPublicAuthPath(path) && !path.startsWith('/integrations/')) this.sendMessgeToWindow(responseData);
      return responseData;
    } catch (error) {
      const failure = this.answeredError(error) ?? error;
      this.logTraceFailure(trace, failure);
      throw failure;
    }
  }

  /** The error of a refused WebSocket request, or null if the server did not answer it. */
  private answeredError(error: unknown): APIError | null {
    if (error instanceof APIError) return error;
    const message = error instanceof Error ? error.message : '';
    try {
      const answer = JSON.parse(message);
      if (answer && typeof answer === 'object') return errorFromAnswer({ message: answer.error, ...answer });
    } catch {
      // Not the body of an HTTP answer.
    }
    return (error as { answered?: boolean })?.answered ? errorFromAnswer({ message }) : null;
  }

  private sendMessgeToWindow(message: ApiResponse<any>) {
    window.postMessage({
        type: 'PROCESS_RESPONSE_DATA',
        payload: message
      }, '*');
  }

  /**
   * Make request via HTTP (original implementation)
   */
  private async _requestViaHTTP<TResponse, TBody>(path: string, options: RequestOptions<TBody>, sameAccount: () => boolean): Promise<ApiResponse<TResponse>> {
    this.requireSendable(path, options);
    let url = '';
    if (path.startsWith('http')) {
      url = path;
    } else {
      url = `${this.baseUrl}${path}`;
    }
    const headers: HeadersInit = {
      ...(options.headers || {}),
    };

    // Check if body is FormData - don't set Content-Type, let browser handle it
    const isFormData = options.body instanceof FormData;
    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }

    // Prepare body based on type
    let bodyToSend: any = undefined;
    if (options.body) {
      if (isFormData) {
        // Send FormData as-is
        bodyToSend = options.body;
      } else {
        // JSON stringify for other types
        bodyToSend = JSON.stringify(options.body);
      }
    }

    // Handle timeout with AbortController
    let signal = options.signal;
    let timeoutId: NodeJS.Timeout | number | undefined;

    if (options.timeout && !options.signal) {
      const controller = new AbortController();
      signal = controller.signal;
      timeoutId = setTimeout(() => controller.abort(), options.timeout);
    }

    const method = options.method ?? 'GET';
    const trace = this.startTrace(method, url, 'http');
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: bodyToSend,
        signal,
        credentials: 'include',
      });

      // Clear timeout if set
      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      if (!sameAccount()) throw sessionChanged();
      const remainingHeader = response.headers.get('X-AI-Credits-Remaining');
      const limitHeader = response.headers.get('X-AI-Credits-Limit');
      if (typeof window !== 'undefined' && remainingHeader !== null && limitHeader !== null) {
        const remaining = Number.parseInt(remainingHeader, 10);
        const limit = Number.parseInt(limitHeader, 10);
        if (Number.isFinite(remaining) && Number.isFinite(limit)) {
          window.dispatchEvent(new CustomEvent('billing:credits-updated', {
            detail: { remaining, limit },
          }));
        }
      }

      const contentType = response.headers.get('content-type');
      const isJson = contentType?.includes('application/json');

      if (!response.ok) {
        // Without a readable body, only the status is known.
        const answer: Partial<ServerErrorResponse> | null = isJson ? await response.json().catch(() => null) : null;
        if (answer) throw errorFromAnswer(answer, response.status);
        const error = new APIError(isJson ? 'Request failed' : await response.text(), response.status, response.status, null, false);
        error.withoutCode = true;
        throw error;
      }

      if (response.status === 204) {
        this.logTraceSuccess(trace, { status: response.status, code: 0 });
        return { code: 0, data: undefined as TResponse };
      }

      if (isJson) {
        const serverResponse: ApiResponse<TResponse> = await response.json();
        if (!sameAccount()) throw sessionChanged();
        if(serverResponse.code !== 0) {
          throw errorFromAnswer(serverResponse as Partial<ServerErrorResponse>);
        }
        this.logTraceSuccess(trace, {
          status: response.status,
          code: serverResponse.code,
        });
        // Suggestions made from customer messages and answers of external systems stay out of the window's message log.
        if (!isPublicAuthPath(path) && path !== '/user/ai/follow-up/analyze' && !path.startsWith('/integrations/')) this.sendMessgeToWindow(serverResponse);
        return serverResponse;
      }

      // For non-JSON responses, wrap in our format
      const textData = await response.text();
      if (!sameAccount()) throw sessionChanged();
      this.logTraceSuccess(trace, { status: response.status, code: 0 });
      return { code: 0, data: textData as TResponse };
    } catch (error) {
      // Clear timeout on error
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      this.logTraceFailure(trace, error);

      // Handle specific network errors
      const errorMessage = error instanceof Error ? error.message : String(error);

      // Check for QUIC/protocol errors and provide better error message
      if (errorMessage.includes('ERR_QUIC_PROTOCOL_ERROR') ||
          errorMessage.includes('ERR_QUIC') ||
          errorMessage.includes('QUIC_PROTOCOL_ERROR')) {
        debugLogger.error('[APIClient] QUIC protocol error, likely network/protocol issue:', errorMessage);
        throw new APIError(
          'Network protocol error (QUIC). Please check your connection or try again.',
          0,
          -1,
          { originalError: errorMessage, type: 'NETWORK_PROTOCOL_ERROR' },
          false
        );
      }

      // Check for other common network errors
      if (errorMessage.includes('ERR_') || errorMessage.includes('net::')) {
        debugLogger.error('[APIClient] Network error:', errorMessage);
        throw new APIError(
          `Network error: ${errorMessage}`,
          0,
          -1,
          { originalError: errorMessage, type: 'NETWORK_ERROR' },
          false
        );
      }

      // Check for timeout
      if (error instanceof Error && error.name === 'AbortError') {
        debugLogger.error('[APIClient] Request timeout');
        throw new APIError(
          'Request timeout. The request took too long to complete.',
          0,
          -2,
          { type: 'TIMEOUT_ERROR' },
          false
        );
      }

      // Re-throw other errors
      throw error;
    }
  }

  /**
   * Convert HTTP path and method to WebSocket action format
   * Examples:
   * - GET /user/contacts -> "GET:/user/contacts"
   * - POST /user/campaigns -> "POST:/user/campaigns"
   */
  private _convertToWebSocketAction(path: string, method?: HttpMethod): string {
    // Remove query parameters for action
    const pathWithoutQuery = path.split('?')[0];

    // Default to GET if no method specified
    const httpMethod = method ?? 'GET';

    // Return in "METHOD:path" format
    return `${httpMethod}:${pathWithoutQuery}`;
  }

  // Helper method for paginated requests
  async requestWithPagination<TResponse, TBody = unknown>(
    path: string,
    options: RequestOptions<TBody> = {}
  ): Promise<PaginatedResponse<TResponse>> {
    const response = await this.request<TResponse, TBody>(path, options);
    return response as PaginatedResponse<TResponse>;
  }

  // AI Analysis methods
  /**
   * Analyze conversations using synchronous (non-streaming) response
   * @param request - Analysis request with contacts and messages
   * @returns Promise with complete analysis content
   */


  /**
   * Create a Server-Sent Events (SSE) request
   * @param urlOrFn - URL string or function that returns URL
   * @param body - Request body to send
   * @param callbacks - Callbacks for SSE events
   * @param options - Optional settings (timeout, headers, getSessionIdentity for renewal/401 identity checks)
   * @returns Promise that resolves when stream ends
   */
  public async createSSERequest<TBody>(
    urlOrFn: string | (() => string),
    body: TBody,
    callbacks: {
      onStart?: () => void;
      onChunk?: (chunk: string) => void;
      onEnd?: () => void;
      onError?: (error: string | any) => void;
    },
    options?: {
      timeout?: number;
      headers?: HeadersInit;
      getSessionIdentity?: () => SSESessionIdentity | null;
    }
  ): Promise<void> {
    // Resolve URL (string or function) and handle relative/absolute paths
    const path = typeof urlOrFn === 'string' ? urlOrFn : urlOrFn();
    this.requireAccountForAi(path);
    this.requireNumber(path);
    const account = this.accountCheck();
    const maySend = () => this.accountCheck() === account;
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}`;

    const initialToken = this.getAuthToken();

    if (!initialToken) {
      throw new Error('Authentication token not found');
    }
    const wasSignedIn = this.isSignedIn();
    const initialIdentity = options?.getSessionIdentity ? options.getSessionIdentity() : null;

    // Create AbortController for timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, options?.timeout ?? 10 * 60 * 1000); // Default 10 minutes timeout
    const trace = this.startTrace('POST', url, 'sse');
    let traceFinished = false;
    const logSuccess = (status?: number) => {
      if (!traceFinished) {
        traceFinished = true;
        this.logTraceSuccess(trace, { status, code: 0 });
      }
    };
    const logFailure = (error: unknown) => {
      if (!traceFinished) {
        traceFinished = true;
        this.logTraceFailure(trace, error);
      }
    };

    const waitWithAbort = <T>(promise: Promise<T>): Promise<T> => {
      if (controller.signal.aborted) {
        return Promise.reject(Object.assign(new Error('Request timed out'), { name: 'AbortError' }));
      }
      return new Promise<T>((res, rej) => {
        const onAbort = () => rej(Object.assign(new Error('Request timed out'), { name: 'AbortError' }));
        controller.signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
          (value) => {
            controller.signal.removeEventListener('abort', onAbort);
            res(value);
          },
          (err) => {
            controller.signal.removeEventListener('abort', onAbort);
            rej(err);
          }
        );
      });
    };

    const serializedBody = JSON.stringify(body);
    const sendFetch = async (authToken: string) => {
      this.requireSendable(path, { maySend });
      return fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${authToken}`,
          'Content-Type': 'application/json',
          'Connection': 'keep-alive',
          'Accept': 'text/event-stream',
          ...(options?.headers || {}),
        },
        body: serializedBody,
        signal: controller.signal,
      });
    };

    const createUnrecoverableAuthError = (recovery?: AuthRecoveryResult): APIError => {
      let dialogOpened = Boolean(recovery?.dialogOpened);
      if (!dialogOpened && isAiPath(path) && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('billing:open-auth', {
          detail: { mode: 'login', noticeKey: 'authSignInToContinue' },
        }));
        dialogOpened = true;
        if (recovery) recovery.dialogOpened = true;
      }
      return new APIError(
        'Authentication token was rejected.',
        401,
        isAiPath(path) ? 'SIGN_IN_REQUIRED' : 401,
        { dialogOpened },
        false
      );
    };

    return new Promise((resolve, reject) => {
      const run = async () => {
        let token = initialToken;

        // Renew an expired or expiring token before sending, same as normal requests.
        if (this.isTokenExpired() && this.refreshToken) {
          await waitWithAbort(this.refreshTokenIfNeeded());
          token = this.assertSameSSESession(
            wasSignedIn,
            initialIdentity,
            options?.getSessionIdentity
          );
        }

        let response = await sendFetch(token);

        // Retry once on a pre-stream 401 after shared recovery for the same user and workspace.
        if (response.status === 401) {
          response.body?.cancel().catch(() => undefined);
          if (!this.canReauthenticate(path)) {
            throw createUnrecoverableAuthError();
          }
          const recovery = await waitWithAbort(this.reauthenticateWithDetails());
          if (!recovery.recovered) {
            throw createUnrecoverableAuthError(recovery);
          }
          token = this.assertSameSSESession(
            wasSignedIn,
            initialIdentity,
            options?.getSessionIdentity
          );
          const resetRecoveryDialog = () => {
            recovery.dialogOpened = false;
          };
          if (typeof window !== 'undefined') {
            window.addEventListener('auth:session-changed', resetRecoveryDialog);
          }
          try {
            response = await sendFetch(token);
          } finally {
            if (typeof window !== 'undefined') {
              window.removeEventListener('auth:session-changed', resetRecoveryDialog);
            }
          }
          if (response.status === 401) {
            response.body?.cancel().catch(() => undefined);
            throw createUnrecoverableAuthError(recovery);
          }
        }

        if (!maySend()) {
          response.body?.cancel().catch(() => undefined);
          throw sessionChanged();
        }

        if (!response.ok) {
          // Keep the gate's structured code (contract §4.1.2) before failing the stream.
          const errBody = await response.json().catch(() => null);
          notifyIfEmailVerificationRequired(errBody?.code);
          if (isPaywallErrorCode(errBody?.code)) {
            const { feature, remaining, limit } = errBody;
            throw new APIError(errBody.message || 'Request failed', response.status, errBody.code, { feature, remaining, limit }, false);
          }
          if (errBody?.code === EMAIL_VERIFICATION_REQUIRED) {
            throw new APIError(errBody.message || 'Request failed', response.status, errBody.code, null, false);
          }
          throw Object.assign(new Error(`HTTP error! status: ${response.status}`), { status: response.status });
        }

        const reader = response.body?.getReader();
        const decoder = new TextDecoder();

        if (!reader) {
          throw new Error('Response body is not readable');
        }

        let buffer = '';
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        const readNext = () => Promise.race([
          reader.read(),
          new Promise<never>((_, giveUp) => {
            idleTimer = setTimeout(() => giveUp(streamInterrupted()), STREAM_IDLE_TIMEOUT_MS);
          }),
        ]).finally(() => clearTimeout(idleTimer));

        try {
          while (true) {
            const { done, value } = await readNext();
            if (!maySend()) throw sessionChanged();

            // A complete answer ends with an "end" event, which returns below.
            if (done) throw streamInterrupted();

            const chunk = decoder.decode(value, { stream: true });
            buffer += chunk;

            // Process complete SSE events (ended with double newlines)
            while (buffer.includes('\n\n')) {
              const eventDataEnd = buffer.indexOf('\n\n');
              const eventData = buffer.slice(0, eventDataEnd);
              buffer = buffer.slice(eventDataEnd + 2);

              // Parse event and data lines
              const lines = eventData.split('\n');
              let eventType = '';
              let dataContent = '';

              for (const line of lines) {
                // The first type counts: error text of older servers can contain more lines like it.
                if (!eventType && line.startsWith('event: ')) {
                  eventType = line.substring(7);
                } else if (line.startsWith('data: ')) {
                  dataContent = line.substring(6);
                }
              }

              if (eventType === 'start') {
                callbacks.onStart?.();
              } else if (eventType === 'chunk') {
                // Decode escaped newlines and carriage returns
                const decodedContent = dataContent.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
                // Older servers also send a failure as text, just before the error event.
                if (!LEGACY_AI_ERROR_CHUNK.test(decodedContent)) {
                  callbacks.onChunk?.(decodedContent);
                }
              } else if (eventType === 'heartbeat') {
              } else if (eventType === 'end') {
                logSuccess(response.status);
                resolve();
                try {
                  callbacks.onEnd?.();
                } catch {
                  // The answer is complete all the same.
                }
                return;
              } else if (eventType === 'error') {
                logFailure(new Error('Server returned an SSE error event'));
                // Older servers send the provider's own text, which may hold a key. Pass on known texts only.
                const message = AI_ERROR_TEXTS.find((text) => dataContent === JSON.stringify({ error: text }))
                  ?? 'AI analysis failed';
                // Reject first: a callback that throws must not leave the caller waiting.
                reject(Object.assign(new Error(message), { code: 'AI_STREAM_ERROR' }));
                try {
                  callbacks.onError?.(message);
                } catch {
                  // The caller already has the error.
                }
                return;
              } else if (eventType !== '') {
                debugLogger.warn('[API] Ignoring unknown SSE event type', {
                  eventType,
                });
              }
            }
          }
        } catch (error) {
          logFailure(error);
          debugLogger.error('[APIClient] SSE stream interrupted:', getSafeErrorDetails(error));
          const interrupted = !maySend() ? sessionChanged() : error instanceof APIError ? error : streamInterrupted();
          // Reject first: a callback that throws must not leave the caller waiting.
          reject(interrupted);
          controller.abort();
          try {
            callbacks.onError?.(interrupted.message);
          } catch {
            // The caller already has the error.
          }
        } finally {
          // Closes the connection if the server has not done so.
          reader.cancel().catch(() => undefined);
        }
      };

      run().catch((cause: any) => {
        const error = maySend() ? cause : sessionChanged();
        logFailure(cause);
        const errorMessage = error instanceof Error ? error.message : 'Failed to connect to server';
        // Reject first: a callback that throws must not leave the caller waiting.
        const fail = (message: string, reason: unknown) => {
          reject(reason);
          try {
            callbacks.onError?.(message);
          } catch {
            // The caller already has the error.
          }
        };

        if (errorMessage.includes('ERR_QUIC') || errorMessage.includes('QUIC_PROTOCOL_ERROR')) {
          debugLogger.error('[APIClient] QUIC protocol error in SSE request:', errorMessage);
          fail('Network protocol error (QUIC). Please check your connection or try again.', new Error('Network protocol error (QUIC)'));
        } else if (errorMessage.includes('ERR_') || errorMessage.includes('net::')) {
          debugLogger.error('[APIClient] Network error in SSE request:', errorMessage);
          fail(`Network error: ${errorMessage}`, new Error(`Network error: ${errorMessage}`));
        } else if (error?.name === 'AbortError') {
          fail('Request timed out. Please try again with fewer messages or contact support.', new Error('Request timed out'));
        } else {
          fail(errorMessage, error);
        }
      }).finally(() => {
        clearTimeout(timeoutId);
      });
    });
  }

  /**
   * Analyze conversations using Server-Sent Events for streaming responses
   * @param request - Analysis request with contacts and messages
   * @param callbacks - Callbacks for streaming events
   */
  // async analyzeConversations(request: any, callbacks: {
  //   onStart?: () => void;
  //   onChunk?: (chunk: string) => void;
  //   onEnd?: () => void;
  //   onError?: (error: string) => void;
  // } = {}): Promise<void> {
  //   return this.createSSERequest(
  //     () => `${this.baseUrl}/user/ai/analyze-conversations`,
  //     request,
  //     callbacks,
  //     { timeout: 10 * 60 * 1000 } // 10 minutes timeout
  //   );
  // }
}

export const apiClient = new APIClient();

export {
  APIClient
};
