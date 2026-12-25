import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { SeenSubscription } from '../config/billingPlans';

declare global {
  interface Window {
    __WAPRO_RUNTIME_CONFIG__?: {
      VITE_API_URL?: string;
      VITE_ENV?: string;
      VITE_GOOGLE_CLIENT_ID?: string;
    };
  }
}

export const getApiBaseUrl = () => {
  if (typeof window !== 'undefined' && window.__WAPRO_RUNTIME_CONFIG__ && 'VITE_API_URL' in window.__WAPRO_RUNTIME_CONFIG__) {
    return window.__WAPRO_RUNTIME_CONFIG__.VITE_API_URL ?? '';
  }

  return import.meta.env.VITE_API_URL || 'http://localhost:8080';
};

// Google OAuth web client ID for "Continue with Google"; empty hides the button. A runtime value
// (container start) wins even when empty, so a deployment can turn the button off.
export const getGoogleClientId = (): string => {
  const runtime = typeof window !== 'undefined' ? window.__WAPRO_RUNTIME_CONFIG__ : undefined;
  if (runtime && 'VITE_GOOGLE_CLIENT_ID' in runtime) {
    return (runtime.VITE_GOOGLE_CLIENT_ID ?? '').trim();
  }
  return String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
};

declare module 'axios' {
  interface AxiosRequestConfig {
    // Handle a 401 in the caller instead of the global session-expired redirect.
    skipAuthRedirect?: boolean;
  }
}

// TypeScript interfaces based on server response format
interface ApiSuccessResponse<T = any> {
  code: number;
  data: T;
  pagination?: ApiPagination;
}

interface ApiErrorResponse {
  code: number;
  data: any;
  message: string;
}

interface ApiPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// Commercial contract types (docs/COMMERCIAL_CONTRACT.md §4.2, §5)
export type PlanCode = 'free' | 'pro' | 'business';
export type PaidPlanCode = Exclude<PlanCode, 'free'>;
export type BillingInterval = 'month' | 'year';

export interface SubscriptionSnapshot {
  tenantId: number;
  planCode: PlanCode;
  effectivePlanCode: PlanCode;
  planName: string;
  status: string;
  billingInterval?: BillingInterval | '';
  seatLimit: number;
  seatsUsed: number;
  aiCreditsLimit: number;
  aiCreditsUsed: number;
  aiCreditsRemaining: number;
  storageLimitMb: number;
  storageUsedBytes?: number;
  periodKey: string;
  trialEndsAt?: string | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd: boolean;
  hasStripeCustomer: boolean;
  /** False for a customer who opened a checkout without paying, or whose subscription ended. */
  hasStripeSubscription: boolean;
  hasOpenInvoice: boolean;
  features: Record<string, boolean>;
}

export interface RegisterWorkspaceRequest {
  email: string;
  password: string;
  locale: string;
  // `register` code from POST /api/auth/email/send-code (contract §4.1 item 2).
  code: string;
}

export type EmailCodePurpose = 'register' | 'reset_password';

export interface SendEmailCodeResponse {
  sent: boolean;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

export interface GoogleSignInRequest {
  idToken: string;
  emailCode?: string;
  locale: string;
}

export interface GoogleSignInResponse {
  token: string;
  adminToken?: string;
  tenant: { id: number; code: string; name: string };
  user: { id: number; email: string; displayName: string };
}

export interface RegisterWorkspaceResponse {
  token: string;
  extensionJwt: string;
  tenant: { id: number; code: string; name: string };
  user: { id: number; email: string; displayName: string; role: string; tenantId: number; tenantCode: string; tenantName: string };
  subscription: SubscriptionSnapshot;
}

export interface AdminSetting {
  key: string;
  value: unknown;
  tenantId: number;
  userId: number;
  tenantName?: string;
  userEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutSessionRequest {
  planCode: PaidPlanCode;
  interval: BillingInterval;
  /** Total number of seats. */
  quantity: number;
  successUrl: string;
  cancelUrl: string;
}

// Custom error class for API errors. `code` is numeric for the generic envelope and a string
// for the auth errors of contract §4.1.1 (for example `INVALID_CODE`).
export class ApiError extends Error {
  constructor(
    message: string,
    public code: number | string,
    public data?: any,
    public status?: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A request of the workspace to an external system that shared Flows and plugins can name. */
export interface TeamAction {
  id: string;
  name: string;
  kind: 'read' | 'write';
  connectionName: string;
  inputs: string[];
}

/** A member of a workspace (contract §5 item 11). */
export interface Seat {
  id: number;
  displayName: string;
  email: string;
  /** Empty until the account has a WhatsApp number. */
  externalId: string;
  phone: string;
  whatsappRoleId: number | null;
  status: 'active' | 'inactive';
  isOwner: boolean;
  usesSeat: boolean;
  /** Only the Free functions, because too many seats are in use. */
  overLimit?: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface SeatInvitation {
  id: number;
  email: string;
  whatsappRoleId: number | null;
  /** The seat that the invited person takes over. */
  seatId: number | null;
  sentAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface SeatList {
  seatLimit: number;
  seatsUsed: number;
  seats: Seat[];
  invitations: SeatInvitation[];
}

export interface SeatInvite {
  email: string;
  /** Left out: the default role, or for a handover the role of the seat. */
  whatsappRoleId?: number | null;
  locale: string;
}

// Client-side code for a success status whose body is not the expected API response.
export const UNEXPECTED_RESPONSE = 'UNEXPECTED_RESPONSE';

const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export interface AccountEmailStatus {
  emailHint: string;
  emailVerified: boolean;
  verificationRequired: boolean;
}

const isAccountEmailStatus = (value: unknown): value is AccountEmailStatus =>
  isRecord(value) && typeof value.emailHint === 'string' && typeof value.emailVerified === 'boolean' &&
  typeof value.verificationRequired === 'boolean';
const isPositiveNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

// The admin profile fields the portal reads, and permissions as strings (permission checks
// assume strings).
const isAdminProfile = (user: unknown): boolean =>
  isRecord(user) && typeof user.id === 'number' && typeof user.role === 'string';
const isPermissionList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

// Throws UNEXPECTED_RESPONSE unless a success body has the expected shape: a proxy or SPA
// fallback can answer 200 with something else, and no session may be built from it.
const expectShape = <T,>(value: T, ok: boolean): T => {
  if (!ok) {
    throw new ApiError('Unexpected response', UNEXPECTED_RESPONSE);
  }
  return value;
};

// Sign-in and recovery requests answer 401 for bad credentials; those must surface as form
// errors instead of the session-expired redirect.
const isAuthRequest = (url?: string) =>
  !!url && (url.startsWith('/api/auth/') || url === '/admin/login' || url === '/admin/auth/google' || url === '/admin/register');


class ApiService {
  private instance: AxiosInstance;
  private authToken: string | null = null;

  constructor() {
    this.instance = axios.create({
      baseURL: getApiBaseUrl(),
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Initialize auth token from localStorage
    this.initAuth();

    // 请求拦截器 - 添加认证token
    this.instance.interceptors.request.use(
      (config) => {
        // Error messages of the server come in the language of the page.
        config.headers['Accept-Language'] = document.documentElement.lang || 'en';
        // A request may carry its own token (a sign-in checking a new session before keeping it).
        if (this.authToken && !config.headers.Authorization) {
          config.headers.Authorization = `Bearer ${this.authToken}`;
        }
        return config;
      },
      (error) => {
        return Promise.reject(error);
      }
    );

    // 响应拦截器 - 处理错误
    this.instance.interceptors.response.use(
      (response: AxiosResponse) => {
        return response;
      },
      (error) => {
        if (error.response?.status === 401 && !isAuthRequest(error.config?.url) && !error.config?.skipAuthRedirect) {
          // Token过期或无效，清除token并重定向到登录页
          this.clearAuth();
          if (error.config?.headers?.Authorization) {
            // The session is over: the login page opens at the same address (App.tsx), so the person
            // returns there. Several requests can fail together, each asks for the same reload.
            window.location.reload();
          } else {
            window.location.href = '/login';
          }
        }

        // Contract §4.1.2: the workspace must verify (or bind) its account email first.
        if (error.response?.status === 403 && error.response?.data?.code === 'EMAIL_VERIFICATION_REQUIRED') {
          window.dispatchEvent(new CustomEvent('admin:email-verification-required'));
        }

        // The plan changed and no longer includes the portal pages (contract §5).
        if (error.response?.status === 402 && error.response?.data?.code === 'UPGRADE_REQUIRED' &&
            error.response.data.feature === 'team_portal') {
          window.dispatchEvent(new CustomEvent('admin:plan-changed'));
        }

        // Handle server error responses
        if (error.response?.data) {
          const errorData = error.response.data as ApiErrorResponse;
          if (errorData.message) {
            const retryAfterHeader = Number(error.response.headers?.['retry-after']);
            // String-code auth errors carry extra fields (retryAfterSeconds) at the top level.
            const data = errorData.data ?? {
              ...(errorData as unknown as Record<string, unknown>),
              ...(Number.isFinite(retryAfterHeader) && !('retryAfterSeconds' in errorData) ? { retryAfterSeconds: retryAfterHeader } : {}),
            };
            return Promise.reject(new ApiError(errorData.message, errorData.code || error.response.status, data, error.response.status));
          }
        }

        return Promise.reject(error);
      }
    );
  }

  setAuthToken(token: string) {
    this.authToken = token;
    localStorage.setItem('admin_token', token);
  }

  clearAuth() {
    this.authToken = null;
    localStorage.removeItem('admin_token');
  }

  initAuth() {
    const token = localStorage.getItem('admin_token');
    if (token) {
      this.authToken = token;
    }
  }

  private async request<T>(config: AxiosRequestConfig): Promise<T> {
    const response = await this.instance.request<ApiSuccessResponse<T>>(config);

    // Check if response follows the standard format
    const apiResponse = response.data as ApiSuccessResponse<T>;

    // Standard success response format: { code: 0, data: T, pagination?: ApiPagination }
    if (typeof apiResponse === 'object' && apiResponse !== null && 'code' in apiResponse) {
      // Check for error responses
      if (apiResponse.code !== 0) {
        const errorResponse = apiResponse as unknown as ApiErrorResponse;
        throw new ApiError(
          errorResponse.message || 'API Error',
          errorResponse.code,
          errorResponse.data
        );
      }

      // Return the data portion of the response
      return apiResponse.data;
    }

    // Fallback for non-standard responses
    return response.data as T;
  }

  // Method for handling paginated responses
  private async requestWithPagination<T>(config: AxiosRequestConfig): Promise<{ data: T; pagination: ApiPagination }> {
    const response = await this.instance.request<ApiSuccessResponse<T>>(config);

    const apiResponse = response.data as ApiSuccessResponse<T>;

    // Check for standard format with pagination
    if (typeof apiResponse === 'object' && apiResponse !== null && 'code' in apiResponse) {
      if (apiResponse.code !== 0) {
        const errorResponse = apiResponse as unknown as ApiErrorResponse;
        throw new ApiError(
          errorResponse.message || 'API Error',
          errorResponse.code,
          errorResponse.data
        );
      }

      return {
        data: (apiResponse.data ?? []) as T,
        pagination: apiResponse.pagination || {
          page: 1,
          pageSize: 10,
          total: 0,
          totalPages: 0
        }
      };
    }

    // Fallback
    return {
      data: response.data as T,
      pagination: {
        page: 1,
        pageSize: 10,
        total: 0,
        totalPages: 0
      }
    };
  }

  async get<T>(url: string, config?: AxiosRequestConfig) {
    return this.request<T>({
      ...config,
      method: 'GET',
      url,
    });
  }

  async post<T>(url: string, data?: any, config?: AxiosRequestConfig) {
    return this.request<T>({
      ...config,
      method: 'POST',
      url,
      data,
    });
  }

  async patch<T>(url: string, data?: any, config?: AxiosRequestConfig) {
    return this.request<T>({
      ...config,
      method: 'PATCH',
      url,
      data,
    });
  }

  async delete<T>(url: string, config?: AxiosRequestConfig) {
    return this.request<T>({
      ...config,
      method: 'DELETE',
      url,
    });
  }

  // 认证相关
  async login(credentials: { username: string; password: string; tenantCode?: string }) {
    const res = await this.request<{ token: string; user: any; permissions: string[]; expiresAt: string }>({
      method: 'POST',
      url: '/admin/login',
      data: credentials,
    });
    return expectShape(res, isRecord(res) && isNonEmptyString(res.token) && isAdminProfile(res.user) && isPermissionList(res.permissions));
  }

  // Signs in an existing admin with Google (contract §5). It never creates a workspace.
  async loginWithGoogle(idToken: string) {
    const res = await this.request<{ token: string; user: any; permissions: string[]; expiresAt: string }>({
      method: 'POST',
      url: '/admin/auth/google',
      data: { idToken },
    });
    return expectShape(res, isRecord(res) && isNonEmptyString(res.token) && isAdminProfile(res.user) && isPermissionList(res.permissions));
  }

  async registerWorkspace(data: RegisterWorkspaceRequest) {
    const res = await this.request<RegisterWorkspaceResponse>({
      method: 'POST',
      url: '/admin/register',
      data,
    });
    return expectShape(res, isRecord(res) && isNonEmptyString(res.token) && isRecord(res.tenant) && typeof res.tenant.code === 'string');
  }

  async sendEmailCode(data: { email: string; purpose: EmailCodePurpose; locale: string }) {
    const res = await this.request<SendEmailCodeResponse>({
      method: 'POST',
      url: '/api/auth/email/send-code',
      data,
    });
    return expectShape(
      res,
      isRecord(res) && res.sent === true && isPositiveNumber(res.resendAfterSeconds) && isPositiveNumber(res.expiresInSeconds),
    );
  }

  // Account email of the signed-in admin's workspace (contract §4.1 item 10).
  async getAccountEmailStatus() {
    const res = await this.request<AccountEmailStatus>({ method: 'GET', url: '/admin/auth/email/verification' });
    return expectShape(res, isAccountEmailStatus(res));
  }

  async sendAccountVerificationCode(locale: string) {
    const res = await this.request<AccountEmailStatus>({ method: 'POST', url: '/admin/auth/email/verification/send-code', data: { locale } });
    return expectShape(res, isAccountEmailStatus(res));
  }

  async confirmAccountVerification(code: string) {
    const res = await this.request<AccountEmailStatus>({ method: 'POST', url: '/admin/auth/email/verification/confirm', data: { code } });
    return expectShape(res, isAccountEmailStatus(res) && res.emailVerified === true);
  }

  // Binds an account email to a workspace that has none (#72).
  async sendAttachEmailCode(email: string, locale: string) {
    const res = await this.request<{ sent: boolean }>({ method: 'POST', url: '/admin/auth/email/attach/send-code', data: { email, locale } });
    return expectShape(res, isRecord(res) && res.sent === true);
  }

  async confirmAttachEmail(email: string, code: string) {
    const res = await this.request<AccountEmailStatus>({ method: 'POST', url: '/admin/auth/email/attach/confirm', data: { email, code } });
    return expectShape(res, isAccountEmailStatus(res) && res.emailVerified === true);
  }

  async changeMailbox(action: 'send-code' | 'confirm', data: {
    email: string;
    locale: string;
    code?: string;
    tenantId?: number;
    caseReference?: string;
  }) {
    const res = await this.request<{ stage: 'current' | 'new' | 'pending' | 'complete' }>({
      method: 'POST', url: `/admin/auth/email/transfer/${action}`, data,
    });
    const expected = action === 'confirm' ? 'complete' : data.tenantId ? 'pending' : data.code ? 'new' : 'current';
    return expectShape(res, isRecord(res) && res.stage === expected);
  }

  async resetPassword(data: { email: string; code: string; newPassword: string }) {
    const res = await this.request<{ reset: boolean }>({
      method: 'POST',
      url: '/api/auth/password/reset',
      data,
    });
    return expectShape(res, isRecord(res) && res.reset === true);
  }

  async googleSignIn(data: GoogleSignInRequest) {
    let res: GoogleSignInResponse;
    try {
      res = await this.request<GoogleSignInResponse>({
        method: 'POST',
        url: '/api/auth/google',
        data,
      });
    } catch (error) {
      // The server answers an inactive linked account with the numeric 401 envelope.
      if (error instanceof ApiError && error.status === 401 && typeof error.code === 'number') {
        throw new ApiError(error.message, 'ACCOUNT_INACTIVE', error.data, error.status);
      }
      throw error;
    }
    return expectShape(
      res,
      isRecord(res) &&
        isNonEmptyString(res.token) &&
        isRecord(res.user) &&
        typeof res.user.id === 'number' &&
        (res.tenant === undefined || res.tenant === null || isRecord(res.tenant)) &&
        (res.adminToken === undefined || res.adminToken === '' || isNonEmptyString(res.adminToken)),
    );
  }

  // Self-serve tenant billing
  async getBillingSubscription(tenantId?: number) {
    return this.request<SubscriptionSnapshot>({
      method: 'GET',
      url: '/admin/billing/subscription',
      params: tenantId ? { tenantId } : undefined,
    });
  }

  async createBillingCheckoutSession(data: CheckoutSessionRequest) {
    return this.request<{ checkoutUrl: string }>({
      method: 'POST',
      url: '/admin/billing/checkout-session',
      data,
    });
  }

  async createBillingPortalSession(returnUrl: string) {
    return this.request<{ portalUrl: string }>({
      method: 'POST',
      url: '/admin/billing/portal-session',
      data: { returnUrl },
    });
  }

  /** The Stripe page that confirms a new total of seats, after the customer saw `current`. */
  async createBillingSeatChange(seats: number, current: SeenSubscription, returnUrl: string) {
    return this.request<{ portalUrl: string }>({
      method: 'POST',
      url: '/admin/billing/seats',
      data: { seats, current, returnUrl },
    });
  }

  async logout() {
    return this.request<{ message: string }>({
      method: 'POST',
      url: '/admin/logout',
      // The session may be over already. The caller opens the login page itself.
      skipAuthRedirect: true,
    });
  }

  // token: check a session token without keeping it (the caller stores it only on success).
  async me(options: { skipAuthRedirect?: boolean; token?: string } = {}) {
    const res = await this.request<{ user: any; permissions: string[] }>({
      method: 'GET',
      url: '/admin/me',
      skipAuthRedirect: options.skipAuthRedirect,
      headers: options.token ? { Authorization: `Bearer ${options.token}` } : undefined,
    });
    return expectShape(res, isRecord(res) && isAdminProfile(res.user) && isPermissionList(res.permissions));
  }

  /**
   * The profile of the stored session, or null when that session is over. Any other problem is
   * thrown and leaves the session stored: it says nothing about the session.
   */
  async restoreSession() {
    try {
      // An ended session shows the login page at the requested address, not at /login.
      return await this.me({ skipAuthRedirect: true });
    } catch (error) {
      const { status, response } = error as { status?: number; response?: { status?: number } };
      if ((status ?? response?.status) !== 401) throw error;
      this.clearAuth();
      return null;
    }
  }

  // Admin用户管理 (管理员账户)
  async getAdminUsers(page = 1, pageSize = 20) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/admin-users',
      params: { page, pageSize },
    });
  }

  async getAdminUser(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/admin-users/${id}`,
    });
  }

  async createAdminUser(user: { tenantId?: number; username: string; email: string; password: string; displayName?: string; role?: string; isSuperAdmin?: boolean }) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/admin-users',
      data: user,
    });
  }

  async updateAdminUser(id: string, user: { tenantId?: number | null; username?: string; email?: string; password?: string; displayName?: string; role?: string; isSuperAdmin?: boolean; isActive?: boolean }) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/admin-users/${id}`,
      data: user,
    });
  }

  async deleteAdminUser(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/admin-users/${id}`,
    });
  }

  // WhatsApp用户管理
  async getUsers(page = 1, pageSize = 20, tenantId?: string, phone?: string) {
    const params: any = { page, pageSize };
    if (tenantId) {
      params.tenantId = tenantId;
    }
    if (phone?.trim()) {
      params.phone = phone.trim();
    }
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/users',
      params,
    });
  }

  async getUser(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/users/${id}`,
    });
  }

  async createUser(user: { tenantId: number; externalId: string; email: string; password: string; displayName?: string; phone?: string; role?: string; whatsappRoleId?: number | null; status?: string; locale?: string; permissions?: string; profileImage?: string }) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/users',
      data: user,
    });
  }

  async updateUser(id: string, user: { tenantId?: number; externalId?: string; email?: string; password?: string; displayName?: string; phone?: string; role?: string; whatsappRoleId?: number | null; status?: string; locale?: string; permissions?: string; profileImage?: string }) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/users/${id}`,
      data: user,
    });
  }

  async deleteUser(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/users/${id}`,
    });
  }

  // 租户管理 - 使用admin端点
  async getTenants(page = 1, pageSize = 20) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/tenants',
      params: { page, pageSize },
    });
  }

  async getTenant(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/tenants/${id}`,
    });
  }

  async updateTenant(id: string, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/tenants/${id}`,
      data,
    });
  }

  async createTenant(data: any) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/tenants',
      data,
    });
  }

  async deleteTenant(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/tenants/${id}`,
    });
  }

  // 数据统计
  async getDashboardStats() {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/dashboard',
    });
  }

  async getTenantGrowth(days = 30) {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/tenant-growth',
      params: { days },
    });
  }

  async getUserActivity(days = 7) {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/user-activity',
      params: { days },
    });
  }

  async getTopTenants(limit = 10) {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/top-tenants',
      params: { limit },
    });
  }

  async getSystemHealth() {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/system-health',
    });
  }

  async getRecentActivity(limit = 50) {
    return this.request<any>({
      method: 'GET',
      url: '/admin/analytics/recent-activity',
      params: { limit },
    });
  }

  // Admin Settings (read-only: the server exposes GET list/detail for synced extension settings)
  async getAdminSettings(page = 1, pageSize = 20, filters?: { search?: string; tenantId?: number }) {
    const params: Record<string, string | number> = { page, pageSize };
    if (filters?.search?.trim()) {
      params.search = filters.search.trim();
    }
    if (filters?.tenantId) {
      params.tenantId = filters.tenantId;
    }
    return this.requestWithPagination<AdminSetting[]>({
      method: 'GET',
      url: '/admin/settings',
      params,
    });
  }

  // 联系人管理 - 使用admin端点
  async getContacts(page = 1, pageSize = 20, tenantId?: string, search?: string, userId?: string | null) {
    const params: any = { page, pageSize };
    if (tenantId) {
      params.tenantId = tenantId;
    }
    if (search) {
      params.search = search;
    }
    if (userId) {
      params.userId = userId;
    }
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/contacts',
      params,
    });
  }

  async getContactsByWhatsAppUserPhone(phone: string, page = 1, pageSize = 20, tenantId?: string, search?: string) {
    const params: any = { phone, page, pageSize };
    if (tenantId) {
      params.tenantId = tenantId;
    }
    if (search) {
      params.search = search;
    }
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/contacts/by-whatsapp-user-phone',
      params,
    });
  }

  async getContactByChatUser(chatId: string, userId: string, tenantId?: string) {
    const params: any = { chatId, userId };
    if (tenantId) {
      params.tenantId = tenantId;
    }
    return this.request<any>({
      method: 'GET',
      url: '/admin/contacts/by-chat-user',
      params,
    });
  }

  async getContact(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/contacts/${id}`,
    });
  }

  async createContact(data: any) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/contacts',
      data,
    });
  }

  async updateContact(id: string, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/contacts/${id}`,
      data,
    });
  }

  async deleteContact(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/contacts/${id}`,
    });
  }

  // 消息管理 - Admin API
  async getMessages(page = 1, pageSize = 10, search?: string, tenantId?: string, userId?: string) {
    const params: any = { page, pageSize };
    if (search) params.search = search;
    if (tenantId) params.tenantId = tenantId;
    if (userId) params.userId = userId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/messages',
      params,
    });
  }

  async getMessage(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/messages/${id}`,
    });
  }

  async deleteMessage(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/messages/${id}`,
    });
  }

  // 活动/营销活动管理 - Admin API
  async getCampaigns(page = 1, pageSize = 10, search?: string, tenantId?: string, status?: string, userId?: string) {
    const params: any = { page, pageSize };
    if (search) params.search = search;
    if (tenantId) params.tenantId = tenantId;
    if (status) params.status = status;
    if (userId) params.userId = userId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/campaigns',
      params,
    });
  }

  async getCampaign(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/campaigns/${id}`,
    });
  }

  async deleteCampaign(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/campaigns/${id}`,
    });
  }

  // 知识库管理 - 使用admin端点
  async getKnowledgeEntries(page = 1, pageSize = 20, tenantId?: string, userId?: string) {
    const params: any = { page, pageSize };
    if (tenantId) {
      params.tenantId = tenantId;
    }
    if (userId) {
      params.userId = userId;
    }
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/knowledge',
      params,
    });
  }

  async getKnowledgeEntry(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/knowledge/${id}`,
    });
  }

  async createKnowledgeEntry(data: any) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/knowledge',
      data,
    });
  }

  async updateKnowledgeEntry(id: string, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/knowledge/${id}`,
      data,
    });
  }

  async deleteKnowledgeEntry(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/knowledge/${id}`,
    });
  }

  // 时间回复管理 - Admin API
  async getTimeBasedReplies(page = 1, pageSize = 10, search?: string, tenantId?: string, userId?: string) {
    const params: any = { page, pageSize, limit: pageSize };
    if (search) params.search = search;
    if (tenantId) params.tenantId = tenantId;
    if (userId) params.userId = userId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/time-based-replies',
      params,
    });
  }

  async getTimeBasedReply(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/time-based-replies/${id}`,
    });
  }

  async deleteTimeBasedReply(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/time-based-replies/${id}`,
    });
  }

  async getCallLogs(
    page = 1,
    pageSize = 10,
    filters?: { search?: string; tenantId?: string; userId?: string; startTimestamp?: number; endTimestamp?: number },
  ) {
    const params: any = { page, limit: pageSize };
    if (filters?.search) params.search = filters.search;
    if (filters?.tenantId) params.tenantId = filters.tenantId;
    if (filters?.userId) params.userId = filters.userId;
    if (filters?.startTimestamp) params.startTimestamp = filters.startTimestamp;
    if (filters?.endTimestamp) params.endTimestamp = filters.endTimestamp;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/call-logs',
      params,
    });
  }

  async getCallLogsByParticipants(
    page = 1,
    pageSize = 10,
    filters?: { from?: string; to?: string; tenantId?: string; userId?: string; startTimestamp?: number; endTimestamp?: number },
  ) {
    const params: any = { page, pageSize };
    if (filters?.from) params.from = filters.from;
    if (filters?.to) params.to = filters.to;
    if (filters?.tenantId) params.tenantId = filters.tenantId;
    if (filters?.userId) params.userId = filters.userId;
    if (filters?.startTimestamp) params.startTimestamp = filters.startTimestamp;
    if (filters?.endTimestamp) params.endTimestamp = filters.endTimestamp;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/call-logs/by-participants',
      params,
    });
  }

  async getCallLog(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/call-logs/${encodeURIComponent(id)}`,
    });
  }

  async deleteCallLog(id: string, tenantId: number, userId: number) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/call-logs/${encodeURIComponent(id)}`,
      params: { tenantId, userId },
    });
  }

  // 待办事项管理 - Admin API
  async getTodos(page = 1, pageSize = 10, search?: string, tenantId?: string, userId?: string) {
    const params: any = { page, pageSize, limit: pageSize };
    if (search) params.search = search;
    if (tenantId) params.tenantId = tenantId;
    if (userId) params.userId = userId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/todos',
      params,
    });
  }

  async getTodo(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/todos/${id}`,
    });
  }

  async deleteTodo(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/todos/${id}`,
    });
  }

  // 权限管理 - Admin API
  async getPermissions(page = 1, pageSize = 20, filters?: { resource?: string; search?: string }) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/permissions',
      params: { page, pageSize, ...filters },
    });
  }

  async getPermission(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/permissions/${id}`,
    });
  }

  async createPermission(data: any) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/permissions',
      data,
    });
  }

  async updatePermission(id: string, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/permissions/${id}`,
      data,
    });
  }

  async deletePermission(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/permissions/${id}`,
    });
  }

  // 角色管理 - Admin API
  async getRoles(page = 1, pageSize = 20) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/roles',
      params: { page, pageSize },
    });
  }

  async getRole(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/roles/${id}`,
    });
  }

  async createRole(data: any) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/roles',
      data,
    });
  }

  async updateRole(id: string, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/roles/${id}`,
      data,
    });
  }

  async deleteRole(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/roles/${id}`,
    });
  }


  // 动作管理 - Admin API
  async getActions(tenantId: number, page = 1, pageSize = 20) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/actions',
      params: { tenantId, page, pageSize },
    });
  }

  async getAction(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/actions/${id}`,
    });
  }

  async createAction(data: { actionId: string; name: string; action: string; icon?: string; label?: string; description?: string; priority?: number; isActive?: boolean }) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/actions',
      data,
    });
  }

  async updateAction(id: string, data: { actionId?: string; name?: string; action?: string; icon?: string; label?: string; description?: string; priority?: number; isActive?: boolean }) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/actions/${id}`,
      data,
    });
  }

  async deleteAction(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/actions/${id}`,
    });
  }

  // WhatsApp user workflow/cloud action management
  async getUserWorkflows(userId: string) {
    return this.request<any[]>({
      method: 'GET',
      url: '/admin/cloud-actions',
      params: { userId },
    });
  }

  async getUserWorkflow(userId: string, actionId: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/cloud-actions/${encodeURIComponent(actionId)}`,
      params: { userId },
    });
  }

  async createUserWorkflow(userId: string, data: { id: string; name: string; action?: string; checked?: number; icon?: string; label?: string; description?: string; priority?: number }) {
    return this.request<any>({
      method: 'POST',
      url: '/admin/cloud-actions',
      params: { userId },
      data,
    });
  }

  async updateUserWorkflow(userId: string, actionId: string, data: { name?: string; action?: string; checked?: number; icon?: string; label?: string; description?: string; priority?: number; version?: number }) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/cloud-actions/${encodeURIComponent(actionId)}`,
      params: { userId },
      data,
    });
  }

  async deleteUserWorkflow(userId: string, actionId: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/cloud-actions/${encodeURIComponent(actionId)}`,
      params: { userId },
    });
  }

  
  async getSessions(page = 1, pageSize = 20, adminUserId?: string) {
    const params: any = { page, pageSize };
    if (adminUserId) {
      params.adminUserId = adminUserId;
    }
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/sessions',
      params,
    });
  }

  async getSession(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/sessions/${id}`,
    });
  }

  async deactivateSession(id: string) {
    return this.request<{ message: string }>({
      method: 'PUT',
      url: `/admin/sessions/${id}/deactivate`,
    });
  }

  async deleteSession(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/sessions/${id}`,
    });
  }

  async cleanupExpiredSessions() {
    return this.request<{ message: string }>({
      method: 'POST',
      url: '/admin/sessions/cleanup',
    });
  }

  async deactivateUserSessions(adminUserId: string) {
    return this.request<{ message: string }>({
      method: 'PUT',
      url: `/admin/sessions/users/${adminUserId}/deactivate`,
    });
  }

  async getAPIKeys(page = 1, pageSize = 20) {
    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/api-keys',
      params: { page, pageSize },
    });
  }

  async createAPIKey(data: { tenantId?: number; name: string; permissions: string[]; expiresAt?: string }) {
    return this.request<{ apiKey: any; key: string }>({
      method: 'POST',
      url: '/admin/api-keys',
      data,
    });
  }

  async updateAPIKey(id: string, data: { name?: string; permissions?: string[]; isActive?: boolean; expiresAt?: string; clearExpiresAt?: boolean }) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/api-keys/${id}`,
      data,
    });
  }

  async deleteAPIKey(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/api-keys/${id}`,
    });
  }

  async getAdminOpenAPI() {
    return this.request<any>({
      method: 'GET',
      url: '/admin/openapi.json',
    });
  }

  // Seats. A workspace admin leaves tenantId out.
  async getSeats(tenantId?: number) {
    return this.request<SeatList>({ method: 'GET', url: '/admin/seats', params: { tenantId } });
  }

  /** Every plan can read and withdraw invitations. */
  async getSeatInvitations() {
    return this.request<SeatInvitation[]>({ method: 'GET', url: '/admin/seats/invitations' });
  }

  async updateSeat(id: number, data: { whatsappRoleId?: number | null; status?: Seat['status'] }) {
    return this.request<Seat>({ method: 'PATCH', url: `/admin/seats/${id}`, data });
  }

  async inviteToSeat(data: SeatInvite, tenantId?: number) {
    return this.request<SeatInvitation>({ method: 'POST', url: '/admin/seats/invitations', data, params: { tenantId } });
  }

  async handOverSeat(id: number, data: SeatInvite) {
    return this.request<SeatInvitation>({ method: 'POST', url: `/admin/seats/${id}/handover`, data });
  }

  async resendSeatInvitation(id: number, locale: string, tenantId?: number) {
    return this.request<SeatInvitation>({ method: 'POST', url: `/admin/seats/invitations/${id}/resend`, data: { locale }, params: { tenantId } });
  }

  async withdrawSeatInvitation(id: number, tenantId?: number) {
    return this.request<unknown>({ method: 'DELETE', url: `/admin/seats/invitations/${id}`, params: { tenantId } });
  }

  // WhatsApp Role 管理 - Admin API
  async getWhatsAppRoles(tenantId: number) {
    return this.request<{ roles: any[] }>({
      method: 'GET',
      url: '/admin/whatsapp-roles',
      params: { tenantId },
    });
  }

  async getWhatsAppRole(tenantId: number, roleId: number) {
    return this.request<{ role: any }>({
      method: 'GET',
      url: `/admin/whatsapp-roles/${roleId}`,
      params: { tenantId },
    });
  }

  async createWhatsAppRole(tenantId: number, data: { name: string; description?: string; isDefault?: boolean }) {
    return this.request<{ role: any }>({
      method: 'POST',
      url: '/admin/whatsapp-roles',
      params: { tenantId },
      data,
    });
  }

  async updateWhatsAppRole(tenantId: number, roleId: number, data: { name?: string; description?: string; isActive?: boolean; isDefault?: boolean }) {
    return this.request<{ role: any }>({
      method: 'PUT',
      url: `/admin/whatsapp-roles/${roleId}`,
      params: { tenantId },
      data,
    });
  }

  async deleteWhatsAppRole(tenantId: number, roleId: number) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/whatsapp-roles/${roleId}`,
      params: { tenantId },
    });
  }

  // WhatsApp Role Permissions
  async getRolePermissions(tenantId: number, roleId: number) {
    return this.request<{ permissions: any }>({
      method: 'GET',
      url: `/admin/whatsapp-roles/${roleId}/permissions`,
      params: { tenantId },
    });
  }

  async updateRolePermissions(tenantId: number, roleId: number, data: any) {
    return this.request<{ message: string }>({
      method: 'PUT',
      url: `/admin/whatsapp-roles/${roleId}/permissions`,
      params: { tenantId },
      data,
    });
  }

  // WhatsApp Role Actions
  async getRoleActions(tenantId: number, roleId: number) {
    return this.request<{ actions: any[] }>({
      method: 'GET',
      url: `/admin/whatsapp-roles/${roleId}/actions`,
      params: { tenantId },
    });
  }

  async updateRoleActions(tenantId: number, roleId: number, data: { actionIds: number[]; checked: number[] }) {
    return this.request<{ message: string }>({
      method: 'PUT',
      url: `/admin/whatsapp-roles/${roleId}/actions`,
      params: { tenantId },
      data,
    });
  }

  async getTenantPublicConfig(tenantId: number) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/tenant-public-configs/${tenantId}`,
    });
  }

  async getTeamActions(tenantId: number) {
    return this.request<TeamAction[]>({
      method: 'GET',
      url: '/admin/integrations/actions',
      params: { tenantId },
    });
  }

  async updateTenantPublicConfig(tenantId: number, data: any) {
    return this.request<any>({
      method: 'PUT',
      url: `/admin/tenant-public-configs/${tenantId}`,
      data,
    });
  }

  // 聊天消息管理 - Admin API
  async getChatMessages(page = 1, pageSize = 50, tenantId?: string) {
    const params: any = { page, pageSize };
    if (tenantId) params.tenantId = tenantId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/chat-messages',
      params,
    });
  }

  async getChatList(page = 1, pageSize = 50, tenantId?: string) {
    const params: any = { page, pageSize };
    if (tenantId) params.tenantId = tenantId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/chat-messages/chats',
      params,
    });
  }

  async getMessagesByChatId(chatId: string, page = 1, pageSize = 100, tenantId?: string) {
    const params: any = { page, pageSize };
    if (tenantId) params.tenantId = tenantId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: `/admin/chat-messages/chats/${chatId}`,
      params,
    });
  }

  async getMessagesByContactExternalId(userId: string, contactExternalId: string, page = 1, pageSize = 20) {
    const params = { userId, contactExternalId, page, pageSize };

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/chat-messages/contact-messages',
      params,
    });
  }

  // 自定义标签管理 - Admin API
  async getCustomTags(page = 1, pageSize = 10, search?: string, tenantId?: string, userId?: string) {
    const params: any = { page, pageSize, limit: pageSize };
    if (search) params.search = search;
    if (tenantId) params.tenantId = tenantId;
    if (userId) params.userId = userId;

    return this.requestWithPagination<any[]>({
      method: 'GET',
      url: '/admin/custom-tags',
      params,
    });
  }

  async getCustomTag(id: string) {
    return this.request<any>({
      method: 'GET',
      url: `/admin/custom-tags/${id}`,
    });
  }

  async deleteCustomTag(id: string) {
    return this.request<{ message: string }>({
      method: 'DELETE',
      url: `/admin/custom-tags/${id}`,
    });
  }

}



export const apiService = new ApiService();
export default apiService;
