
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions<TBody> {
  method?: HttpMethod;
  body?: TBody;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number; // Timeout in milliseconds
  maySend?: () => boolean; // Asked directly before each send. Without a yes the request ends with SESSION_CHANGED
  skipTokenRefresh?: boolean; // Skip automatic token refresh for this request
  skipWebSocket?: boolean; // Skip WebSocket and use HTTP directly
  cancellableOnReconnect?: boolean; // Cancel WebSocket request on reconnect and fallback to HTTP
  suppressErrorToast?: boolean; // Do not emit global api:error toast for background/optional requests
  keepPaywallEvent?: boolean; // Has no effect without suppressErrorToast; still emits billing:paywall-required for 402/429 paywall errors, including during auth recovery
}

// Server response interfaces matching server/internal/api/response/response.go
// export interface ServerSuccessResponse<T = any> {
//   code: number;
//   data: T;
//   pagination?: ServerPagination;
//   message?: string;
// }

export interface ServerErrorResponse {
  code: number | string;
  data?: any;
  message: string;
  feature?: string;
  remaining?: number;
  limit?: number;
  usedBytes?: number;
  limitBytes?: number;
  // 429 RESEND_COOLDOWN (contract §4.1 item 6)
  retryAfterSeconds?: number;
  seatsUsed?: number;
  seatLimit?: number;
}

export interface ServerPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// Client-side interfaces for easier usage
export interface ApiResponse<T> {
  code: number;
  data?: T;
  pagination?: ServerPagination;
  message?: string;
}

export interface UploadResponse {
  code: number;
  data: {
    fileKey: string,
    fileName: string,
    fileUrl: string,
    fileSize: number,
    checksum: string
  }
}

export interface PaginatedResponse<T> extends ApiResponse<T> {
  pagination: ServerPagination;
}