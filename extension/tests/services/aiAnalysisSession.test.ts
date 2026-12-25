import { savedAccount } from '../../src/services/auth/sessionStore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
  websocketService: {
    isConnected: vi.fn(() => false),
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(),
    registerEvents: vi.fn(),
    request: vi.fn(),
  },
}));

vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger, default: mocks.debugLogger }));
vi.mock('../../src/services/whatsapp', () => ({ default: {} }));
vi.mock('../../src/services/websocketService', () => ({ websocketService: mocks.websocketService }));

import { aiChatService } from '../../src/services/aiChatService';
import { APIError, apiClient, EMAIL_VERIFICATION_REQUIRED_EVENT } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';

const encoder = new TextEncoder();
const START = 'event: start\ndata: {}\n\n';
const CHUNK = 'event: chunk\ndata: analysis ok\n\n';
const END = 'event: end\ndata: {}\n\n';

const SECRET_CHAT_TEXT = 'confidential-customer-quote-9981';

const sampleRequest = {
  contacts: [{ id: '6580001111@c.us', name: 'Alice', phone: '6580001111' }],
  messageCount: 1,
  promptId: 'p1',
  promptName: 'Summary',
  promptContent: 'Summarize the chat',
  messages: [{ id: 'm1', body: SECRET_CHAT_TEXT, fromName: 'Alice', timestamp: 1700000000000 }] as any,
};

function makeServerJwt(claims: { user_id: number; tenant_id?: number }, sig = 'sig'): string {
  const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.${sig}`;
}

function setSignedInSession(options: {
  token: string;
  userId?: number;
  tenantId?: number | null;
  externalId?: string;
  refreshToken?: string | null;
  expiresAt?: number;
}) {
  const userId = options.userId ?? 7;
  const tenant =
    options.tenantId === null
      ? undefined
      : { id: options.tenantId ?? 42, code: `t-${options.tenantId ?? 42}`, name: 'Workspace' };
  const session = {
    user: {
      id: userId,
      externalId: options.externalId ?? '6580001111@c.us',
      displayName: 'Alice',
      phone: '6580001111',
      locale: 'en',
      role: 'admin',
    },
    tenant,
    permissions: authService.getDefaultPermissionSet(),
    token: options.token,
    refreshToken: options.refreshToken ?? undefined,
    expiresAt: options.expiresAt ?? Math.floor(Date.now() / 1000) + 3600,
  };
  authService._state.isAuthenticated = true;
  authService._state.userId = userId;
  authService._state.userAuth = session;
  authService._state.lastIdentifyResult = session;
  apiClient.setAuthToken(options.token);
  apiClient.setRefreshToken(options.refreshToken ?? null);
  apiClient.setTokenExpiresAt(options.expiresAt ?? 0);
}

function clearSession() {
  authService.stopPermissionsUpdate();
  authService._state.isAuthenticated = false;
  authService._state.userId = 0;
  authService._state.userAuth = null;
  authService._state.lastIdentifyResult = null;
  apiClient.setAuthToken(null);
  apiClient.setRefreshToken(null);
  apiClient.setTokenExpiresAt(0);
  apiClient.setUnauthorizedHandler(null);
  apiClient.setSignedInCheck(() => authService.isAuthenticated());
}

function sseResponse(parts: string[], close = true): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        parts.forEach((part) => controller.enqueue(encoder.encode(part)));
        if (close) controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function authHeaderOf(init?: RequestInit): string | null {
  return new Headers(init?.headers).get('authorization');
}

function allLoggedText(): string {
  return JSON.stringify(
    Object.values(mocks.debugLogger).map((fn) => fn.mock.calls)
  );
}

describe('AI analysis SSE session renewal and 401 recovery', () => {
  const authPrompts: Array<Record<string, unknown>> = [];
  const onOpenAuth = (event: Event) => authPrompts.push((event as CustomEvent).detail);
  const paywallEvents: Array<Record<string, unknown>> = [];
  const onPaywall = (event: Event) => paywallEvents.push((event as CustomEvent).detail);
  const apiErrors: Array<Record<string, unknown>> = [];
  const onApiError = (event: Event) => apiErrors.push((event as CustomEvent).detail);
  const emailVerifyEvents = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    authPrompts.length = 0;
    paywallEvents.length = 0;
    apiErrors.length = 0;
    emailVerifyEvents.mockReset();

    clearSession();

    window.addEventListener('billing:open-auth', onOpenAuth);
    window.addEventListener('billing:paywall-required', onPaywall);
    window.addEventListener('api:error', onApiError);
    window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, emailVerifyEvents);
  });

  afterEach(() => {
    window.removeEventListener('billing:open-auth', onOpenAuth);
    window.removeEventListener('billing:paywall-required', onPaywall);
    window.removeEventListener('api:error', onApiError);
    window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, emailVerifyEvents);

    clearSession();

    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renews an expired token before sending the analysis request and uses the new token', async () => {
    const oldToken = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'old-sig-secret');
    const newToken = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'new-sig-secret');
    const futureExp = Math.floor(Date.now() / 1000) + 3600;

    setSignedInSession({
      token: oldToken,
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    const seenAnalysisAuth: Array<string | null> = [];
    let refreshCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          refreshCalls += 1;
          expect(authHeaderOf(init)).toBe(`Bearer ${oldToken}`);
          return jsonResponse({ code: 0, data: { token: newToken, refreshRequired: true, expiresAt: futureExp } });
        }
        if (url.endsWith('/user/ai/analyze-conversations')) {
          seenAnalysisAuth.push(authHeaderOf(init));
          return sseResponse([START, CHUNK, END]);
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const onChunk = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();

    await aiChatService.analyzeConversations(sampleRequest, { onChunk, onEnd, onError });

    expect(refreshCalls).toBe(1);
    expect(seenAnalysisAuth).toEqual([`Bearer ${newToken}`]);
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('analysis ok');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(authPrompts).toHaveLength(0);
    expect(apiErrors).toHaveLength(0);

    // Trace has one SSE start and one SSE success, and never leaks tokens or chat text.
    const sseStarts = mocks.debugLogger.log.mock.calls.filter(
      ([msg, meta]) => typeof msg === 'string' && msg.includes('-> POST') && meta?.transport === 'sse'
    );
    const sseSuccesses = mocks.debugLogger.log.mock.calls.filter(
      ([msg, meta]) => typeof msg === 'string' && msg.includes('<- POST') && meta?.transport === 'sse'
    );
    expect(sseStarts).toHaveLength(1);
    expect(sseSuccesses).toHaveLength(1);
    expect(allLoggedText()).not.toContain('old-sig-secret');
    expect(allLoggedText()).not.toContain('new-sig-secret');
    expect(allLoggedText()).not.toContain(SECRET_CHAT_TEXT);
  });

  it('recovers from a pre-stream 401 and retries once with the new token', async () => {
    const expiredToken = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'expired-sig');
    const freshToken = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'fresh-sig');
    setSignedInSession({ token: expiredToken });

    const recovery = vi.fn(async () => {
      setSignedInSession({ token: freshToken });
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const seenAuth: Array<string | null> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const auth = authHeaderOf(init);
        seenAuth.push(auth);
        if (auth === `Bearer ${expiredToken}`) {
          return jsonResponse({ code: 401, message: 'token expired' }, 401);
        }
        return sseResponse([START, CHUNK, END]);
      })
    );

    const onChunk = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();

    await aiChatService.analyzeConversations(sampleRequest, { onChunk, onEnd, onError });

    expect(recovery).toHaveBeenCalledTimes(1);
    expect(seenAuth).toEqual([`Bearer ${expiredToken}`, `Bearer ${freshToken}`]);
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('analysis ok');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(authPrompts).toHaveLength(0);

    const sseResults = [
      ...mocks.debugLogger.log.mock.calls.filter(([msg, meta]) => typeof msg === 'string' && msg.includes('<- POST') && meta?.transport === 'sse'),
      ...mocks.debugLogger.warn.mock.calls.filter(([msg, meta]) => typeof msg === 'string' && msg.includes('!! POST') && meta?.transport === 'sse'),
    ];
    expect(sseResults).toHaveLength(1);
    expect(allLoggedText()).not.toContain('expired-sig');
    expect(allLoggedText()).not.toContain('fresh-sig');
    expect(allLoggedText()).not.toContain(SECRET_CHAT_TEXT);
  });

  it('stops after a second 401, prompts sign-in once, and calls onError once', async () => {
    const token1 = 'opaque-token-1';
    const token2 = 'opaque-token-2';
    setSignedInSession({ token: token1 });

    const recovery = vi.fn(async () => {
      setSignedInSession({ token: token2 });
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
    });

    expect(recovery).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).not.toContain('HTTP error');
    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
  });

  it('fails without retrying when recovery fails, opens sign-in once, and calls onError once', async () => {
    setSignedInSession({ token: 'opaque-token-1' });

    const recovery = vi.fn(async () => false);
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(recovery).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
  });

  it('opens one sign-in dialog and emits no api:error event when an expired refresh returns 401 and recovery fails', async () => {
    setSignedInSession({
      token: makeServerJwt({ user_id: 7, tenant_id: 42 }, 'expired'),
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    const recovery = vi.fn(async () => false);
    apiClient.setUnauthorizedHandler(recovery);

    let refreshCalls = 0;
    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          refreshCalls += 1;
          return jsonResponse({ code: 401, message: 'refresh expired' }, 401);
        }
        if (url.endsWith('/user/ai/analyze-conversations')) {
          analysisCalls += 1;
          return jsonResponse({ code: 401, message: 'unauthorized' }, 401);
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(refreshCalls).toBe(1);
    expect(analysisCalls).toBe(1);
    expect(recovery).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
    expect(apiErrors).toHaveLength(0);
  });

  it.each([
    ['500 server error', () => Promise.resolve(new Response('server error', { status: 500 }))],
    ['503 service unavailable', () => Promise.resolve(new Response('unavailable', { status: 503 }))],
    ['network TypeError', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['network ERR_ error', () => Promise.reject(new Error('net::ERR_CONNECTION_RESET'))],
  ])('emits no error toast when refresh fails with %s and the analysis then succeeds', async (_label, failRefresh) => {
    const token = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'still-valid');
    setSignedInSession({
      token,
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    let refreshCalls = 0;
    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          refreshCalls += 1;
          return failRefresh();
        }
        if (url.endsWith('/user/ai/analyze-conversations')) {
          analysisCalls += 1;
          return sseResponse([START, CHUNK, END]);
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const onChunk = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    await aiChatService.analyzeConversations(sampleRequest, { onChunk, onEnd, onError });

    expect(refreshCalls).toBe(1);
    expect(analysisCalls).toBe(1);
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('analysis ok');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(authPrompts).toHaveLength(0);
    expect(apiErrors).toHaveLength(0);
  });

  it('shows only the error of the request itself when the refresh shared with a normal request fails', async () => {
    const token = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'shared');
    setSignedInSession({
      token,
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    let finishRefresh!: () => void;
    let refreshCalls = 0;
    let profile = () => jsonResponse({ code: 0, data: { ok: true } });
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          refreshCalls += 1;
          return new Promise<Response>((resolve) => {
            finishRefresh = () => resolve(jsonResponse({ code: 401, message: 'refresh rejected' }, 401));
          });
        }
        if (url.endsWith('/user/profile')) {
          return Promise.resolve(profile());
        }
        if (url.endsWith('/user/ai/analyze-conversations')) {
          return Promise.resolve(sseResponse([START, CHUNK, END]));
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const normalReq = apiClient.request('/user/profile', { skipWebSocket: true });
    const analysisReq = aiChatService.analyzeConversations(sampleRequest);

    await vi.waitFor(() => {
      expect(refreshCalls).toBe(1);
    });

    finishRefresh();
    await Promise.all([normalReq, analysisReq]);

    expect(refreshCalls).toBe(1);
    // Both requests succeeded, so there is nothing to report.
    expect(apiErrors).toHaveLength(0);

    profile = () => jsonResponse({ code: 500, message: 'profile failed' }, 500);
    const failing = apiClient.request('/user/profile', { skipWebSocket: true });
    await vi.waitFor(() => {
      expect(refreshCalls).toBe(2);
    });
    finishRefresh();
    await expect(failing).rejects.toMatchObject({ status: 500 });
    expect(apiErrors).toHaveLength(1);
    expect(apiErrors[0]).toMatchObject({ status: 500 });
  });

  it('sends the analysis when a session without a workspace is renewed before the request', async () => {
    const oldToken = makeServerJwt({ user_id: 7 }, 'old-no-ws');
    const newToken = makeServerJwt({ user_id: 7 }, 'new-no-ws');
    const futureExp = Math.floor(Date.now() / 1000) + 3600;

    setSignedInSession({
      token: oldToken,
      userId: 7,
      tenantId: null,
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    const seenAnalysisAuth: Array<string | null> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          return jsonResponse({ code: 0, data: { token: newToken, refreshRequired: true, expiresAt: futureExp } });
        }
        if (url.endsWith('/user/ai/analyze-conversations')) {
          seenAnalysisAuth.push(authHeaderOf(init));
          return sseResponse([START, CHUNK, END]);
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const onEnd = vi.fn();
    await aiChatService.analyzeConversations(sampleRequest, { onEnd });

    expect(seenAnalysisAuth).toEqual([`Bearer ${newToken}`]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(apiErrors).toHaveLength(0);
  });

  it('retries the analysis when a session without a workspace recovers from 401', async () => {
    setSignedInSession({
      token: 'opaque-no-ws-1',
      userId: 7,
      tenantId: null,
    });

    const recovery = vi.fn(async () => {
      setSignedInSession({ token: 'opaque-no-ws-2', userId: 7, tenantId: null });
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const seenAuth: Array<string | null> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const auth = authHeaderOf(init);
        seenAuth.push(auth);
        if (auth === 'Bearer opaque-no-ws-1') {
          return jsonResponse({ code: 401 }, 401);
        }
        return sseResponse([START, CHUNK, END]);
      })
    );

    const onEnd = vi.fn();
    await aiChatService.analyzeConversations(sampleRequest, { onEnd });

    expect(seenAuth).toEqual(['Bearer opaque-no-ws-1', 'Bearer opaque-no-ws-2']);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('recovers normally even when localStorage cannot persist the auth session', async () => {
    const originalSetItem = localStorage.setItem;
    localStorage.setItem = vi.fn(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      authService._applyAuthenticatedSession({
        user: {
          id: 7,
          externalId: '6580001111@c.us',
          displayName: 'Alice',
          phone: '6580001111',
          locale: 'en',
          role: 'admin',
        },
        tenant: { id: 42, code: 't-42', name: 'Workspace' },
        permissions: authService.getDefaultPermissionSet(),
        token: 'opaque-unpersisted-1',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });
      expect(savedAccount()).toBeNull();

      const recovery = vi.fn(async () => {
        authService._applyAuthenticatedSession({
          user: {
            id: 7,
            externalId: '6580001111@c.us',
            displayName: 'Alice',
            phone: '6580001111',
            locale: 'en',
            role: 'admin',
          },
          tenant: { id: 42, code: 't-42', name: 'Workspace' },
          permissions: authService.getDefaultPermissionSet(),
          token: 'opaque-unpersisted-2',
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        });
        return true;
      });
      apiClient.setUnauthorizedHandler(recovery);

      const seenAuth: Array<string | null> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          const auth = authHeaderOf(init);
          seenAuth.push(auth);
          if (auth === 'Bearer opaque-unpersisted-1') {
            return jsonResponse({ code: 401 }, 401);
          }
          return sseResponse([START, CHUNK, END]);
        })
      );

      const onEnd = vi.fn();
      await aiChatService.analyzeConversations(sampleRequest, { onEnd });

      expect(seenAuth).toEqual(['Bearer opaque-unpersisted-1', 'Bearer opaque-unpersisted-2']);
      expect(onEnd).toHaveBeenCalledTimes(1);
    } finally {
      localStorage.setItem = originalSetItem;
    }
  });

  it('does not open a second dialog when recovery already opened an email verification dialog', async () => {
    setSignedInSession({ token: 'opaque-token-1' });

    const recovery = vi.fn(async () => {
      window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
      return false;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(emailVerifyEvents).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['billing:open-upgrade', () => new CustomEvent('billing:open-upgrade', { detail: { feature: 'ai' } })],
    ['billing:paywall-required', () => new CustomEvent('billing:paywall-required', { detail: { code: 'UPGRADE_REQUIRED' } })],
    ['billing:open-account-email', () => new CustomEvent('billing:open-account-email')],
  ])('still opens the sign-in dialog when an unrelated %s dialog fires during recovery', async (_eventName, makeEvent) => {
    setSignedInSession({ token: 'opaque-token-1' });

    const recovery = vi.fn(async () => {
      window.dispatchEvent(makeEvent());
      return false;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('opens one sign-in dialog on a second 401 after a recovery dialog was closed by auth:session-changed', async () => {
    setSignedInSession({ token: 'opaque-token-1' });

    const recovery = vi.fn(async () => {
      window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
      setSignedInSession({ token: 'opaque-token-2' });
      window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(emailVerifyEvents).toHaveBeenCalledTimes(1);
    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('opens one sign-in dialog on a second 401 when auth:session-changed closes a prior dialog during retry', async () => {
    setSignedInSession({ token: 'opaque-token-1' });

    const recovery = vi.fn(async () => {
      window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
      setSignedInSession({ token: 'opaque-token-2' });
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    let callCount = 0;
    const fetchMock = vi.fn(async () => {
      callCount += 1;
      if (callCount === 2) {
        window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: true } }));
      }
      return jsonResponse({ code: 401, message: 'unauthorized' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
      data: { dialogOpened: true },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authPrompts).toEqual([{ mode: 'login', noticeKey: 'authSignInToContinue' }]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'different user',
      { userId: 7, tenantId: 42, externalId: '6580001111@c.us' },
      { userId: 8, tenantId: 42, externalId: '6580001111@c.us' },
    ],
    [
      'different workspace',
      { userId: 7, tenantId: 42, externalId: '6580001111@c.us' },
      { userId: 7, tenantId: 99, externalId: '6580001111@c.us' },
    ],
    [
      'workspace changed from none to assigned',
      { userId: 7, tenantId: null as number | null, externalId: '6580001111@c.us' },
      { userId: 7, tenantId: 42 as number | null, externalId: '6580001111@c.us' },
    ],
    [
      'different WhatsApp number (externalId only)',
      { userId: 7, tenantId: 42, externalId: '6580001111@c.us' },
      { userId: 7, tenantId: 42, externalId: '6599999999@c.us' },
    ],
  ])('stops without retrying when recovery switches to a %s', async (_label, beforeSession, afterSession) => {
    const beforeToken = makeServerJwt(
      beforeSession.tenantId === null
        ? { user_id: beforeSession.userId }
        : { user_id: beforeSession.userId, tenant_id: beforeSession.tenantId },
      'before'
    );
    const afterToken = makeServerJwt(
      afterSession.tenantId === null
        ? { user_id: afterSession.userId }
        : { user_id: afterSession.userId, tenant_id: afterSession.tenantId },
      'after'
    );
    setSignedInSession({ token: beforeToken, ...beforeSession });

    const recovery = vi.fn(async () => {
      setSignedInSession({ token: afterToken, ...afterSession });
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401, message: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });

    expect(recovery).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('stops without sending when the account changes during pre-request refresh', async () => {
    const beforeToken = makeServerJwt({ user_id: 7, tenant_id: 42 }, 'before');
    const switchedToken = makeServerJwt({ user_id: 9, tenant_id: 42 }, 'switched');
    setSignedInSession({
      token: beforeToken,
      userId: 7,
      tenantId: 42,
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          // Simulate the user switching accounts while refresh is in flight.
          setSignedInSession({ token: switchedToken, userId: 9, tenantId: 42 });
          return jsonResponse({ code: 0, data: { token: beforeToken, refreshRequired: false, expiresAt: 0 } });
        }
        analysisCalls += 1;
        return sseResponse([START, CHUNK, END]);
      })
    );

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });

    expect(analysisCalls).toBe(0);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('stops without retrying when identity cannot be confirmed from authService state', async () => {
    apiClient.setAuthToken('opaque-token-1');
    apiClient.setSignedInCheck(() => true);
    const recovery = vi.fn(async () => {
      apiClient.setAuthToken('opaque-token-2');
      return true;
    });
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401 }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('shares one recovery when two analyses hit 401 at the same time', async () => {
    const oldToken = 'opaque-old';
    const newToken = 'opaque-new';
    setSignedInSession({ token: oldToken });

    let finishRecovery!: (ok: boolean) => void;
    const recovery = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishRecovery = (ok) => {
            if (ok) setSignedInSession({ token: newToken });
            resolve(ok);
          };
        })
    );
    apiClient.setUnauthorizedHandler(recovery);

    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        analysisCalls += 1;
        if (authHeaderOf(init) === `Bearer ${oldToken}`) {
          return jsonResponse({ code: 401, message: 'expired' }, 401);
        }
        return sseResponse([START, CHUNK, END]);
      })
    );

    const onEndA = vi.fn();
    const onEndB = vi.fn();
    const first = aiChatService.analyzeConversations(sampleRequest, { onEnd: onEndA });
    const second = aiChatService.analyzeConversations(sampleRequest, { onEnd: onEndB });

    await vi.waitFor(() => {
      expect(analysisCalls).toBe(2);
      expect(recovery).toHaveBeenCalledTimes(1);
    });

    finishRecovery(true);
    await Promise.all([first, second]);

    expect(recovery).toHaveBeenCalledTimes(1);
    expect(analysisCalls).toBe(4);
    expect(onEndA).toHaveBeenCalledTimes(1);
    expect(onEndB).toHaveBeenCalledTimes(1);
  });

  it('opens the sign-in dialog only once when two parallel analyses share a failed recovery', async () => {
    setSignedInSession({ token: 'opaque-old' });

    let finishRecovery!: () => void;
    const recovery = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishRecovery = () => resolve(false);
        })
    );
    apiClient.setUnauthorizedHandler(recovery);

    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        analysisCalls += 1;
        return jsonResponse({ code: 401 }, 401);
      })
    );

    const onErrorA = vi.fn();
    const onErrorB = vi.fn();
    const first = aiChatService.analyzeConversations(sampleRequest, { onError: onErrorA }).catch((e) => e);
    const second = aiChatService.analyzeConversations(sampleRequest, { onError: onErrorB }).catch((e) => e);

    await vi.waitFor(() => {
      expect(analysisCalls).toBe(2);
      expect(recovery).toHaveBeenCalledTimes(1);
    });
    finishRecovery();
    const [errA, errB] = await Promise.all([first, second]);

    expect(errA).toBeInstanceOf(APIError);
    expect(errB).toBeInstanceOf(APIError);
    expect(recovery).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(1);
    expect(onErrorA).toHaveBeenCalledTimes(1);
    expect(onErrorB).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      '402 UPGRADE_REQUIRED',
      () => jsonResponse({ code: 'UPGRADE_REQUIRED', feature: 'ai', message: 'Upgrade required' }, 402),
      { status: 402, code: 'UPGRADE_REQUIRED' },
    ],
    [
      '403 EMAIL_VERIFICATION_REQUIRED',
      () => jsonResponse({ code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify email' }, 403),
      { status: 403, code: 'EMAIL_VERIFICATION_REQUIRED' },
    ],
    [
      '403 forbidden',
      () => jsonResponse({ code: 403, message: 'Forbidden' }, 403),
      { status: 403 },
    ],
    [
      '429 AI_QUOTA_EXCEEDED',
      () => jsonResponse({ code: 'AI_QUOTA_EXCEEDED', feature: 'ai.analyze_conversations', remaining: 0, limit: 50, message: 'Limit reached' }, 429),
      { status: 429, code: 'AI_QUOTA_EXCEEDED' },
    ],
    [
      '500 server error',
      () => new Response('boom', { status: 500 }),
      { status: 500 },
    ],
    [
      '503 service unavailable',
      () => new Response('unavailable', { status: 503 }),
      { status: 503 },
    ],
  ])('never retries on %s and calls onError once', async (_label, makeResponse, expectedError) => {
    setSignedInSession({ token: 'opaque-token' });
    const recovery = vi.fn(async () => true);
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => makeResponse());
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toMatchObject(expectedError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(recovery).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('never retries on a network error and calls onError once', async () => {
    setSignedInSession({ token: 'opaque-token' });
    const recovery = vi.fn(async () => true);
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onError })).rejects.toThrow('Failed to fetch');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(recovery).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('never retries on an interrupted stream after streaming begins and calls onError once', async () => {
    setSignedInSession({ token: 'opaque-token' });
    const recovery = vi.fn(async () => true);
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => sseResponse([START, CHUNK], true));
    vi.stubGlobal('fetch', fetchMock);

    const onChunk = vi.fn();
    const onError = vi.fn();
    await expect(aiChatService.analyzeConversations(sampleRequest, { onChunk, onError })).rejects.toMatchObject({
      code: 'STREAM_INTERRUPTED',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(recovery).not.toHaveBeenCalled();
    expect(onChunk).toHaveBeenCalledExactlyOnceWith('analysis ok');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('never retries on a fetch timeout and calls onError once', async () => {
    vi.useFakeTimers();
    setSignedInSession({ token: 'opaque-token' });
    const recovery = vi.fn(async () => true);
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    const settled = vi.fn();
    apiClient
      .createSSERequest('/user/ai/analyze-conversations', sampleRequest, { onError }, { timeout: 5_000 })
      .then(() => settled('resolved'), (err) => settled(err.message));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith('Request timed out');
    // The app may reread the plan in the background, so count the analysis requests only.
    const analysisRequests = fetchMock.mock.calls.filter(([input]) => String(input).includes('/user/ai/'));
    expect(analysisRequests).toHaveLength(1);
    expect(recovery).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('enforces the overall time limit while pre-request renewal is pending and ignores late completion', async () => {
    vi.useFakeTimers();
    setSignedInSession({
      token: 'opaque-expired',
      refreshToken: 'refresh-token',
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    });

    let resolveRefresh!: (res: Response) => void;
    let refreshCalls = 0;
    let analysisCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh-token')) {
          refreshCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          });
        }
        analysisCalls += 1;
        return Promise.resolve(sseResponse([START, CHUNK, END]));
      })
    );

    const onError = vi.fn();
    const settled = vi.fn();
    apiClient
      .createSSERequest(
        '/user/ai/analyze-conversations',
        sampleRequest,
        { onError },
        {
          timeout: 5_000,
          getSessionIdentity: () => ({ signedIn: authService.isAuthenticated(), userId: 7, tenantId: 42 }),
        }
      )
      .then(() => settled('resolved'), (err) => settled(err.message));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    expect(refreshCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith('Request timed out');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);
    expect(analysisCalls).toBe(0);

    // Late renewal finishes after timeout: must not call onError again, open a dialog, toast, or send analysis.
    resolveRefresh(jsonResponse({ code: 401, message: 'refresh expired' }, 401));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);
    expect(apiErrors).toHaveLength(0);
    expect(analysisCalls).toBe(0);
  });

  it('enforces the overall time limit while waiting for 401 recovery and ignores late recovery', async () => {
    vi.useFakeTimers();
    setSignedInSession({ token: 'opaque-token' });

    let resolveRecovery!: (ok: boolean) => void;
    const recovery = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRecovery = resolve;
        })
    );
    apiClient.setUnauthorizedHandler(recovery);

    const fetchMock = vi.fn(async () => jsonResponse({ code: 401 }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const onError = vi.fn();
    const settled = vi.fn();
    apiClient
      .createSSERequest(
        '/user/ai/analyze-conversations',
        sampleRequest,
        { onError },
        {
          timeout: 5_000,
          getSessionIdentity: () => ({ signedIn: authService.isAuthenticated(), userId: 7, tenantId: 42 }),
        }
      )
      .then(() => settled('resolved'), (err) => settled(err.message));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith('Request timed out');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(recovery).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);

    resolveRecovery(false);
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(authPrompts).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the existing AI account gate when signed out', async () => {
    clearSession();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(aiChatService.analyzeConversations(sampleRequest)).rejects.toMatchObject({
      status: 401,
      code: 'SIGN_IN_REQUIRED',
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(authPrompts).toHaveLength(1);
    expect(authPrompts[0]).toMatchObject({ mode: 'register', noticeKey: 'authRequiredAi' });
  });
});
