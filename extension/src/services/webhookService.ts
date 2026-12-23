/**
 * Webhook Service - Common webhook calling functionality
 * Used by WorkflowService and PluginService
 */

import { debugLogger } from '../utils/debug';
import { credentialService } from './credentialService';
import { apiClient, APIError } from './apiClient';
import { ApiResponse } from '../types/whatsapp';
// import { todoService } from './todoService';

export interface WebhookRequestOptions {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  credentialId?: string;
  token?: string;
  headers?: Record<string, string>;
  body?: any;
  timeout?: number;
  suppressErrorToast?: boolean;
}

// Use ApiResponse for consistency with the rest of the application
// export type WebhookResponse<T = any> = ApiResponse<T>;

/** WA Pro's own Zoho endpoint, the only one that takes a third-party token next to the WA Pro login. */
const ZOHO_PATH = /^\/user\/plugin\/zoho(?:[?#]|$)/;

/** Without a usable key the server answers with a text that tells the user to choose one. */
async function zohoHeaders(credentialId?: string): Promise<Record<string, string>> {
  if (!credentialId) return {};
  try {
    const { value } = await credentialService.getCredentialAuth(credentialId);
    const token = value.replace(/^(?:Bearer|Zoho-oauthtoken)\s+/i, '').trim();
    return token ? { 'X-Zoho-Auth-Token': token } : {};
  } catch {
    return {};
  }
}

/** Sets query parameters of an address, before any #fragment. Other parameters stay as typed. */
function withQuery(url: string, query: Record<string, string>): string {
  const [address, ...fragment] = url.split('#');
  const [path, ...search] = address.split('?');
  const kept = search.join('?').split('&').filter((pair) => {
    const [name] = [...new URLSearchParams(pair).keys()];
    return pair !== '' && !Object.keys(query).includes(name);
  });
  const hash = fragment.length > 0 ? `#${fragment.join('#')}` : '';
  return `${path}?${[...kept, new URLSearchParams(query)].join('&')}${hash}`;
}

/**
 * Webhook Service - Handles all webhook HTTP requests with authentication
 */
class WebhookService {
  /**
   * Process todos from webhook response data
   * @param data - Response data that may contain todos
   * @returns Promise<void>
   * @private
   */
  // private async processTodosFromResponse(data: any): Promise<void> {
  //   if (!data?.todos || !Array.isArray(data.todos)) {
  //     return;
  //   }

  //   try {
  //     debugLogger.log('WebhookService: Found todos in response, adding them', {
  //       count: data.todos.length
  //     });

  //     // Add each todo from the response
  //     for (const todo of data.todos) {
  //       try {
  //         await todoService.create(todo);
  //         debugLogger.log('WebhookService: Added todo from webhook response', todo.title || todo);
  //       } catch (todoError) {
  //         debugLogger.error('WebhookService: Failed to add todo from webhook response', todoError);
  //         // Continue with other todos even if one fails
  //       }
  //     }

  //     debugLogger.log('WebhookService: Successfully added todos from webhook response');
  //   } catch (todosError) {
  //     debugLogger.error('WebhookService: Error processing todos from webhook response', todosError);
  //     // Don't fail the entire webhook call if todo processing fails
  //   }
  // }

  /**
   * Call a webhook URL with optional authentication
   * @param options - Webhook request options
   * @returns Promise<ApiResponse>
   */
  async callWebhook<T = any>(options: WebhookRequestOptions): Promise<ApiResponse<T>> {
    const {
      url,
      method = 'POST',
      credentialId,
      token,
      headers: customHeaders = {},
      body,
      timeout = 300000,
      suppressErrorToast = false,
    } = options;

    // Check if URL starts with '/' - use apiClient for relative paths
    if (url.startsWith('/')) {
      if (!apiClient.getAuthToken()) {
        throw new APIError('error.auth.missingToken', 401, 401, undefined, !suppressErrorToast);
      }

      debugLogger.log('WebhookService: Using apiClient for relative path', { method });

      try {
        // For relative paths, use apiClient which handles authentication via WebSocket/HTTP
        const zoho = ZOHO_PATH.test(url);
        const response = await apiClient.request<T>(url, {
          method: method as any,
          body,
          headers: zoho ? { ...customHeaders, ...(await zohoHeaders(credentialId)) } : customHeaders,
          // WebSocket requests carry no custom headers.
          ...(zoho && { skipWebSocket: true }),
          timeout,
          suppressErrorToast,
        });

        debugLogger.log('WebhookService: apiClient request successful', { code: response?.code });

        // Handle todos in response data
        // await this.processTodosFromResponse(response.data);

        return response;
      } catch (error) {
        debugLogger.error('WebhookService: apiClient request failed', error);

        // Convert APIError to ApiResponse error format
        if (error instanceof Error) {
          throw error;
        }

        throw new Error('Unknown error occurred');
      }
    }

    // For absolute URLs, use proxy API with credential authentication
    debugLogger.log('WebhookService: Calling webhook via proxy', { method, hasCredential: !!credentialId });

    try {
      // Prepare proxy request headers
      const proxyHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...customHeaders,
      };

      // Get credential auth once if needed
      let credentialAuth: any = null;
      if (credentialId) {
        try {
          debugLogger.log('WebhookService: Getting credential auth for proxy', credentialId);
          credentialAuth = await credentialService.getCredentialAuth(credentialId);

          // Apply authentication to proxy request headers
          if (credentialAuth.headers) {
            Object.assign(proxyHeaders, credentialAuth.headers);
          }
        } catch (credError) {
          debugLogger.error('WebhookService: Failed to get credential auth for proxy', credError);
          // Fall back to token if available
          if (token) {
            debugLogger.log('WebhookService: Falling back to token authentication for proxy');
            proxyHeaders['Authorization'] = `Bearer ${token}`;
          } else {
            throw new Error(`Failed to authenticate: ${credError instanceof Error ? credError.message : 'Unknown error'}`);
          }
        }
      } else if (token) {
        // Backward compatibility: use token if no credentialId
        proxyHeaders['Authorization'] = `Bearer ${token}`;
      }

      // Prepare proxy request body
      const proxyRequestBody: any = {
        url: url,
        method: method,
        headers: proxyHeaders,
      };

      // Add body if not GET
      if (method !== 'GET' && body) {
        proxyRequestBody.body = body;
      }

      // An API key kept in the address is added last, so it never reaches the logs.
      if (credentialAuth?.query) {
        proxyRequestBody.url = withQuery(url, credentialAuth.query);
      }

      debugLogger.log('WebhookService: Making proxied request via apiClient', {
        method,
        hasBody: !!proxyRequestBody.body,
        hasAuth: !!(proxyHeaders['Authorization'] || credentialAuth),
      });

      // Use apiClient to call proxy endpoint (POST /proxy)
      const proxyResponse = await apiClient.request<any>('/proxy', {
        method: 'POST',
        body: proxyRequestBody,
        timeout,
        suppressErrorToast,
      });

      debugLogger.log('WebhookService: Proxy request successful', { code: proxyResponse?.code });

      // Handle todos in response data
      // await this.processTodosFromResponse(proxyResponse.data);

      return proxyResponse;

      // // Step 1: Handle authentication
      // if (credentialId) {
      //   try {
      //     debugLogger.log('WebhookService: Getting credential auth', credentialId);
      //     const credentialAuth = await credentialService.getCredentialAuth(credentialId);

      //     // Apply authentication based on credential type
      //     if (credentialAuth.headers) {
      //       Object.assign(headers, credentialAuth.headers);
      //     }

      //     if (credentialAuth.query && credentialAuth.type === 'apiKey') {
      //       // For API key with query parameter location
      //       const queryParams = new URLSearchParams(credentialAuth.query);
      //       const separator = finalUrl.includes('?') ? '&' : '?';
      //       finalUrl = `${finalUrl}${separator}${queryParams.toString()}`;
      //     }
      //   } catch (credError) {
      //     debugLogger.error('WebhookService: Failed to get credential auth', credError);
      //     // Fall back to token if available
      //     if (token) {
      //       debugLogger.log('WebhookService: Falling back to token authentication');
      //       headers['Authorization'] = `Bearer ${token}`;
      //     } else {
      //       throw new Error(`Failed to authenticate: ${credError instanceof Error ? credError.message : 'Unknown error'}`);
      //     }
      //   }
      // } else if (token) {
      //   // Backward compatibility: use token if no credentialId
      //   headers['Authorization'] = `Bearer ${token}`;
      // }

      // debugLogger.log('WebhookService: Making proxied HTTP request', {
      //   url: finalUrl,
      //   method,
      //   headers: Object.keys(headers),
      //   hasBody: !!body,
      // });

      // // Step 2: Use proxy API to make the request
      // const proxyUrl = `/proxy?url=${encodeURIComponent(finalUrl)}`;

      // // Prepare proxy request options
      // const proxyOptions: RequestInit = {
      //   method: method,
      //   headers: {
      //     'Content-Type': 'application/json',
      //     ...customHeaders,
      //   },
      //   signal: AbortSignal.timeout(timeout),
      // };

      // // Add body if not GET
      // if (method !== 'GET' && body) {
      //   proxyOptions.body = JSON.stringify(body);
      // }

      // // Add credential authentication to proxy request
      // if (credentialId) {
      //   try {
      //     debugLogger.log('WebhookService: Getting credential auth for proxy', credentialId);
      //     const credentialAuth = await credentialService.getCredentialAuth(credentialId);

      //     // Apply authentication headers to proxy request
      //     if (credentialAuth.headers) {
      //       Object.assign(proxyOptions.headers, credentialAuth.headers);
      //     }

      //     // Note: query parameter auth is not supported for proxy requests
      //     // as the target URL is already encoded in the proxy URL
      //   } catch (credError) {
      //     debugLogger.error('WebhookService: Failed to get credential auth for proxy', credError);
      //     if (token) {
      //       debugLogger.log('WebhookService: Falling back to token authentication for proxy');
      //       (proxyOptions.headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
      //     } else {
      //       throw new Error(`Failed to authenticate: ${credError instanceof Error ? credError.message : 'Unknown error'}`);
      //     }
      //   }
      // } else if (token) {
      //   // Backward compatibility: use token if no credentialId
      //   (proxyOptions.headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
      // }

      // const response = await fetch(proxyUrl, proxyOptions);

      // if (!response.ok) {
      //   const errorText = await response.text();
      //   throw new Error(`Proxy error: HTTP ${response.status} - ${errorText}`);
      // }

      // const responseData = await response.json();

      // debugLogger.log('WebhookService: Proxy request successful', responseData);

      // // Return success result in ApiResponse format
      // return {
      //   code: 0,
      //   data: responseData,
      //   message: 'Success',
      // };
    } catch (error) {
      debugLogger.error('WebhookService: Webhook call failed', error);

      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          throw new Error('Request timeout');
        }
        throw error;
      }

      throw new Error('Unknown error');
    }
  }

  /**
   * Call a webhook URL (simplified version for backward compatibility)
   * @param url - Webhook URL
   * @param body - Request body
   * @param credentialId - Optional credential ID
   * @param token - Optional token for authentication
   * @returns Promise<ApiResponse>
   */
  async call<T = any>(
    url: string,
    body?: any,
    credentialId?: string,
    token?: string
  ): Promise<ApiResponse<T>> {
    return this.callWebhook<T>({
      url,
      method: 'POST',
      credentialId,
      token,
      body,
    });
  }
}

// Export singleton instance
export const webhookService = new WebhookService();

// Export class for testing or custom instances
export default WebhookService;
