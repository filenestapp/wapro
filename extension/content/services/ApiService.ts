// API Service for external API calls

import { ApiResponse } from "../../src/types/whatsapp";
import debugLogger from "../utils/debug";

export interface ApiConfig {
  baseUrl: string;
  timeout?: number;
  headers?: Record<string, string>;
}



class ApiService {
  private config: ApiConfig;

  constructor(config: ApiConfig) {
    this.config = {
      timeout: 30000, // 30 seconds default
      headers: {
        'Content-Type': 'application/json',
      },
      ...config,
    };
  }

  /**
   * Make a POST request to the API
   */
  async post<T = any>(endpoint: string, data?: any): Promise<ApiResponse<T>> {
    return this.request<T>('POST', endpoint, data);
  }

  /**
   * Make a GET request to the API
   */
  async get<T = any>(endpoint: string, params?: Record<string, any>): Promise<ApiResponse<T>> {
    let url = `${this.config.baseUrl}${endpoint}`;
    
    if (params) {
      const searchParams = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          searchParams.append(key, String(value));
        }
      });
      url += `?${searchParams.toString()}`;
    }
    
    return this.request<T>('GET', url);
  }

  /**
   * Generic request method
   */
  private async request<T = any>(
    method: string,
    url: string,
    data?: any
  ): Promise<ApiResponse<T>> {
    try {
      const fullUrl = url.startsWith('http') ? url : `${this.config.baseUrl}${url}`;
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.config.timeout);

      const requestOptions: RequestInit = {
        method,
        headers: this.config.headers,
        signal: controller.signal,
      };

      if (data && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
        requestOptions.body = JSON.stringify(data);
      }

      debugLogger.log(`API Request: ${method} ${fullUrl}`, data);

      const response = await fetch(fullUrl, requestOptions);
      clearTimeout(timeoutId);

      let responseData: any;
      try {
        responseData = await response.json();
      } catch (e) {
        responseData = await response.text();
      }

      if (response.ok) {
        debugLogger.log(`API Response: ${method} ${fullUrl}`, responseData);
        return {
          code: 0,
          data: responseData,
          message: 'OK',
        };
      } else {
        debugLogger.error(`API Error: ${method} ${fullUrl}`, {
          status: response.status,
          statusText: response.statusText,
          data: responseData,
        });
        return {
          code: -1,
          message: responseData?.message || response.statusText || 'API request failed',
          data: responseData,
        };
      }
    } catch (error) {
      debugLogger.error(`API Request Failed: ${method} ${url}`, error);
      
      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          return {
            code: -1,
            message: 'Request timeout',
          };
        }
        return {
          code: -1,
          message: error.message,
        };
      }
      
      return {
        code: -1,
        message: 'Unknown error occurred',
      };
    }
  }

  /**
   * Update API configuration
   */
  updateConfig(newConfig: Partial<ApiConfig>): void {
    this.config = { ...this.config, ...newConfig };
  }

  /**
   * Set authorization header
   */
  setAuthToken(token: string, type: string = 'Bearer'): void {
    this.config.headers = {
      ...this.config.headers,
      Authorization: `${type} ${token}`,
    };
  }

  /**
   * Remove authorization header
   */
  removeAuthToken(): void {
    if (this.config.headers?.Authorization) {
      delete this.config.headers.Authorization;
    }
  }
}

export const apiService = new ApiService({
    baseUrl: 'https://zhongduanju.com',
    timeout: 300000,
    headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    },
});