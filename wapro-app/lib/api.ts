/**
 * API Client for Wapro App
 * Integrates with existing wapro-server backend
 */

declare global {
  interface Window {
    __WAPRO_RUNTIME_CONFIG__?: {
      NEXT_PUBLIC_API_URL?: string;
      NEXT_PUBLIC_GOOGLE_CLIENT_ID?: string;
    };
  }
}

const getApiBaseUrl = () => {
  if (typeof window !== 'undefined' && window.__WAPRO_RUNTIME_CONFIG__ && 'NEXT_PUBLIC_API_URL' in window.__WAPRO_RUNTIME_CONFIG__) {
    return window.__WAPRO_RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL ?? '';
  }

  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
};

/** Public Google OAuth web client ID; empty hides "Continue with Google". */
export const getGoogleClientId = (): string => {
  const runtime = typeof window !== 'undefined' ? window.__WAPRO_RUNTIME_CONFIG__ : undefined;
  const value = runtime && 'NEXT_PUBLIC_GOOGLE_CLIENT_ID' in runtime
    ? runtime.NEXT_PUBLIC_GOOGLE_CLIENT_ID
    : process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  return (value || '').trim();
};

/** Account session from register, login and Google sign-in (contract §4.1 items 2, 3, 8). */
export interface AccountAuthResult {
  user: { id: number; externalId?: string; email?: string; displayName?: string; emailVerified?: boolean };
  token: string;
  expiresAt?: number;
  subscription?: { planCode: string; status: string };
}

/** A plan that is running and paid for, also while its last payment is late. A trial is not. */
export const hasPaidPlan = (subscription?: AccountAuthResult['subscription']): boolean =>
  !!subscription && ['pro', 'business'].includes(subscription.planCode)
  && ['active', 'past_due', 'unpaid'].includes(subscription.status);

// A WhatsApp id as the extension binds it (e.g. 6580001111@c.us, or an @lid / @s.whatsapp.net id).
const WHATSAPP_ID = /^[0-9A-Za-z._:-]{3,64}@(c\.us|s\.whatsapp\.net|lid)$/;

/** The payload of a JWT (base64url), or null. */
const jwtPayload = (token: string): Record<string, unknown> | null => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
    const part = parts[1];
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const value = JSON.parse(atob(base64));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
};

/** Whether both tokens are for the same user in the same workspace. */
const sameSignIn = (a: string, b: string): boolean => {
  const [first, second] = [jwtPayload(a), jwtPayload(b)];
  const user = first?.user_id ?? first?.sub;
  return !!user && user === (second?.user_id ?? second?.sub) && first?.tenant_id === second?.tenant_id;
};

/** Thrown when the account has no WhatsApp number connected yet (nothing to show in the app). */
export class WhatsAppNotConnectedError extends Error {
  constructor() {
    super('WhatsApp is not connected to this account');
    this.name = 'WhatsAppNotConnectedError';
  }
}

export interface WaproResponse<T = any> {
  code: number | string;
  message: string;
  data: T;
  error?: string;
  details?: string;
  feature?: string;
  remaining?: number;
  limit?: number;
}

export class ApiError extends Error {
  private readonly emailRateLimit: boolean;
  status: number;
  code: string | number;
  feature?: string;
  remaining?: number;
  limit?: number;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    options: {
      status: number;
      code: string | number;
      feature?: string;
      remaining?: number;
      limit?: number;
      retryAfterSeconds?: number;
      emailRateLimit?: boolean;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.emailRateLimit = options.emailRateLimit === true;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.status = options.status;
    this.code = options.code;
    this.feature = options.feature;
    this.remaining = options.remaining;
    this.limit = options.limit;
  }

  get isCommercialGate(): boolean {
    // Verification-code and sign-in rate limits are not commercial gates.
    if (this.emailRateLimit || this.code === 'RESEND_COOLDOWN' || this.code === 'TOO_MANY_ATTEMPTS') return false;
    return (
      this.status === 402 ||
      this.status === 429 ||
      this.code === 'UPGRADE_REQUIRED' ||
      this.code === 'SEAT_LIMIT_REACHED' ||
      this.code === 'AI_QUOTA_EXCEEDED'
    );
  }
}

/** The code of the error when renewing the sign-in did not work for now. */
export const RENEWAL_FAILED = 'RENEWAL_FAILED';
/** The code of the error of a request whose sign-in ended or was replaced before it was sent. */
export const SIGN_IN_CHANGED = 'SIGN_IN_CHANGED';

export interface AccountEmailStatus {
  emailHint: string;
  emailVerified: boolean;
  verificationRequired: boolean;
}

function expectAccountEmailStatus(value: unknown, mustBeVerified = false): AccountEmailStatus {
  const v = value as AccountEmailStatus | null;
  if (!v || typeof v.emailHint !== 'string' || typeof v.emailVerified !== 'boolean' ||
      typeof v.verificationRequired !== 'boolean' || (mustBeVerified && !v.emailVerified)) {
    throw new ApiError('Unexpected response', { status: 200, code: 'INVALID_RESPONSE' });
  }
  return v;
}

async function parseJsonSafely(response: Response): Promise<any> {
  try {
    return await response.json();
  } catch {
    return {
      code: response.status,
      message: response.statusText || 'Request failed',
    };
  }
}

/**
 * HTTP API Client
 */
export class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private refreshing: Promise<string | null> | null = null;
  /** Counts the sign-ins and sign-outs of this page. A renewal belongs to the same sign-in. */
  private signIn = 0;

  constructor(baseUrl: string = getApiBaseUrl()) {
    this.baseUrl = baseUrl;
    if (typeof window !== 'undefined') {
      this.token = localStorage.getItem('wapro_token');
    }
  }

  /**
   * Check if token is expired or about to expire (within 24 hours)
   * Must match backend JWTRefreshThreshold (24h default)
   */
  private isTokenExpiring(): boolean {
    if (!this.token) return true;
    try {
      const payload = JSON.parse(atob(this.token.split('.')[1]));
      const expiresAt = payload.exp * 1000;
      const twentyFourHours = 24 * 60 * 60 * 1000;
      return Date.now() > expiresAt - twentyFourHours;
    } catch {
      return true;
    }
  }

  /**
   * Check if token is already expired (past the exp claim)
   */
  private isTokenExpired(): boolean {
    if (!this.token) return true;
    try {
      const payload = JSON.parse(atob(this.token.split('.')[1]));
      const expiresAt = payload.exp * 1000;
      return Date.now() > expiresAt;
    } catch {
      return true;
    }
  }

  /** The error of a renewal that says nothing about the sign-in. The app shows its own text for it. */
  private renewalFailed(status = 500): ApiError {
    return new ApiError('Something went wrong. Please try again later.', {
      status: status >= 500 ? status : 500,
      code: RENEWAL_FAILED,
    });
  }

  /** The app shows its own text for this error too. */
  private signInChanged(): ApiError {
    return new ApiError('The sign-in changed. Reload the page.', { status: 0, code: SIGN_IN_CHANGED });
  }

  /**
   * The token that all tabs share, if it belongs to the sign-in of this page. Another tab may have
   * renewed it. When another tab signed out or in to another account, this page must not replace it.
   */
  private sharedToken(): string {
    const shared = typeof window === 'undefined' ? this.token : localStorage.getItem('wapro_token');
    if (!this.token || !shared || (shared !== this.token && !sameSignIn(shared, this.token))) throw this.signInChanged();
    return shared;
  }

  /**
   * Refresh the access token using the backend refresh endpoint. The result is null when the server
   * refuses the sign-in; any other problem is thrown, because it says nothing about the sign-in.
   * The answer counts only for the sign-in it was asked for. Deduplicates concurrent refresh calls.
   */
  private refreshToken(): Promise<string | null> {
    if (this.refreshing) return this.refreshing;
    const refreshing = this.renew().finally(() => {
      if (this.refreshing === refreshing) this.refreshing = null;
    });
    this.refreshing = refreshing;
    return refreshing;
  }

  private async renew(): Promise<string | null> {
    const signIn = this.signIn;
    const sent = this.token;
    const renewed = this.sharedToken();
    if (renewed !== sent) {
      this.token = renewed;
      return renewed;
    }
    const res = await fetch(this.buildUrl('/api/auth/refresh-token'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sent}`,
      },
    }).catch(() => null);
    const data = res && await parseJsonSafely(res);
    if (this.signIn !== signIn) throw this.signInChanged();
    const shared = this.sharedToken();
    if (shared !== sent) {
      // Another tab renewed it or signed in again in the meantime: that token is newer.
      this.token = shared;
      return shared;
    }
    if (!res) throw this.renewalFailed();
    if ((data.code === 0 || data.code === 200) && data.data?.token) {
      this.storeToken(data.data.token);
      return data.data.token;
    }
    if (res.status === 401 || res.status === 403) return null;
    throw this.renewalFailed(res.status);
  }

  /**
   * Ensure chatId is not URL-encoded
   * Converts %40 back to @ symbol
   */
  private normalizeChatId(chatId: string): string {
    if (!chatId) return chatId;
    try {
      return decodeURIComponent(chatId);
    } catch {
      return chatId;
    }
  }

  private buildUrl(endpoint: string): string {
    const baseUrl = this.baseUrl.replace(/\/+$/, '');
    return baseUrl ? `${baseUrl}${endpoint}` : endpoint;
  }

  setToken(token: string) {
    this.signIn += 1;
    this.refreshing = null;
    this.storeToken(token);
  }

  private storeToken(token: string) {
    this.token = token;
    if (typeof window !== 'undefined') {
      localStorage.setItem('wapro_token', token);
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        const userId = payload.user_id || payload.sub;
        if (userId) {
          localStorage.setItem('wapro_user_id', String(userId));
        }
      } catch (e) {
        console.error('Failed to parse token:', e);
      }
    }
  }

  /** Signs this browser out, also when another tab has signed in to another account. */
  clearToken() {
    this.signIn += 1;
    this.token = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('wapro_token');
      localStorage.removeItem('wapro_user_id');
    }
  }

  logout() {
    this.clearToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  }

  isAuthenticated(): boolean {
    return !!this.token && !this.isTokenExpired();
  }

  async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<WaproResponse<T>> {
    const url = this.buildUrl(endpoint);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };

    const signIn = this.signIn;
    if (this.token && this.isTokenExpiring() && !this.isTokenExpired()) {
      // The current token still works if this fails.
      await this.refreshToken().catch(() => null);
      if (this.signIn !== signIn) throw this.signInChanged();
    }
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    let response = await fetch(url, { ...options, headers });
    let data = await parseJsonSafely(response);

    // Only the status counts: the body of another answer says nothing about the sign-in.
    if (response.status === 401 && headers['Authorization']) {
      // Never repeat the request for another sign-in, and never end that one.
      if (this.signIn !== signIn) throw this.signInChanged();
      const newToken = await this.refreshToken();
      if (!newToken) {
        // Other requests of the same sign-in may have ended it already.
        if (this.signIn === signIn) this.clearToken();
        throw new ApiError('Session expired. Please log in again.', {
          status: 401,
          code: 401,
        });
      }
      if (this.signIn !== signIn) throw this.signInChanged();
      headers['Authorization'] = `Bearer ${newToken}`;
      response = await fetch(url, { ...options, headers });
      data = await parseJsonSafely(response);
    }

    if (data.error === 'EXTENSION_NOT_CONNECTED') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wapro-extension-disconnected'));
      }
      throw new ApiError(
        'WhatsApp extension is not connected. Please ensure the extension is active and refresh the page.',
        {
          status: response.status || 503,
          code: 'EXTENSION_NOT_CONNECTED',
        }
      );
    }

    const retryHeader = Number(response.headers.get('Retry-After'));
    const retryAfterSeconds = typeof data.retryAfterSeconds === 'number'
      ? data.retryAfterSeconds
      : Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined;
    // These four authenticated operations also have a numeric per-IP 429.
    const emailRateLimit = response.status === 429 && typeof (data.code ?? response.status) === 'number' &&
      /^\/api\/auth\/email\/(verification|attach)\/(send-code|confirm)$/.test(endpoint);
    const codeLimit = emailRateLimit || data.code === 'RESEND_COOLDOWN' || data.code === 'TOO_MANY_ATTEMPTS';

    if (
      !codeLimit && (
      response.status === 402 ||
      response.status === 429 ||
      data.code === 'UPGRADE_REQUIRED' ||
      data.code === 'SEAT_LIMIT_REACHED' ||
      data.code === 'AI_QUOTA_EXCEEDED')
    ) {
      throw new ApiError(
        data.details || data.message || 'Upgrade required to continue.',
        {
          status: response.status || (data.code === 'AI_QUOTA_EXCEEDED' ? 429 : 402),
          code: data.code || (response.status === 429 ? 'AI_QUOTA_EXCEEDED' : 'UPGRADE_REQUIRED'),
          feature: data.feature,
          remaining: typeof data.remaining === 'number' ? data.remaining : undefined,
          limit: typeof data.limit === 'number' ? data.limit : undefined,
        }
      );
    }

    // Contract §4.1.2: the workspace must verify (or bind) its account email first.
    if (response.status === 403 && data.code === 'EMAIL_VERIFICATION_REQUIRED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('wapro-email-verification-required'));
    }

    if (!response.ok || (data.code !== 0 && data.code !== 200)) {
      throw new ApiError(data.details || data.message || 'Request failed', {
        emailRateLimit,
        retryAfterSeconds,
        status: response.status || 500,
        code: data.code ?? response.status ?? 500,
        feature: data.feature,
      });
    }

    return data;
  }

  /**
   * Public account endpoints (§4.1). They never carry or refresh the current token, and an error
   * keeps the server's code (a string such as INVALID_CODE, or the HTTP status).
   */
  private async publicAuthRequest<T>(endpoint: string, body: Record<string, unknown>, token?: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.buildUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        // Passwords, codes and Google credentials go to the configured API origin only.
        redirect: 'error',
        // A stalled request must not leave the form locked.
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new ApiError('Network error', { status: 0, code: 'NETWORK_ERROR' });
    }
    // Only the API's JSON envelope counts (a proxy's HTML page is not a success).
    let data: any;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!data || typeof data !== 'object' || !('code' in data)) {
      throw new ApiError('Unexpected response', { status: response.status, code: 'INVALID_RESPONSE' });
    }
    if (!response.ok || (data.code !== 0 && data.code !== 200)) {
      const header = Number(response.headers.get('Retry-After'));
      const retryAfterSeconds = typeof data.retryAfterSeconds === 'number'
        ? data.retryAfterSeconds
        : Number.isFinite(header) && header > 0 ? header : undefined;
      throw new ApiError(data.message || 'Request failed', {
        status: response.status,
        code: typeof data.code === 'string' && data.code ? data.code : response.status,
        retryAfterSeconds,
      });
    }
    return data.data as T;
  }

  // Account email of the signed-in workspace (contract §4.1 item 10).
  async getAccountEmailStatus() {
    return expectAccountEmailStatus((await this.request<AccountEmailStatus>('/api/auth/email/verification')).data);
  }

  async sendAccountVerificationCode(locale: string) {
    const res = await this.request<AccountEmailStatus>('/api/auth/email/verification/send-code', {
      method: 'POST',
      body: JSON.stringify({ locale }),
    });
    return expectAccountEmailStatus(res.data);
  }

  async confirmAccountVerification(code: string) {
    const res = await this.request<AccountEmailStatus>('/api/auth/email/verification/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    return expectAccountEmailStatus(res.data, true);
  }

  // Binds an account email to a workspace that has none (#72).
  async sendAttachEmailCode(email: string, locale: string) {
    const res = await this.request<{ sent: boolean }>('/api/auth/email/attach/send-code', {
      method: 'POST',
      body: JSON.stringify({ email, locale }),
    });
    if (res.data?.sent !== true) throw new ApiError('Unexpected response', { status: 200, code: 'INVALID_RESPONSE' });
  }

  async confirmAttachEmail(email: string, code: string) {
    const res = await this.request<AccountEmailStatus>('/api/auth/email/attach/confirm', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    });
    return expectAccountEmailStatus(res.data, true);
  }

  async sendEmailCode(email: string, purpose: 'register' | 'reset_password', locale: string) {
    const result = await this.publicAuthRequest<{ sent: boolean; expiresInSeconds?: number; resendAfterSeconds?: number }>(
      '/api/auth/email/send-code',
      { email, purpose, locale }
    );
    if (result?.sent !== true) throw new ApiError('Unexpected response', { status: 200, code: 'INVALID_RESPONSE' });
    return result;
  }

  registerWithEmail(body: { email: string; password: string; locale: string; code: string }) {
    return this.publicAuthRequest<AccountAuthResult>('/api/auth/register', body);
  }

  /** The Stripe page that pays for the plan of an account that just signed up (contract §4.2). */
  async createCheckout(token: string, plan: { code: string; interval: string }): Promise<string> {
    const result = await this.publicAuthRequest<{ checkoutUrl: string }>(
      '/api/billing/checkout-session', { planCode: plan.code, interval: plan.interval }, token,
    );
    if (!/^https:\/\//.test(result?.checkoutUrl || '')) throw new ApiError('Unexpected response', { status: 200, code: 'INVALID_RESPONSE' });
    return result.checkoutUrl;
  }

  loginWithEmail(email: string, password: string) {
    return this.publicAuthRequest<AccountAuthResult>('/api/auth/login', { email, password });
  }

  loginWithGoogle(body: { idToken: string; emailCode?: string; workspaceName?: string; locale: string }) {
    return this.publicAuthRequest<AccountAuthResult>('/api/auth/google', body);
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    const result = await this.publicAuthRequest<{ reset: boolean }>('/api/auth/password/reset', { email, code, newPassword });
    if (result?.reset !== true) throw new ApiError('Unexpected response', { status: 200, code: 'INVALID_RESPONSE' });
    return result;
  }

  /**
   * Starts the app session from an account sign-in. The app reaches WhatsApp through the number
   * connected to this account (in the WAPro extension); without one there is nothing to show, so
   * no session is stored.
   */
  startAccountSession(result: AccountAuthResult): void {
    // The token must be a live session for the user in the response.
    const payload = result?.token ? jwtPayload(result.token) : null;
    const userId = Number(result?.user?.id);
    const tokenUserId = payload?.user_id;
    const exp = payload?.exp;
    if (
      !payload || !Number.isInteger(userId) || userId <= 0 ||
      typeof tokenUserId !== 'number' || tokenUserId !== userId ||
      typeof exp !== 'number' || !Number.isFinite(exp) || exp * 1000 <= Date.now()
    ) {
      throw new ApiError('Invalid sign-in response', { status: 200, code: 'INVALID_RESPONSE' });
    }
    // The signed-in user must itself be a WhatsApp seat: the app sends commands to the extension
    // connected as this user. A placeholder (acct:...) has no WhatsApp number here.
    if (!WHATSAPP_ID.test((result.user.externalId || '').trim())) {
      throw new WhatsAppNotConnectedError();
    }
    this.setToken(result.token);
  }

  /**
   * Send OTP to phone number
   */
  async sendOtp(phone: string): Promise<WaproResponse<{ success: boolean }>> {
    return this.request('/api/wapro/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });
  }

  /**
   * Verify OTP and get token
   */
  async verifyOtp(phone: string, code: string): Promise<WaproResponse<{ token: string; expiresAt: number }>> {
    return this.request('/api/wapro/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ phone, code }),
    });
  }

  /**
   * Get contact list via WebSocket command
   */
  async getContacts(): Promise<WaproResponse<any[]>> {
    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify({
        userId: this.getUserId(),
        namespace: 'contact',
        function: 'list',
        params: {},
      }),
    });
  }

  /**
   * Get chat messages
   */
  async getChatMessages(chatId: string, count: number = 20, messageId?: string, direction?: 'before' | 'after'): Promise<WaproResponse<any[]>> {
    const normalizedChatId = this.normalizeChatId(chatId);

    const options: any = { count };
    if (messageId) {
      options.id = messageId;
    }
    if (direction) {
      options.direction = direction;
    }

    const requestBody = {
      userId: this.getUserId(),
      namespace: 'chat',
      function: 'getMessages',
      params: {
        chatId: normalizedChatId,
        options,
      },
    };

    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });
  }

  /**
   * Get recent device call logs for reconciling call messages
   */
  async getCallLogs(count: number = 200): Promise<WaproResponse<any[]>> {
    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify({
        userId: this.getUserId(),
        namespace: 'whatsapp.functions',
        function: 'msgFindCallLog',
        params: { count: Math.min(Math.max(count, 50), 200) },
      }),
    });
  }

  /**
   * Send text message
   */
  async sendTextMessage(chatId: string, text: string): Promise<WaproResponse<any>> {
    const normalizedChatId = this.normalizeChatId(chatId);

    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify({
        userId: this.getUserId(),
        namespace: 'chat',
        function: 'sendTextMessage',
        params: {
          chatId: normalizedChatId,
          text,
        },
      }),
    });
  }

  /**
   * Send file message (image, video, audio, document)
   */
  async sendFileMessage(chatId: string, file: File, caption?: string): Promise<WaproResponse<any>> {
    const normalizedChatId = this.normalizeChatId(chatId);

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify({
        userId: this.getUserId(),
        namespace: 'chat',
        function: 'sendFileMessage',
        params: {
          chatId: normalizedChatId,
          file: {
            data: dataUrl,
            type: file.type,
            name: file.name,
          },
          caption: caption || '',
        },
      }),
    });
  }

  /**
   * Get media URL for downloading/viewing media messages
   */
  async getMedia(
    messageId: string,
    options?: {
      blob?: boolean;
      imageCompress?: boolean;
      caption?: boolean;
      cacheExpiryHours?: number;
    }
  ): Promise<WaproResponse<{ url: string; fromCache: boolean }>> {
    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify({
        userId: this.getUserId(),
        namespace: 'message',
        function: 'getMedia',
        params: {
          messageId,
          options: options || {}
        },
      }),
    });
  }

  /**
   * Translate text using AI translator
   */
  async translateText(
    text: string,
    targetLang: string = 'en',
    chatContent?: any[],
    messageId?: string,
    chatId?: string
  ): Promise<WaproResponse<{ translatedText: string }>> {
    const requestBody: any = {
      text,
      targetLanguage: targetLang,
    };

    if (chatContent && messageId && chatId) {
      requestBody.chatContent = chatContent;
      requestBody.messageId = messageId;
      requestBody.chatId = chatId;
    }

    return this.request('/api/user/ai/translator', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });
  }

  private getUserId(): string {
    if (this.token) {
      try {
        const payload = JSON.parse(atob(this.token.split('.')[1]));
        const userId = payload.user_id || payload.sub;
        if (userId) {
          return String(userId);
        }
      } catch (e) {
        console.error('Failed to extract userId from token:', e);
      }
    }
    // The stored one may be of another tab.
    if (typeof window !== 'undefined') {
      const userId = localStorage.getItem('wapro_user_id');
      if (userId) {
        return userId;
      }
    }
    return 'default_user';
  }
}

export const apiClient = new ApiClient();
