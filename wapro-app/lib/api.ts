/**
 * API Client for Wapro App
 * Integrates with existing wapro-server backend
 */

declare global {
  interface Window {
    __WAPRO_RUNTIME_CONFIG__?: {
      NEXT_PUBLIC_API_URL?: string;
    };
  }
}

const getApiBaseUrl = () => {
  if (typeof window !== 'undefined' && window.__WAPRO_RUNTIME_CONFIG__ && 'NEXT_PUBLIC_API_URL' in window.__WAPRO_RUNTIME_CONFIG__) {
    return window.__WAPRO_RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL ?? '';
  }

  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
};

export interface WaproResponse<T = any> {
  code: number;
  message: string;
  data: T;
  error?: string;
  details?: string;
}

/**
 * HTTP API Client
 */
export class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private refreshing: Promise<string | null> | null = null;

  constructor(baseUrl: string = getApiBaseUrl()) {
    this.baseUrl = baseUrl;
    // Load token from localStorage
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
      const expiresAt = payload.exp * 1000; // Convert to ms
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

  /**
   * Refresh the access token using the backend refresh endpoint.
   * Deduplicates concurrent refresh calls.
   */
  private async refreshToken(): Promise<string | null> {
    // Deduplicate: if already refreshing, reuse the same promise
    if (this.refreshing) return this.refreshing;

    this.refreshing = (async () => {
      if (!this.token) return null;
      try {
        console.log('[API] Refreshing token...');
        const res = await fetch(this.buildUrl('/api/auth/refresh-token'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.token}`,
          },
        });
        const data = await res.json();
        if ((data.code === 0 || data.code === 200) && data.data?.token) {
          this.setToken(data.data.token);
          console.log('[API] Token refreshed successfully');
          return data.data.token;
        }
        console.warn('[API] Refresh failed:', data.message);
        return null;
      } catch (err) {
        console.error('[API] Refresh error:', err);
        return null;
      } finally {
        this.refreshing = null;
      }
    })();

    return this.refreshing;
  }

  /**
   * Ensure chatId is not URL-encoded
   * Converts %40 back to @ symbol
   */
  private normalizeChatId(chatId: string): string {
    if (!chatId) return chatId;
    // Decode URL-encoded characters (e.g., %40 → @)
    try {
      return decodeURIComponent(chatId);
    } catch (e) {
      // If decoding fails, return original
      return chatId;
    }
  }

  private buildUrl(endpoint: string): string {
    const baseUrl = this.baseUrl.replace(/\/+$/, '');
    return baseUrl ? `${baseUrl}${endpoint}` : endpoint;
  }

  setToken(token: string) {
    this.token = token;
    if (typeof window !== 'undefined') {
      localStorage.setItem('wapro_token', token);
      // Extract userId from JWT token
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

  clearToken() {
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

    // Proactive refresh: if token is nearing expiry (within 24h), refresh BEFORE the request
    // This is critical because the backend refresh endpoint requires a VALID (non-expired) token
    if (this.token && this.isTokenExpiring() && !this.isTokenExpired()) {
      console.log('[API] Token nearing expiry, proactively refreshing...');
      const newToken = await this.refreshToken();
      if (newToken) {
        headers['Authorization'] = `Bearer ${newToken}`;
      } else {
        // Refresh failed but token still valid — use current token and let request proceed
        headers['Authorization'] = `Bearer ${this.token}`;
      }
    } else if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    let response = await fetch(url, { ...options, headers });
    let data = await response.json();

    // Reactive fallback: if server still rejects token, try one more refresh
    if ((data.message === 'error.auth.invalidToken' || data.code === 401) && this.token) {
      console.log('[API] Server rejected token, attempting reactive refresh...');
      const newToken = await this.refreshToken();
      if (newToken) {
        headers['Authorization'] = `Bearer ${newToken}`;
        response = await fetch(url, { ...options, headers });
        data = await response.json();
      } else {
        // Refresh failed — clear token but do NOT redirect here.
        // Let the page-level auth guard handle navigation to avoid redirect loops.
        console.warn('[API] Token refresh failed, clearing token');
        this.clearToken();
        throw new Error('Session expired. Please log in again.');
      }
    }

    // Handle WebSocket connection errors
    if (data.error === 'EXTENSION_NOT_CONNECTED') {
      console.error('[API] WhatsApp extension not connected');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wapro-extension-disconnected'));
      }
      throw new Error('WhatsApp extension is not connected. Please ensure the extension is active and refresh the page.');
    }

    if (data.code !== 0 && data.code !== 200) {
      console.error('[API] Request failed:', data);
      throw new Error(data.details || data.message || 'Request failed');
    }

    return data;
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
   * Based on docs/wa-cmd/contact-list.md
   * Note: contact.list does not require params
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
   * Based on docs/wa-cmd/getMessages.md
   */
  async getChatMessages(chatId: string, count: number = 20, messageId?: string, direction?: 'before' | 'after'): Promise<WaproResponse<any[]>> {
    // Ensure chatId is not URL-encoded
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

    // Log request details for debugging
    console.log('[getChatMessages] Original chatId:', chatId);
    console.log('[getChatMessages] Normalized chatId:', normalizedChatId);
    console.log('[getChatMessages] Load more:', !!messageId, 'Direction:', direction || 'none');

    return this.request('/api/ws/whatsapp-command', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });
  }

  /**
   * Get recent device call logs for reconciling call messages whose final outcome
   * may arrive after the chat message was initially created.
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
   * Based on docs/wa-cmd/sendMessage.md
   */
  async sendTextMessage(chatId: string, text: string): Promise<WaproResponse<any>> {
    // Ensure chatId is not URL-encoded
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
   * File is sent as base64 data URL to the extension
   */
  async sendFileMessage(chatId: string, file: File, caption?: string): Promise<WaproResponse<any>> {
    const normalizedChatId = this.normalizeChatId(chatId);

    // Read file as base64 data URL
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
   * Calls message.getMedia via WebSocket command
   * Uses MediaCacheService with R2 caching
   *
   * @param message - Message object or messageId string
   * @param options - Download options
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
    // Get userId from localStorage (extracted from JWT token)
    if (typeof window !== 'undefined') {
      const userId = localStorage.getItem('wapro_user_id');
      if (userId) {
        return userId;
      }
    }
    // Fallback: try to extract from current token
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
    return 'default_user';
  }
}

export const apiClient = new ApiClient();
