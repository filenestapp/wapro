/**
 * WebSocket Service for real-time communication with server
 *
 * Action format: "METHOD:path"
 * Examples:
 * - "GET:/user/contacts" - List contacts
 * - "POST:/user/campaigns" - Create campaign
 * - "GET:/user/campaigns/:id" - Get specific campaign
 */

import debugLogger from "../utils/debug";
import { getApiBaseUrl } from "../config/apiConfig";
import { mayUseCloud } from "./access";
import { apiClient } from "./apiClient";

interface WebSocketMessage {
  id?: string;
  action: string;
  method?: string;
  params?: Record<string, any>;
  pathParams?: Record<string, string>;
  data?: any;
  error?: string;
  success?: boolean;
  type?: 'request' | 'response' | 'event';
  metadata?: {
    cancellableOnReconnect?: boolean;
    requestPath?: string;
  };
}

type WebSocketMessageHandler = (message: WebSocketMessage) => void;
type WebSocketEventHandler = (event: string, data: any) => void;
type WebSocketCloseHandler = () => void;

interface EventConfig {
  name: string;
  description?: string;
  handler: WebSocketEventHandler;
  enabled?: boolean;
}

/** The server has processed the request, unlike after a timeout or a lost connection. */
const answeredWithError = (message: WebSocketMessage) =>
  Object.assign(new Error(message.error || 'Request failed'), { answered: true });

class WebSocketService {
  private ws: WebSocket | null = null;
  private url: string = '';
  private token: string | null = null;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 5;
  private reconnectDelay: number = 3000; // 3 seconds
  private reconnectTimeoutId: NodeJS.Timeout | null = null;
  private connectionGeneration = 0;
  private connectionPromise: Promise<void> | null = null;
  private rejectConnection: ((error: Error) => void) | null = null;
  private isManualClose: boolean = false;

  private messageHandlers: Map<string, WebSocketMessageHandler[]> = new Map();
  private eventHandlers: Map<string, WebSocketEventHandler[]> = new Map();
  private closeHandlers: WebSocketCloseHandler[] = [];
  private pendingRequests: Map<string, {
    resolve: (value: WebSocketMessage) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
    action: string;
    startedAt: number;
    metadata?: {
      cancellableOnReconnect?: boolean;
      requestPath?: string;
    };
  }> = new Map();

  private requestIdCounter: number = 0;

  /**
   * Connect to WebSocket server with authentication token
   */
  connect(token: string, forceReconnect = false): Promise<void> {
    if (!forceReconnect && this.ws && this.token === token) {
      if (this.ws.readyState === WebSocket.OPEN) {
        return Promise.resolve();
      }
      if (this.ws.readyState === WebSocket.CONNECTING && this.connectionPromise) {
        return this.connectionPromise;
      }
    }

    if (this.ws || this.reconnectTimeoutId) {
      this.disconnect();
    }

    this.token = token;
    this.isManualClose = false;
    const generation = ++this.connectionGeneration;
    const apiUrl = getApiBaseUrl();
    const url = new URL(apiUrl);
    const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = `${wsProtocol}//${url.host}/api/ws`;

    debugLogger.log('[WebSocket] ===== CONNECT START =====');
    debugLogger.log('[WebSocket] Token provided:', token ? 'Yes (length=' + token.length + ')' : 'No');
    debugLogger.log('[WebSocket] Connecting to:', this.url);

    let resolveConnection!: () => void;
    let rejectConnection!: (error: Error) => void;
    const connectionPromise = new Promise<void>((resolve, reject) => {
      resolveConnection = resolve;
      rejectConnection = reject;
    });
    this.connectionPromise = connectionPromise;
    this.rejectConnection = rejectConnection;

    try {
      // Browser WebSocket API doesn't support custom headers, so pass the token as a query parameter.
      const wsUrlWithToken = `${this.url}?token=${encodeURIComponent(token)}`;
      const socket = new WebSocket(wsUrlWithToken);
      this.ws = socket;

      socket.onopen = async () => {
        if (this.connectionGeneration !== generation || this.ws !== socket) {
          return;
        }

        debugLogger.log('[WebSocket] Connected successfully');
        this.reconnectAttempts = 0;

        try {
          await this.fetchPendingMessages();
          if (this.connectionGeneration !== generation || this.ws !== socket) {
            return;
          }
          this.connectionPromise = null;
          this.rejectConnection = null;
          resolveConnection();
        } catch (error) {
          this.connectionPromise = null;
          this.rejectConnection = null;
          rejectConnection(error instanceof Error ? error : new Error(String(error)));
        }
      };

      socket.onmessage = (event) => {
        if (this.connectionGeneration !== generation || this.ws !== socket) {
          return;
        }
        debugLogger.log('[WebSocket] Message received, size:', event.data.length);
        try {
          this.handleMessage(event.data);
        } catch (error) {
          debugLogger.error('[WebSocket] Error handling message:', error);
        }
      };

      socket.onerror = () => {
        if (this.connectionGeneration !== generation || this.ws !== socket) {
          return;
        }
        debugLogger.error('[WebSocket] ===== CONNECTION ERROR =====');
        // Not the event itself: its target holds the URL with the sign-in token.
        debugLogger.error('[WebSocket] ReadyState:', socket.readyState);
        debugLogger.error('[WebSocket] URL:', this.url);
        this.connectionPromise = null;
        this.rejectConnection = null;
        rejectConnection(new Error('WebSocket connection failed'));
      };

      socket.onclose = (event) => {
        if (this.connectionGeneration !== generation || this.ws !== socket) {
          return;
        }
        this.ws = null;
        if (this.rejectConnection) {
          this.connectionPromise = null;
          this.rejectConnection = null;
          rejectConnection(new Error('WebSocket closed before connecting'));
        }

        debugLogger.log('[WebSocket] ===== CONNECTION CLOSED =====');
        debugLogger.log('[WebSocket] Close code:', event.code);
        debugLogger.log('[WebSocket] Close reason:', event.reason);
        debugLogger.log('[WebSocket] Was clean:', event.wasClean);
        debugLogger.log('[WebSocket] Reconnect attempts:', this.reconnectAttempts);
        debugLogger.log('[WebSocket] Max reconnect attempts:', this.maxReconnectAttempts);
        debugLogger.log('[WebSocket] Is manual close:', this.isManualClose);

        if (!this.isManualClose) {
          this.cancelCancellableRequests();
        }

        this.closeHandlers.forEach(handler => handler());

        if (!this.isManualClose && this.reconnectAttempts < this.maxReconnectAttempts) {
          this.scheduleReconnect();
        }
      };
    } catch (error) {
      this.connectionPromise = null;
      this.rejectConnection = null;
      this.ws = null;
      rejectConnection(error instanceof Error ? error : new Error(String(error)));
    }

    return connectionPromise;
  }

  /** For the next connection. The open one goes on. */
  renewToken(token: string): void {
    if (this.token) this.token = token;
  }

  /**
   * Disconnect from WebSocket server
   */
  disconnect(): void {
    this.isManualClose = true;
    this.token = null;
    this.connectionGeneration += 1;

    // Clear reconnect timeout
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }

    // Close WebSocket connection
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.close();
    }

    if (this.rejectConnection) {
      this.connectionPromise = null;
      this.rejectConnection(new Error('WebSocket disconnected'));
      this.rejectConnection = null;
    }

    // Clear all pending requests
    this.pendingRequests.forEach(({ reject, timeout }) => {
      clearTimeout(timeout);
      reject(new Error('WebSocket disconnected'));
    });
    this.pendingRequests.clear();
  }

  /**
   * Check if WebSocket is connected
   */
  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /**
   * Send a request and wait for response
   */
  async request<T = any>(
    action: string,
    params?: Record<string, any>,
    pathParams?: Record<string, string>,
    timeout: number = 310000, // 5 minutes for AI generation
    metadata?: {
      cancellableOnReconnect?: boolean;
      requestPath?: string;
    }
  ): Promise<T> {
    if (!this.isConnected()) {
      throw Object.assign(new Error('WebSocket is not connected'), { notSent: true });
    }

    const requestId = this.generateRequestId();
    const startedAt = Date.now();
    debugLogger.log(`[WebSocket] ${requestId} -> ${action}`, {
      timeoutMs: timeout,
    });

    return new Promise<T>((resolve, reject) => {
      // Set up timeout
      const timeoutId = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        debugLogger.warn(`[WebSocket] ${requestId} !! ${action}`, {
          reason: 'timeout',
          durationMs: Math.max(0, Date.now() - startedAt),
        });
        reject(new Error(`Request timeout: ${action}`));
      }, timeout);

      // Store pending request with metadata
      this.pendingRequests.set(requestId, {
        resolve: resolve as any,
        reject,
        timeout: timeoutId,
        action,
        startedAt,
        metadata
      });

      // Send request with metadata
      const message: WebSocketMessage = {
        id: requestId,
        action,
        params,
        pathParams,
        type: 'request',
        metadata
      };

      const failure = this.send(message);
      if (failure) {
        clearTimeout(timeoutId);
        this.pendingRequests.delete(requestId);
        reject(Object.assign(new Error(failure), { notSent: true }));
      }
    });
  }

  /**
   * Send a message without waiting for response. Returns why it was not sent, if so.
   */
  send(message: WebSocketMessage): string | undefined {
    if (!this.isConnected()) {
      debugLogger.warn('[WebSocket] Cannot send message: not connected');
      return 'WebSocket is not connected';
    }

    try {
      const payload = JSON.stringify(message);
      const payloadSize = payload.length;

      debugLogger.log('[WebSocket] Sending frame', {
        id: message.id,
        action: message.action,
        sizeBytes: payloadSize,
      });

      // CRITICAL: Check if payload is too large for WebSocket
      // Typical WebSocket frame size limit is 1MB-16MB depending on server
      if (payloadSize > 1024 * 1024) { // 1MB warning threshold
        debugLogger.warn('[WebSocket] Large message detected:', payloadSize, 'bytes');
        debugLogger.warn('[WebSocket] Action:', message.action, '| ID:', message.id);
      }

      // Safe limit: 8MB (most servers)
      if (payloadSize > 8 * 1024 * 1024) {
        debugLogger.error('[WebSocket] Message too large, rejecting:', payloadSize, 'bytes');
        if (message.type === 'request') return 'The request is too large for the WebSocket';
        // Send error response instead of crashing
        const errorMsg: WebSocketMessage = {
          id: message.id,
          type: 'response',
          action: message.action,
          success: false,
          data: null,
          error: `Response too large: ${Math.round(payloadSize / 1024 / 1024)}MB`
        };
        this.ws!.send(JSON.stringify(errorMsg));
        return;
      }

      this.ws!.send(payload);

      debugLogger.log('[WebSocket] Frame sent', {
        id: message.id,
        action: message.action,
      });
    } catch (error) {
      debugLogger.error('[WebSocket] Failed to send message:', error);
      return 'The WebSocket message could not be sent';
    }
  }

  /**
   * Register a handler for specific action responses
   */
  on(action: string, handler: WebSocketMessageHandler): void {
    if (!this.messageHandlers.has(action)) {
      this.messageHandlers.set(action, []);
    }
    this.messageHandlers.get(action)!.push(handler);
  }

  /**
   * Unregister a handler for specific action
   */
  off(action: string, handler: WebSocketMessageHandler): void {
    const handlers = this.messageHandlers.get(action);
    if (handlers) {
      const index = handlers.indexOf(handler);
      if (index > -1) {
        handlers.splice(index, 1);
      }
    }
  }

  /**
   * Register an event handler
   */
  onEvent(event: string, handler: WebSocketEventHandler): void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, []);
    }
    this.eventHandlers.get(event)!.push(handler);
  }

  /**
   * Unregister an event handler
   */
  offEvent(event: string, handler: WebSocketEventHandler): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      const index = handlers.indexOf(handler);
      if (index > -1) {
        handlers.splice(index, 1);
      }
    }
  }

  /**
   * Register a close handler
   */
  onClose(handler: WebSocketCloseHandler): void {
    this.closeHandlers.push(handler);
  }

  /**
   * Unregister a close handler
   */
  offClose(handler: WebSocketCloseHandler): void {
    const index = this.closeHandlers.indexOf(handler);
    if (index > -1) {
      this.closeHandlers.splice(index, 1);
    }
  }

  /**
   * Register an event with configuration
   * Allows for structured event registration with metadata
   */
  registerEvent(config: EventConfig): void {
    if (config.enabled !== false) {
      this.onEvent(config.name, config.handler);
      debugLogger.log(`[WebSocket] Event registered: ${config.name}${config.description ? ` - ${config.description}` : ''}`);
    } else {
      debugLogger.log(`[WebSocket] Event disabled: ${config.name}`);
    }
  }

  /**
   * Register multiple events at once
   */
  registerEvents(configs: EventConfig[]): void {
    configs.forEach(config => this.registerEvent(config));
  }

  /**
   * Handle incoming message
   */
  private handleMessage(data: string): void {
    try {
      // Try to parse as single JSON object first
      const message: WebSocketMessage = JSON.parse(data);
      this.processMessage(message);
    } catch (error) {
      // If single parse fails, try to handle multiple concatenated JSON objects
      debugLogger.warn('[WebSocket] Failed to parse as a single JSON message', {
        sizeBytes: data.length,
      });
      try {
        const messages = this.parseMultipleMessages(data);
        if (messages.length > 0) {
          debugLogger.log(`[WebSocket] Successfully parsed ${messages.length} messages`);
          messages.forEach(msg => this.processMessage(msg));
        } else {
          debugLogger.error('[WebSocket] Failed to parse message:', error);
        }
      } catch (e) {
        debugLogger.error('[WebSocket] Failed to parse message:', error);
      }
    }
  }

  /**
   * Parse multiple concatenated JSON objects
   */
  private parseMultipleMessages(data: string): WebSocketMessage[] {
    const messages: WebSocketMessage[] = [];
    let depth = 0;
    let start = 0;
    let inString = false;
    let escapeNext = false;

    for (let i = 0; i < data.length; i++) {
      const char = data[i];

      if (escapeNext) {
        escapeNext = false;
        continue;
      }

      if (char === '\\') {
        escapeNext = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        continue;
      }

      if (!inString) {
        if (char === '{') {
          if (depth === 0) {
            start = i;
          }
          depth++;
        } else if (char === '}') {
          depth--;
          if (depth === 0) {
            try {
              const jsonStr = data.substring(start, i + 1);
              const message = JSON.parse(jsonStr);
              messages.push(message);
            } catch (e) {
              debugLogger.error('[WebSocket] Failed to parse individual message:', e);
            }
          }
        }
      }
    }

    return messages;
  }

  /**
   * Process a single parsed message
   */
  private processMessage(message: WebSocketMessage): void {
    // Handle response to a pending request
    if (message.id && this.pendingRequests.has(message.id)) {
      const {
        resolve,
        reject,
        timeout,
        action,
        startedAt,
      } = this.pendingRequests.get(message.id)!;
      clearTimeout(timeout);
      this.pendingRequests.delete(message.id);

      if (message.success) {
        debugLogger.log(`[WebSocket] ${message.id} <- ${action}`, {
          success: true,
          durationMs: Math.max(0, Date.now() - startedAt),
        });
        resolve(message);
      } else {
        debugLogger.warn(`[WebSocket] ${message.id} !! ${action}`, {
          success: false,
          durationMs: Math.max(0, Date.now() - startedAt),
          error: (message.error || 'Request failed').slice(0, 300),
        });
        reject(answeredWithError(message));
      }
      return;
    }

    // Handle event messages
    if (message.type === 'event') {
      this.handleEvent(message);
      return;
    }

    // Handle response messages
    if (message.type === 'response') {
      const handlers = this.messageHandlers.get(message.action);
      if (handlers) {
        handlers.forEach(handler => {
          try {
            handler(message);
          } catch (error) {
            debugLogger.error('[WebSocket] Message handler error:', error);
          }
        });
      }
    }
  }

  /**
   * Handle event messages
   * Extracted for easy extension of event processing logic
   */
  private handleEvent(message: WebSocketMessage): void {
    if (!mayUseCloud()) return;
    const handlers = this.eventHandlers.get(message.action);
    if (handlers) {
      handlers.forEach(handler => {
        try {
          handler(message.action, message.data);
        } catch (error) {
          debugLogger.error('[WebSocket] Event handler error:', error);
        }
      });
    }
  }

  /**
   * Schedule reconnection attempt
   */
  private scheduleReconnect(): void {
    if (this.reconnectTimeoutId) {
      return; // Already scheduled
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1); // Exponential backoff

    debugLogger.log(`[WebSocket] Scheduling reconnect attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${delay}ms`);

    this.reconnectTimeoutId = setTimeout(() => {
      this.reconnectTimeoutId = null;

      if (this.token) {
        this.connect(this.token).catch((error) => {
          debugLogger.error('[WebSocket] Reconnect failed:', error);
        });
      }
    }, delay);
  }

  /**
   * Cancel requests marked as cancellable on reconnect
   * This allows them to fallback to HTTP
   */
  private cancelCancellableRequests(): void {
    let cancelledCount = 0;

    this.pendingRequests.forEach(({ reject, timeout, metadata }, requestId) => {
      if (metadata?.cancellableOnReconnect) {
        clearTimeout(timeout);
        this.pendingRequests.delete(requestId);

        // Reject with a specific error that can be caught for fallback
        const error = new Error('WebSocket reconnecting - request cancelled for HTTP fallback');
        (error as any).code = 'WEBSOCKET_RECONNECTING';
        (error as any).requestPath = metadata.requestPath;
        reject(error);

        cancelledCount++;
        debugLogger.log(`[WebSocket] Cancelled cancellable request ${requestId} for ${metadata.requestPath}`);
      }
    });

    if (cancelledCount > 0) {
      debugLogger.log(`[WebSocket] Cancelled ${cancelledCount} request(s) for HTTP fallback`);
    }
  }

  /**
   * Generate unique request ID
   */
  private generateRequestId(): string {
    return `req_${Date.now()}_${++this.requestIdCounter}`;
  }

  /**
   * Fetch pending messages from previous session
   * Called automatically on reconnection
   */
  private async fetchPendingMessages(): Promise<void> {
    try {
      // Use apiClient with skipWebSocket to force HTTP request
      const response = await apiClient.request<{ messages: WebSocketMessage[] }>(
        '/ws/pending',
        {
          method: 'GET',
          skipWebSocket: true, // Force HTTP to avoid circular dependency
        }
      );

      if (response.code === 0 && response.data?.messages) {
        const messages = response.data.messages;
        debugLogger.log(`[WebSocket] Received ${messages.length} pending messages`);

        // Process each pending message
        for (const message of messages) {
          // Handle response to pending request
          if (message.id && this.pendingRequests.has(message.id)) {
            const { resolve, reject, timeout } = this.pendingRequests.get(message.id)!;
            clearTimeout(timeout);
            this.pendingRequests.delete(message.id);

            if (message.success) {
              resolve(message);
            } else {
              reject(answeredWithError(message));
            }
          } else if (message.type === 'event') {
            // Handle pending events
            this.handleEvent(message);
          } else if (message.type === 'response') {
            // Handle pending responses
            const handlers = this.messageHandlers.get(message.action);
            if (handlers) {
              handlers.forEach(handler => {
                try {
                  handler(message);
                } catch (error) {
                  debugLogger.error('[WebSocket] Message handler error:', error);
                }
              });
            }
          }
        }
      }
    } catch (error) {
      debugLogger.error('[WebSocket] Error fetching pending messages:', error);
    }
  }
}

// Export singleton instance
export const websocketService = new WebSocketService();

// Export types
export type { WebSocketMessage, WebSocketMessageHandler, WebSocketEventHandler, WebSocketCloseHandler, EventConfig };
