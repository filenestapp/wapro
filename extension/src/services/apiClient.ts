import type { ApiResponse, HttpMethod, PaginatedResponse, RequestOptions, ServerErrorResponse } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { API_BASE_URL } from '../config/apiConfig';
import { websocketService } from './websocketService';
import { openSignInPrompt } from './auth/signInPrompt';

type RefreshOutcome = 'complete' | 'rejected' | 'unavailable';

type ApiTransport = 'http' | 'websocket' | 'sse';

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
]);

export function isPaywallErrorCode(code: unknown): code is 'UPGRADE_REQUIRED' | 'SEAT_LIMIT_REACHED' | 'AI_QUOTA_EXCEEDED' {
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
      code: typeof this.code === 'number' ? this.code : this.status,
      data: this.data,
      message: this.message,
    };
  }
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
  private unauthorizedRecoveryPromise: Promise<boolean> | null = null;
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
  setSignedInCheck(check: () => boolean): void {
    this.signedInCheck = check;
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
   * Refresh token if needed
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

        // Dispatch event for listeners
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('api:token-refreshed', {
            detail: { token: response.data.token }
          }));
        }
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

    let recoveryAttempted = false;
    let errorToThrow: unknown;

    try {
      const response = await this.requestOnce<TResponse, TBody>(path, options);
      if (!this.isUnauthorizedResponse(response) || !this.canReauthenticate(path)) {
        return response;
      }

      recoveryAttempted = true;
      if (await this.reauthenticate()) {
        const retriedResponse = await this.requestOnce<TResponse, TBody>(path, options);
        if (!this.isUnauthorizedResponse(retriedResponse)) {
          return retriedResponse;
        }
        errorToThrow = this.createUnauthorizedError(retriedResponse);
      } else {
        errorToThrow = this.createUnauthorizedError(response);
      }
    } catch (error) {
      errorToThrow = error;
      if (
        !recoveryAttempted &&
        this.canReauthenticate(path) &&
        this.isUnauthorizedError(error)
      ) {
        recoveryAttempted = true;
        if (await this.reauthenticate()) {
          try {
            const retriedResponse = await this.requestOnce<TResponse, TBody>(path, options);
            if (!this.isUnauthorizedResponse(retriedResponse)) {
              return retriedResponse;
            }
            errorToThrow = this.createUnauthorizedError(retriedResponse);
          } catch (retryError) {
            errorToThrow = retryError;
          }
        }
      }
    }

    if (errorToThrow instanceof APIError) {
      notifyIfEmailVerificationRequired(errorToThrow.code);
      if (!isPublicAuthPath(path)) {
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

  private async requestOnce<TResponse, TBody = unknown>(path: string, options: RequestOptions<TBody>): Promise<ApiResponse<TResponse>> {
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

    // Try WebSocket first if connected (unless skipped)
    if (!options.skipWebSocket && '/upload' !== path && websocketService.isConnected()) {
      try {
        const wsResponse = await this._requestViaWebSocket<TResponse, TBody>(path, options);
        notifyIfEmailVerificationRequired(wsResponse?.code);
        return wsResponse;
      } catch (wsError) {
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

          // Check if error message is an ApiResponse in JSON format
          try {
            if (errorMessage && typeof errorMessage === 'string') {
              const parsedResponse = JSON.parse(errorMessage);
              if (parsedResponse && typeof parsedResponse === 'object' && 'code' in parsedResponse) {
                debugLogger.log('[API] WebSocket returned an API response without HTTP fallback', {
                  code: parsedResponse.code,
                });
                notifyIfEmailVerificationRequired(parsedResponse.code);
                return parsedResponse as ApiResponse<TResponse>;
              }
            }
          } catch (parseError) {
            // Not a valid JSON response, continue to HTTP fallback
          }
        } else {
          debugLogger.warn('[API] WebSocket reconnecting; retrying request with HTTP');
        }
        // Fall through to HTTP request
      }
    }
    // Fallback to HTTP request
    return this._requestViaHTTP<TResponse, TBody>(path, options);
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

  private isUnauthorizedResponse(response: ApiResponse<unknown>): boolean {
    return response?.code === 401;
  }

  private isUnauthorizedError(error: unknown): boolean {
    if (error instanceof APIError) {
      return error.status === 401 || error.code === 401 || /\b401\b|invalidtoken/i.test(error.message);
    }
    const status = (error as any)?.status;
    const code = (error as any)?.code;
    return status === 401 || code === 401;
  }

  private createUnauthorizedError(response: ApiResponse<unknown>): APIError {
    return new APIError(
      response.message || 'Authentication token was rejected.',
      401,
      response.code || 401,
      response.data,
      false
    );
  }

  private async reauthenticate(): Promise<boolean> {
    if (!this.unauthorizedHandler) {
      return false;
    }
    if (this.unauthorizedRecoveryPromise) {
      return this.unauthorizedRecoveryPromise;
    }

    const recoveryPromise = (async () => {
      this.authRecoveryInProgress = true;
      try {
        return await this.unauthorizedHandler!();
      } catch (error) {
        debugLogger.warn('APIClient: Re-authentication after 401 failed:', getSafeErrorDetails(error));
        return false;
      } finally {
        this.authRecoveryInProgress = false;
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

  /**
   * Make request via WebSocket
   */
  private async _requestViaWebSocket<TResponse, TBody>(
    path: string,
    options: RequestOptions<TBody>
  ): Promise<ApiResponse<TResponse>> {
    const method = options.method ?? 'GET';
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
      if (!response.success) {
        throw new APIError(
          response.error || 'WebSocket request failed',
          0,
          0,
          response.data,
          false
        );
      }

      const responseData = response.data as ApiResponse<TResponse>;
      this.logTraceSuccess(trace, { code: responseData?.code });
      if (!isPublicAuthPath(path)) this.sendMessgeToWindow(responseData);
      return responseData;
    } catch (error) {
      this.logTraceFailure(trace, error);
      throw error;
    }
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
  private async _requestViaHTTP<TResponse, TBody>(path: string, options: RequestOptions<TBody>): Promise<ApiResponse<TResponse>> {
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
        let errorMessage = 'Request failed';
        let errorCode: number | string = response.status;
        let errorData: any = null;

        if (isJson) {
          try {
            const errorPayload: ServerErrorResponse = await response.json();
            errorMessage = errorPayload.message || errorMessage;
            errorCode = errorPayload.code || errorCode;
            errorData = {
              ...(typeof errorPayload.data === 'object' && errorPayload.data !== null ? errorPayload.data : { rawData: errorPayload.data }),
              ...(errorPayload.feature !== undefined ? { feature: errorPayload.feature } : {}),
              ...(errorPayload.remaining !== undefined ? { remaining: errorPayload.remaining } : {}),
              ...(errorPayload.limit !== undefined ? { limit: errorPayload.limit } : {}),
              ...(errorPayload.retryAfterSeconds !== undefined ? { retryAfterSeconds: errorPayload.retryAfterSeconds } : {}),
            };
          } catch {
            // If parsing JSON fails, use default message
          }
        } else {
          errorMessage = await response.text();
        }

        throw new APIError(errorMessage, response.status, errorCode, errorData, false);
      }

      if (response.status === 204) {
        this.logTraceSuccess(trace, { status: response.status, code: 0 });
        return { code: 0, data: undefined as TResponse };
      }

      if (isJson) {
        const serverResponse: ApiResponse<TResponse> = await response.json();
        if(serverResponse.code !== 0) {
          throw new APIError(serverResponse.message || 'Request failed', serverResponse.code, serverResponse.code, serverResponse.data, false);
        }
        this.logTraceSuccess(trace, {
          status: response.status,
          code: serverResponse.code,
        });
        if (!isPublicAuthPath(path)) this.sendMessgeToWindow(serverResponse);
        return serverResponse;
      }

      // For non-JSON responses, wrap in our format
      const textData = await response.text();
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

  // Contact methods
  // async listContacts(page?: number, pageSize?: number): Promise<ApiResponse<DbContact[]>> {
  //   const params = new URLSearchParams();
  //   if (page !== undefined) params.append('page', page.toString());
  //   if (pageSize !== undefined) params.append('pageSize', pageSize.toString());
  //   const queryString = params.toString() ? `?${params.toString()}` : '';

  //   return this.request<DbContact[]>(`/contacts${queryString}`);
  // }

  // async listContactsPaginated(page: number = 1, pageSize: number = 20): Promise<PaginatedResponse<DbContact[]>> {
  //   const params = new URLSearchParams({
  //     page: page.toString(),
  //     pageSize: pageSize.toString(),
  //   });
  //   return this.requestWithPagination<DbContact[]>(`/contacts?${params.toString()}`);
  // }

  // async createContact(contact: Partial<DbContact>): Promise<DbContact> {
  //   const response = await this.request<DbContact, Partial<DbContact>>('/contacts', {
  //     method: 'POST',
  //     body: contact,
  //   });
  //   return response.data!;
  // }

  // async getContact(externalId: string): Promise<DbContact> {
  //   const response = await this.request<DbContact>(`/contacts/${externalId}`);
  //   return response.data!;
  // }

  // async updateContact(externalId: string, contact: Partial<DbContact>): Promise<DbContact> {
  //   const response = await this.request<DbContact, Partial<DbContact>>(`/contacts/${externalId}`, {
  //     method: 'PATCH',
  //     body: contact,
  //   });
  //   return response.data!;
  // }

  // async deleteContact(externalId: string): Promise<void> {
  //   await this.request(`/contacts/${externalId}`, {
  //     method: 'DELETE',
  //   });
  // }

  // // Sync methods
  // async syncContacts(data: any): Promise<any> {
  //   const response = await this.request('/contacts/sync', {
  //     method: 'POST',
  //     body: data,
  //   });
  //   return response.data!;
  // }

  // async pullContactSync(since?: string): Promise<any> {
  //   const params = new URLSearchParams();
  //   if (since) params.append('since', since);
  //   const queryString = params.toString() ? `?${params.toString()}` : '';

  //   const response = await this.request(`/sync/contacts${queryString}`);
  //   return response.data;
  // }

  // async pushContactSync(data: any): Promise<any> {
  //   const response = await this.request('/sync/contacts', {
  //     method: 'POST',
  //     body: data,
  //   });
  //   return response.data;
  // }

  // // User-optimized sync methods
  // async pullUserContactSync(since?: string): Promise<any> {
  //   const params = new URLSearchParams();
  //   if (since) params.append('since', since);
  //   const queryString = params.toString() ? `?${params.toString()}` : '';

  //   const response = await this.request(`/user/sync/contacts${queryString}`);
  //   return response.data;
  // }

  // async pushUserContactSync(data: any): Promise<any> {
  //   const response = await this.request('/user/sync/contacts', {
  //     method: 'POST',
  //     body: data,
  //   });
  //   return response.data;
  // }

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
   * @param options - Optional settings (timeout, headers)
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
    }
  ): Promise<void> {
    // Resolve URL (string or function) and handle relative/absolute paths
    let path = typeof urlOrFn === 'string' ? urlOrFn : urlOrFn();
    this.requireAccountForAi(path);
    let url = '';
    if (path.startsWith('http')) {
      url = path;
    } else {
      url = `${this.baseUrl}${path}`;
    }

    const token = this.getAuthToken();

    if (!token) {
      throw new Error('Authentication token not found');
    }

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

    return new Promise((resolve, reject) => {
      const fetchOptions = {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Connection': 'keep-alive',
          'Accept': 'text/event-stream',
          ...(options?.headers || {})
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      };

      fetch(url, fetchOptions).then(response => {
        if (!response.ok) {
          // Keep the gate's structured code (contract §4.1.2) before failing the stream.
          return response.json().catch(() => null).then((body) => {
            notifyIfEmailVerificationRequired(body?.code);
            if (isPaywallErrorCode(body?.code)) {
              const { feature, remaining, limit } = body;
              throw new APIError(body.message || 'Request failed', response.status, body.code, { feature, remaining, limit }, false);
            }
            throw Object.assign(new Error(`HTTP error! status: ${response.status}`), { status: response.status });
          });
        }

        const reader = response.body?.getReader();
        const decoder = new TextDecoder();

        if (!reader) {
          throw new Error('Response body is not readable');
        }

        const readStream = async () => {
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
            const interrupted = streamInterrupted();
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

        // Returned so that the overall timeout below also covers reading the answer.
        return readStream();
      }).catch(error => {
        logFailure(error);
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
        } else if (error.name === 'AbortError') {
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
