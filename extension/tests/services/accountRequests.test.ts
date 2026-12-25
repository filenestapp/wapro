import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCover, setConnection, setCover } from '../../src/services/access';
import { PATHS_WITHOUT_NUMBER, SESSION_CHANGED, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { sessionKey, setOpenNumber } from '../../src/services/auth/sessionStore';
import { websocketService } from '../../src/services/websocketService';
import * as bridge from '../../src/utils/desktopPanelBridge';
import { whatsappService } from '../../src/services/whatsapp';

const number = '15550000007@c.us';
const LATER = Date.now() + 86_400_000;
const account = (id: number, tenant = 7) => ({ token: `token-${id}`, expiresAt: LATER, refreshToken: `refresh-${id}`, user: { id, externalId: number }, tenant: { id: tenant }, permissions: {} }) as any;
const signIn = (id: number, tenant?: number) => authService._applyAuthenticatedSession(account(id, tenant));
const changed = { code: SESSION_CHANGED };

let sent: string[];
let answer: (path: string) => Response | Promise<Response>;
let shown: string[];
const show = (event: Event) => shown.push(event.type);
const EVENTS = ['api:error', 'billing:paywall-required', 'billing:open-upgrade', 'billing:open-auth', 'billing:credits-updated'];

beforeEach(() => {
  sent = [];
  shown = [];
  setOpenNumber(number);
  answer = () => Response.json({ code: 0, data: 'text' }, { headers: { 'X-AI-Credits-Remaining': '1', 'X-AI-Credits-Limit': '2' } });
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const { pathname } = new URL(url);
    sent.push(`${init.headers.Authorization?.replace('Bearer ', '')} ${pathname.replace(/^.*\/v1/, '')}`);
    return answer(pathname);
  }));
  signIn(1);
  for (const type of EVENTS) window.addEventListener(type, show);
});
afterEach(() => {
  for (const type of EVENTS) window.removeEventListener(type, show);
  authService.logout();
  authService.cleanup();
  setOpenNumber(null);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const upload = () => { const body = new FormData(); body.append('file', new Blob(['x']), 'a.txt'); return body; };
const KINDS: Array<[string, () => Promise<unknown>]> = [
  ['a read', () => apiClient.request('/user/contacts')],
  ['a write', () => apiClient.request('/user/contacts', { method: 'POST', body: {} })],
  ['an upload', () => apiClient.request('/upload', { method: 'POST', body: upload() })],
  ['an AI request', () => apiClient.request('/user/ai/translate', { method: 'POST', body: {} })],
  ['a stream', () => apiClient.createSSERequest('/user/ai/analyze-conversations', {}, {}, {
    getSessionIdentity: () => ({ signedIn: true, userId: authService.getUserId()!, tenantId: 7 }),
  })],
];

describe('an answer that comes after the sign-in has ended', () => {
  it.each(KINDS)('of %s is dropped without a message', async (_, send) => {
    for (const response of [
      () => Response.json({ code: 0, data: {} }, { headers: { 'X-AI-Credits-Remaining': '1', 'X-AI-Credits-Limit': '2' } }),
      () => Response.json({ code: 'SEAT_LIMIT_REACHED' }, { status: 402 }),
      () => Response.json({ code: 500 }, { status: 500 }),
      () => { throw new TypeError('no network'); },
    ]) {
      signIn(1);
      shown = [];
      answer = () => { signIn(2); return response(); };
      await expect(send()).rejects.toMatchObject(changed);
      expect(shown).toEqual([]);
    }
    expect(sent.every((line) => line.startsWith('token-1 '))).toBe(true);
    expect(sent).toHaveLength(4);
  });

  it('is dropped after a change of the workspace, and after a sign-out', async () => {
    answer = () => { signIn(1, 8); return Response.json({ code: 0 }); };
    await expect(apiClient.request('/user/contacts')).rejects.toMatchObject(changed);
    answer = () => { authService.logout(); return Response.json({ code: 0 }); };
    await expect(apiClient.request('/user/contacts')).rejects.toMatchObject(changed);
  });

  it('is used when only the token is new', async () => {
    answer = () => { authService._onTokenRefreshed('renewed', LATER); signIn(1); return Response.json({ code: 0, data: 'text' }); };
    expect((await apiClient.request('/user/contacts')).data).toBe('text');
  });

  it('is dropped over the live connection, and its request is not repeated', async () => {
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(true);
    const request = vi.spyOn(websocketService, 'request').mockImplementation(async () => { signIn(2); return { data: { code: 0 } } as any; });
    await expect(apiClient.request('/user/contacts')).rejects.toMatchObject(changed);
    request.mockImplementation(async () => { signIn(3); throw Object.assign(new Error('closed'), { notSent: true }); });
    await expect(apiClient.request('/user/contacts')).rejects.toMatchObject(changed);
    expect(sent).toEqual([]);
  });

  it('ends a stream that is being read', async () => {
    let next!: ReadableStreamDefaultController;
    answer = () => new Response(new ReadableStream({ start: (controller) => { next = controller; } }));
    const chunks: string[] = [];
    const stream = apiClient.createSSERequest('/user/ai/analyze-conversations', {}, { onChunk: (text: string) => { chunks.push(text); } } as any).catch((error) => error);
    const write = (text: string) => next.enqueue(new TextEncoder().encode(`event: chunk\ndata: ${text}\n\n`));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    write('one');
    await vi.waitFor(() => expect(chunks).toEqual(['one']));
    signIn(2);
    write('two');
    expect(await stream).toMatchObject(changed);
    expect(chunks).toEqual(['one']);
  });

  it('also when the stream breaks afterwards', async () => {
    let next!: ReadableStreamDefaultController;
    answer = () => new Response(new ReadableStream({ start: (controller) => { next = controller; } }));
    const stream = apiClient.createSSERequest('/user/ai/analyze-conversations', {}, {}).catch((error) => error);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve));
    signIn(2);
    next.error(new Error('broken'));
    expect(await stream).toMatchObject(changed);
  });
});

describe('a request belongs to the sign-in it was started with', () => {
  it.each(KINDS)('%s, when it changes while the token is renewed', async (_, send) => {
    apiClient.setTokenExpiresAt(1);
    answer = (path) => {
      if (!path.endsWith('/refresh-token')) return Response.json({ code: 0 });
      signIn(2);
      return Response.json({ code: 401 }, { status: 401 });
    };
    await expect(send()).rejects.toMatchObject(changed);
    expect(sent).toEqual(['token-1 /auth/refresh-token']);
  });

  it('when it changes while a refused token is replaced', async () => {
    const handler = (apiClient as any).unauthorizedHandler;
    apiClient.setUnauthorizedHandler(async () => { signIn(2); return true; });
    try {
      answer = () => Response.json({ code: 401 }, { status: 401 });
      await expect(apiClient.request('/user/contacts')).rejects.toMatchObject(changed);
      expect(sent).toEqual(['token-1 /user/contacts']);
    } finally {
      apiClient.setUnauthorizedHandler(handler);
    }
  });

  it('for the WhatsApp page', async () => {
    const post = vi.spyOn(bridge, 'postMessageToHost').mockImplementation(() => {});
    answer = () => { signIn(2); return Response.json({ code: 0, data: 'late answer' }); };
    await whatsappService.handleMessage(new MessageEvent('message', {
      source: window, data: { type: 'API_REQUEST', response: 'API_RESPONSE', requestId: 'r1', payload: { endpoint: '/user/contacts' } },
    }));
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    expect(JSON.stringify(post.mock.calls)).not.toContain('late answer');
    expect(post.mock.calls.at(-1)![0]).toMatchObject({ payload: { code: -1, data: null } });
  });
});

describe('without a connection of the account to the number', () => {
  const states: Array<[string, () => void]> = [
    ['connecting', () => setConnection('connecting')],
    ['waiting', () => setConnection('waiting')],
    ['asked', () => setConnection('asked')],
    ['covered', () => setCover('SEAT_DISABLED')],
  ];

  it.each(states)('%s: only the account and the payment work', async (_, enter) => {
    // Nothing is renewed for them either.
    apiClient.setTokenExpiresAt(1);
    enter();
    for (const [, send] of KINDS) await expect(send()).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    // The text is shown to the person as it is.
    await expect(apiClient.request('/user/contacts')).rejects.toThrow('not connected to your account yet');
    expect(sent).toEqual([]);
    expect(shown).toEqual([]);
    apiClient.setTokenExpiresAt(LATER);
    for (const path of ['/auth/profile', '/auth/permissions', '/billing/subscription', '/billing/checkout-session']) await apiClient.request(path);
    expect(sent).toHaveLength(4);
  });

  it.each(KINDS)('%s is not sent when the panel is covered while the token is renewed', async (_, send) => {
    apiClient.setTokenExpiresAt(1);
    answer = () => { setCover('SEAT_DISABLED'); return Response.json({ code: 0, data: {} }); };
    await expect(send()).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    expect(sent).toEqual(['token-1 /auth/refresh-token']);
    expect(shown).toEqual([]);
  });

  it('names what still works', () => {
    expect([...PATHS_WITHOUT_NUMBER].sort()).toEqual([
      '/auth/bind-whatsapp', '/auth/email/attach/confirm', '/auth/email/attach/send-code', '/auth/email/send-code',
      '/auth/email/verification', '/auth/email/verification/confirm', '/auth/email/verification/send-code', '/auth/google',
      '/auth/google/exchange', '/auth/identify', '/auth/login', '/auth/password/reset', '/auth/permissions', '/auth/profile',
      '/auth/refresh-token', '/auth/register',
      '/billing/checkout-session', '/billing/plans', '/billing/portal-session', '/billing/subscription',
    ]);
  });

  it('is not passed by an address that looks alike', async () => {
    setConnection('waiting');
    for (const path of ['/billing/subscription/extra', '/user/contacts?x=/auth/profile', '/auth/profile/../../user/contacts']) {
      await expect(apiClient.request(path)).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    }
    expect(sent).toEqual([]);
  });

  it('uses no event of the live connection', () => {
    const handler = vi.fn();
    websocketService.onEvent('test_event', handler);
    const receive = () => (websocketService as any).handleMessage(JSON.stringify({ type: 'event', action: 'test_event', data: {} }));
    setCover('SEAT_DISABLED');
    receive();
    expect(handler).not.toHaveBeenCalled();
    setCover(null);
    receive();
    expect(handler).toHaveBeenCalledOnce();
    websocketService.offEvent('test_event', handler);
  });
});

it('handles each live event once after three connections', () => {
  const handlers = (websocketService as any).eventHandlers as Map<string, unknown[]>;
  for (let i = 0; i < 3; i += 1) signIn(1);
  expect(handlers.size).toBeGreaterThan(0);
  expect([...handlers].filter(([, list]) => list.length > 1).map(([name]) => name)).toEqual([]);
});

it('uses the renewed token for the next live connection of the same sign-in', () => {
  const service = websocketService as any;
  service.token = 'token-1';
  authService._onTokenRefreshed('renewed', LATER);
  expect(service.token).toBe('renewed');
  authService.logout();
  expect(service.token).toBeNull();
  websocketService.renewToken('late');
  expect(service.token).toBeNull();
});

describe('another tab connects another account', () => {
  const save = (id: number) => {
    localStorage.setItem(sessionKey(number), JSON.stringify(account(id)));
    window.dispatchEvent(new StorageEvent('storage', { key: sessionKey(number) }));
  };

  it('and this one stops until it is loaded again', async () => {
    localStorage.setItem(sessionKey(number), JSON.stringify(account(1)));
    authService.restoreSession(number);
    authService._saveConnected();
    setConnection('connected');
    authService.startPermissionsUpdate();
    save(2);
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    // Its timer stops too.
    expect(authService.getState().permissionsUpdateInterval).toBeNull();
    await expect(apiClient.request('/user/contacts')).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    expect(sent).toEqual([]);
  });
});

/** So that no new way past the checks appears. Each line here is a decision. */
describe('the services', () => {
  const files = (readdirSync('src/services', { recursive: true }) as string[]).filter((name) => /\.(ts|js)$/.test(name)).sort();
  const using = (pattern: RegExp) => files.filter((name) => readFileSync(`src/services/${name}`, 'utf8')
    .split('\n').some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && pattern.test(line)));

  it('start their timers with startTimer', () => {
    // authService asks for the permissions and the network, which also works while the account is not connected.
    expect(using(/\bsetInterval\(/)).toEqual(['access.ts', 'authService.ts']);
  });

  it('send their requests with apiClient', () => {
    expect(using(/\bfetch\(|XMLHttpRequest|sendBeacon|\baxios\b/)).toEqual(['apiClient.ts']);
    expect(using(/new WebSocket\(/)).toEqual(['websocketService.ts']);
  });
});
