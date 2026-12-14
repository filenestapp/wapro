import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
  },
  websocketService: {
    isConnected: vi.fn(),
    request: vi.fn(),
  },
}));

vi.mock('../../src/utils/debug', () => ({
  debugLogger: mocks.debugLogger,
}));

vi.mock('../../src/services/websocketService', () => ({
  websocketService: mocks.websocketService,
}));

import {
  APIClient,
  sanitizeApiPath,
} from '../../src/services/apiClient';

describe('APIClient debug request logging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.websocketService.isConnected.mockReturnValue(false);
  });

  it('logs the WebSocket request lifecycle without query values or payloads', async () => {
    mocks.websocketService.isConnected.mockReturnValue(true);
    mocks.websocketService.request.mockResolvedValue({
      success: true,
      data: {
        code: 0,
        data: { privateValue: 'response-secret' },
      },
    });

    const client = new APIClient('https://api.example.test');
    await client.request('/user/contacts?token=query-secret', {
      method: 'POST',
      body: { privateValue: 'request-secret' },
    });

    expect(mocks.websocketService.request).toHaveBeenCalledWith(
      'POST:/user/contacts',
      expect.objectContaining({
        body: { privateValue: 'request-secret' },
      }),
      undefined,
      300000,
      expect.objectContaining({
        requestPath: '/user/contacts?token=query-secret',
      }),
    );

    const serializedLogs = JSON.stringify({
      log: mocks.debugLogger.log.mock.calls,
      warn: mocks.debugLogger.warn.mock.calls,
    });
    expect(serializedLogs).toContain('POST /user/contacts');
    expect(serializedLogs).toContain('"transport":"websocket"');
    expect(serializedLogs).toContain('"code":0');
    expect(serializedLogs).not.toContain('query-secret');
    expect(serializedLogs).not.toContain('request-secret');
    expect(serializedLogs).not.toContain('response-secret');
  });

  it('logs the HTTP request lifecycle with status, code, and duration', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 0, data: { id: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ));

    const client = new APIClient('https://api.example.test');
    await client.request('/user/profile?access_token=secret', {
      method: 'GET',
    });

    const serializedLogs = JSON.stringify(mocks.debugLogger.log.mock.calls);
    expect(serializedLogs).toContain('GET https://api.example.test/user/profile');
    expect(serializedLogs).toContain('"transport":"http"');
    expect(serializedLogs).toContain('"status":200');
    expect(serializedLogs).toContain('"code":0');
    expect(serializedLogs).toContain('"durationMs":');
    expect(serializedLogs).not.toContain('access_token');
    expect(serializedLogs).not.toContain('secret');
  });
});

describe('sanitizeApiPath', () => {
  it('removes query strings and fragments from relative paths', () => {
    expect(sanitizeApiPath('/contacts?page=2&token=secret#result')).toBe(
      '/contacts',
    );
  });

  it('keeps the origin and pathname for absolute URLs', () => {
    expect(
      sanitizeApiPath('https://api.example.test/v1/users?token=secret'),
    ).toBe('https://api.example.test/v1/users');
  });
});
