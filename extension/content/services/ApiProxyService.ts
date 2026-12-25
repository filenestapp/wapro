// API Proxy - Forwards API requests to iframe for authenticated requests
import { MD5 } from "crypto-js";
import { debugLogger } from '../utils/debug';
import { PostMessage, uploadMetadata } from "../../src/types/whatsapp";
import { groupsOfMessage } from "../../src/utils/groupIds";
import { Singleton } from "../utils/Singleton";
import { makeMessageRequestId } from "../utils/utils";
import { MainUI } from "./ui/MainUI";

const PANEL_ANSWER_WAIT_MS = 3_000;

export interface ApiProxyConfig {
  timeout?: number;
}

// Match apiClient's ApiResponse interface
export class AccessPromptShown extends Error {}

export interface ApiProxyResponse<T = any> {
  accessPromptShown?: boolean;
  code: number;
  message?: string;
  data?: T;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timeoutId: number;
}

function sanitizeApiEndpoint(endpoint: string): string {
  return endpoint.split(/[?#]/, 1)[0].slice(0, 512);
}

export class ApiProxyService extends Singleton<ApiProxyService> {
  private config: ApiProxyConfig;
  private pendingRequests: Map<string, PendingRequest> = new Map();
  private iframe: HTMLIFrameElement | null = null;
  private mainUI: MainUI | null = null;
  private readonly boundHandleMessage = (event: MessageEvent) => this.handleMessage(event);

  constructor(config: ApiProxyConfig = {}) {
    super();
    this.config = {
      timeout: 300000, // 300 seconds default
      ...config,
    };
    debugLogger.log('ApiProxyService initialized with config:', this.config);
    // debugLogger.trace('Stack trace:')
    // Listen for responses from iframe
    window.addEventListener('message', this.boundHandleMessage);
  }

  public cleanup(): void {
    window.removeEventListener('message', this.boundHandleMessage);
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timeoutId);
      pending.reject(new Error('ApiProxyService cleanup'));
    }
    this.pendingRequests.clear();
    this.iframe = null;
    this.mainUI = null;
  }

  /**
   * Set the iframe reference for communication
   */
  setIframe(iframe: HTMLIFrameElement | null): ApiProxyService {
    this.iframe = iframe;
    debugLogger.log('ApiProxyService setIframe', this.iframe);
    return this;
  }

  setMainUI(mainUI: MainUI): ApiProxyService {
    this.mainUI = mainUI;
    debugLogger.log('ApiProxyService setMainUI', this.mainUI);
    return this;
  }

  /**
   * Check if iframe is available for communication
   */
  isIframeReady(): boolean {
    debugLogger.log('Checking iframe ready:', this.mainUI, this.mainUI?.iframe, this.iframe, this.iframe?.contentWindow);
    debugLogger.log('Checking iframe from mainUI:', MainUI.getInstance(), MainUI.getInstance().iframe, MainUI.getInstance().iframe?.contentWindow);
    return this.isDesktopRuntime() || !!(this.iframe && this.iframe.contentWindow);
  }

  /**
   * Handle messages from iframe
   */
  private handleMessage(event: MessageEvent): void {
    // Only handle messages from our iframe
    if (!this.iframe && this.mainUI?.iframe) {
      this.setIframe(this.mainUI?.iframe);
    }
    const isDesktopPanelMessage =
      this.isDesktopRuntime() && event.source === window;
    const isIframeMessage =
      this.iframe && event.source === this.iframe.contentWindow;
    if (!isDesktopPanelMessage && !isIframeMessage) {
      return;
    }

    const message = event.data as PostMessage;

    switch (message.type) {
      case 'API_RESPONSE':
      case 'TRANSLATED_KNOWLEDGE_RESPONSE':
      case 'LIST_ACTIONS_RESPONSE':
      case 'MESSAGE_FORWARD_RULES_RESPONSE':
        this.handleResponse(message);
        break;
      default:
      // debugLogger.log('Unknown message type:', message.type);
    }
    return
  }

  /**
   * Handle API response from iframe
   */
  private handleResponse(message: PostMessage): void {
    const { requestId } = message;

    if (!requestId) {
      debugLogger.error('API_RESPONSE missing requestId');
      return;
    }

    const pending = this.pendingRequests.get(requestId);
    if (!pending) {
      debugLogger.warn('No pending request found for requestId:', requestId);
      return;
    }

    // Clear timeout
    clearTimeout(pending.timeoutId);
    this.pendingRequests.delete(requestId);

    pending.resolve(message);
  }

  /**
   * Send request to iframe with optional transferables for zero-copy transfer
   */
  public async sendToIframe(message: PostMessage, transferables?: Transferable[]): Promise<PostMessage> {
    if (!this.iframe && this.mainUI?.iframe) {
      this.setIframe(this.mainUI?.iframe);
    }
    const desktop = this.isDesktopRuntime();
    const target = desktop ? window : this.iframe?.contentWindow;
    if (!target) throw new Error('Iframe not available for API proxy');

    message = makeMessageRequestId(message);
    // Only set response to 'API_RESPONSE' if not already set
    if (!message.response) {
      message.response = 'API_RESPONSE';
    }

    // Use transferables for zero-copy transfer if provided
    if (desktop) {
      window.postMessage(
        {
          channel: 'WA_PRO_DESKTOP_BRIDGE',
          type: 'PANEL_MESSAGE',
          message,
        },
        window.location.origin
      );
    } else if (transferables && transferables.length > 0) {
      target.postMessage(message, '*', transferables);
    } else {
      target.postMessage(message, '*');
    }

    const requestId = message.requestId!;
    return new Promise((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          reject(new Error('sendToIframe response timeout'));
        }
      }, this.config.timeout);

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timeoutId,
      });
    });
  }

  private isDesktopRuntime(): boolean {
    return document.documentElement.dataset.waProDesktop === 'true';
  }

  /**
   * Serialize FormData to a transferable object
   * Returns both the serialized data and ArrayBuffers for zero-copy transfer
   */
  private async serializeFormData(formData: FormData): Promise<{
    data: {
      _type: 'FormData';
      entries: Array<{ key: string; value: string | { name: string; type: string; data: ArrayBuffer } }>;
    };
    transferables: ArrayBuffer[];
  }> {
    const entries: Array<{ key: string; value: any }> = [];
    const transferables: ArrayBuffer[] = [];

    for (const [key, value] of formData.entries()) {
      if (value instanceof File) {
        // Convert File/Blob to ArrayBuffer for transfer
        const arrayBuffer = await value.arrayBuffer();
        entries.push({
          key,
          value: {
            name: value instanceof File ? value.name : 'blob',
            type: value.type || 'application/octet-stream',
            data: arrayBuffer,
          },
        });
        // Collect ArrayBuffers for zero-copy transfer
        transferables.push(arrayBuffer);
      } else {
        // String value
        entries.push({ key, value: String(value) });
      }
    }

    return {
      data: {
        _type: 'FormData',
        entries,
      },
      transferables,
    };
  }

  /**
   * Make an API request via iframe
   */
  async request<T = any>(
    endpoint: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: any;
      headers?: Record<string, string>;
    } = {}
  ): Promise<ApiProxyResponse<T>> {
    const requestId = `api_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
    const method = options.method || 'GET';
    const safeEndpoint = sanitizeApiEndpoint(endpoint);
    const startedAt = Date.now();

    debugLogger.log(`[API Proxy] ${requestId} -> ${method} ${safeEndpoint}`);

    let bodyToSend = options.body;
    let transferables: ArrayBuffer[] | undefined;

    // Check if body is FormData - serialize it for postMessage with transferables
    if (options.body instanceof FormData) {
      debugLogger.log('Serializing FormData for postMessage with transferables');
      const serialized = await this.serializeFormData(options.body);
      bodyToSend = serialized.data;
      transferables = serialized.transferables;
      debugLogger.log('Serialized FormData with', transferables.length, 'transferable ArrayBuffers');
    }

    try {
      const response = await this.sendToIframe({
        type: 'API_REQUEST',
        requestId,
        payload: {
          endpoint,
          method,
          body: bodyToSend,
          headers: options.headers,
        },
      }, transferables);

      const apiResponse = response.payload as ApiProxyResponse<T>;
      if (apiResponse.code === 0) {
        debugLogger.log(`[API Proxy] ${requestId} <- ${method} ${safeEndpoint}`, {
          code: apiResponse.code,
          durationMs: Math.max(0, Date.now() - startedAt),
        });
        return apiResponse;
      }

      if (apiResponse.accessPromptShown) throw new AccessPromptShown('Access prompt shown');
      throw new Error(apiResponse.code + ' : ' + apiResponse.message);
    } catch (error) {
      debugLogger.warn(`[API Proxy] ${requestId} !! ${method} ${safeEndpoint}`, {
        durationMs: Math.max(0, Date.now() - startedAt),
        error: error instanceof Error
          ? { name: error.name, message: error.message.slice(0, 300) }
          : { name: 'Error', message: String(error).slice(0, 300) },
      });
      throw error;
    }
  }

  /**
   * Make a POST request
   */
  async post<T = any>(endpoint: string, data?: any): Promise<ApiProxyResponse<T>> {
    return this.request<T>(endpoint, {
      method: 'POST',
      body: data,
    });
  }

  /**
   * Make a GET request
   */
  async get<T = any>(endpoint: string, params?: Record<string, any>): Promise<ApiProxyResponse<T>> {
    let url = endpoint;

    if (params) {
      const searchParams = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value));
        }
      });
      url += `?${searchParams.toString()}`;
    }

    return this.request<T>(url, {
      method: 'GET',
    });
  }

  /**
   * Update API configuration
   */
  updateConfig(newConfig: Partial<ApiProxyConfig>): void {
    this.config = { ...this.config, ...newConfig };
  }

  /**
   * Whether the file of a message may be uploaded as far as groups are concerned. Asked before the file is fetched. The
   * panel checks it again when the file arrives there. Without an answer the file stays here.
   */
  async mayUploadFile(message: { chatId?: string; messageId?: string; timestamp?: number }): Promise<boolean> {
    if (groupsOfMessage(message.chatId, message.messageId).length === 0) return true;
    let timer: number | undefined;
    try {
      const answer = await Promise.race([
        this.sendToIframe({ type: 'MAY_UPLOAD_FILE_REQUEST', payload: message }),
        new Promise<null>(resolve => { timer = window.setTimeout(resolve, PANEL_ANSWER_WAIT_MS, null); }),
      ]);
      return answer?.payload?.allowed === true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async updateToR2(metadata: uploadMetadata, mediaData: any): Promise<string> {
    const mimeType = metadata.mimetype;
    const messageId = metadata.messageId;
    const type = metadata.type;
    const originalName = metadata.filehash || `${type}_${messageId}`;
    const filename = MD5(originalName).toString();
    const folder = 'whatsapp-media';

    let blob: Blob | null = null;
    let formData: FormData | null = null;
    let blobUrlToRevoke: string | null = null;
    try {
      // Convert media data to blob
      if (mediaData instanceof Blob) {
        blob = mediaData;
      } else if (typeof mediaData === 'string') {
        // Check if it's a Blob URL (starts with blob:)
        if (mediaData.startsWith('blob:')) {
          blobUrlToRevoke = mediaData;
          debugLogger.log('Fetching blob from Blob URL:', mediaData);
          try {
            // Fetch the blob data from the Blob URL
            const response = await fetch(mediaData);
            blob = await response.blob();
            debugLogger.log('Successfully fetched blob from URL, size:', blob.size);
          } catch (error) {
            debugLogger.error('Failed to fetch blob from URL:', error);
            throw new Error(`Failed to fetch blob from URL: ${error}`);
          }
        } else {
          // It's base64 string, convert to blob
          const base64Data = mediaData.split(',')[1] || mediaData;
          const byteCharacters = atob(base64Data);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          blob = new Blob([byteArray], { type: mimeType || this.getMimeType(type) });
        }
      } else {
        const jsonData = JSON.stringify(mediaData);
        debugLogger.warn('Unknown media data format', jsonData);
        blob = new Blob([jsonData]);
      }

      // Create FormData for upload
      formData = new FormData();
      formData.append('file', blob, filename);
      formData.append('folder', folder);
      formData.append('metadata', JSON.stringify(metadata));

      // Upload to S3 via API proxy
      debugLogger.log('Uploading media to S3...');

      // Check if iframe is available before making API request
      if (!this.isIframeReady()) {
        debugLogger.warn('Iframe not available for media upload, skipping upload');
        return '';
      }

      const response = await this.request<{
        fileKey: string;
        fileName: string;
        fileUrl: string;
        fileSize: number;
      }>('/upload', {
        method: 'POST',
        body: formData,
      });

      debugLogger.log('Media uploaded successfully:', response);

      if (response.data?.fileUrl) {
        return response.data.fileUrl; // Store S3 URL in body
      }
      return '';
    } finally {
      if (blobUrlToRevoke) {
        URL.revokeObjectURL(blobUrlToRevoke);
        debugLogger.log('Revoked Blob URL:', blobUrlToRevoke);
      }
      formData = null;
      blob = null;
    }
  }
  getMimeType(type: string): string {
    switch (type) {
      case 'image':
        return 'image/jpeg';
      case 'video':
        return 'video/mp4';
      case 'audio':
        return 'audio/mpeg';
      case 'document':
        return 'application/pdf';
      case 'ptt':
        return 'audio/ogg';
      case 'sticker':
        return 'image/webp';
      default:
        return 'application/octet-stream';
    }
  }
}
