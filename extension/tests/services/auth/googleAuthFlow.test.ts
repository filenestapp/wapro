import { describe, expect, it, vi } from 'vitest';
import { createGoogleIdTokenHandler, type GoogleIdTokenResponse } from '../../../src/services/auth/googleAuthFlow';

const CLIENT_ID = '123-abc.apps.googleusercontent.com';
const RUNTIME_ID = 'ext-runtime-id';
const PANEL_URL = `chrome-extension://${RUNTIME_ID}/panel/index.html`;
const REDIRECT_URI = 'https://abcdefghijklmnop.chromiumapp.org/';

const jwt = (payload: Record<string, unknown>) =>
  `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.sig`;

type LaunchCall = {
  url: string;
  callback: (redirectUrl?: string) => void;
};

function createHarness(overrides: {
  clientId?: unknown;
  hasIdentityApi?: boolean;
  launchImpl?: (details: { url: string; interactive: boolean }, callback: (redirectUrl?: string) => void) => void;
} = {}) {
  const calls: LaunchCall[] = [];
  let lastError = '';
  const launchWebAuthFlow = vi.fn((details: { url: string; interactive: boolean }, callback: (redirectUrl?: string) => void) => {
    calls.push({ url: details.url, callback });
    if (overrides.launchImpl) {
      overrides.launchImpl(details, callback);
    }
  });
  const onWarn = vi.fn();

  const handler = createGoogleIdTokenHandler({
    getRuntimeId: () => RUNTIME_ID,
    getPanelUrl: () => PANEL_URL,
    getClientId: () => ('clientId' in overrides ? overrides.clientId : CLIENT_ID),
    getRedirectUrl: () => REDIRECT_URI,
    hasIdentityApi: () => ('hasIdentityApi' in overrides ? Boolean(overrides.hasIdentityApi) : true),
    launchWebAuthFlow,
    getLastErrorMessage: () => lastError,
    onWarn,
  });

  const completeWithToken = (callIndex: number, email: string) => {
    const call = calls[callIndex];
    const authUrl = new URL(call.url);
    const state = authUrl.searchParams.get('state') || '';
    const nonce = authUrl.searchParams.get('nonce') || '';
    const idToken = jwt({ nonce, email });
    lastError = '';
    call.callback(`${REDIRECT_URI}#state=${encodeURIComponent(state)}&id_token=${encodeURIComponent(idToken)}`);
    return idToken;
  };

  const completeWithError = (callIndex: number, errorMessage: string, redirectUrl?: string) => {
    lastError = errorMessage;
    calls[callIndex].callback(redirectUrl);
    lastError = '';
  };

  return { handler, calls, launchWebAuthFlow, completeWithToken, completeWithError, onWarn };
}

describe('Chrome Google ID token single-flight handler', () => {
  it('rejects unauthorized senders without touching an in-flight flow', () => {
    const { handler, launchWebAuthFlow } = createHarness();
    const first = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, first);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
    expect(handler.isInFlight()).toBe(true);

    const wrongId = vi.fn();
    handler.handleRequest({ id: 'other-ext', url: PANEL_URL }, wrongId);
    expect(wrongId).toHaveBeenCalledWith({ ok: false, error: 'forbidden' });

    const contentScript = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: 'https://web.whatsapp.com/' }, contentScript);
    expect(contentScript).toHaveBeenCalledWith({ ok: false, error: 'forbidden' });

    const spoofedPrefix = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: `${PANEL_URL}.evil` }, spoofedPrefix);
    expect(spoofedPrefix).toHaveBeenCalledWith({ ok: false, error: 'forbidden' });

    expect(handler.isInFlight()).toBe(true);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
  });

  it('rejects unconfigured client ID or missing identity API', () => {
    const noClient = createHarness({ clientId: '' });
    const res1 = vi.fn();
    noClient.handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, res1);
    expect(res1).toHaveBeenCalledWith({ ok: false, error: 'not_configured' });
    expect(noClient.launchWebAuthFlow).not.toHaveBeenCalled();

    const noIdentity = createHarness({ hasIdentityApi: false });
    const res2 = vi.fn();
    noIdentity.handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, res2);
    expect(res2).toHaveBeenCalledWith({ ok: false, error: 'not_configured' });
    expect(noIdentity.launchWebAuthFlow).not.toHaveBeenCalled();
  });

  it('blocks a second concurrent request and delivers the ID token only to the first requester', () => {
    const { handler, launchWebAuthFlow, completeWithToken } = createHarness();
    const responseA = vi.fn();
    const responseB = vi.fn();

    handler.handleRequest({ id: RUNTIME_ID, url: `${PANEL_URL}?tab=1` }, responseA);
    handler.handleRequest({ id: RUNTIME_ID, url: `${PANEL_URL}?tab=2` }, responseB);

    expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
    expect(responseB).toHaveBeenCalledTimes(1);
    expect(responseB).toHaveBeenCalledWith({ ok: false, error: 'in_progress' });
    expect(responseA).not.toHaveBeenCalled();

    const tokenA = completeWithToken(0, 'first@example.com');
    expect(handler.isInFlight()).toBe(false);
    expect(responseA).toHaveBeenCalledTimes(1);
    expect(responseA).toHaveBeenCalledWith({ ok: true, idToken: tokenA });
    // Second requester never receives the first flow's token.
    expect(responseB).toHaveBeenCalledTimes(1);

    // After completion, a new request can open a fresh flow and receive its own token.
    const responseB2 = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: `${PANEL_URL}?tab=2` }, responseB2);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(2);
    const tokenB = completeWithToken(1, 'second@example.com');
    expect(responseB2).toHaveBeenCalledWith({ ok: true, idToken: tokenB });
    expect(handler.isInFlight()).toBe(false);
  });

  it('releases the in-flight state and allows retry after user cancellation', () => {
    const { handler, launchWebAuthFlow, completeWithError, completeWithToken, calls } = createHarness();

    // Cancelled via Chrome lastError (window closed).
    const first = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, first);
    completeWithError(0, 'The user did not approve access.');
    expect(first).toHaveBeenCalledWith({ ok: false, error: 'cancelled' });
    expect(handler.isInFlight()).toBe(false);

    // Cancelled via OAuth redirect error=access_denied.
    const second = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, second);
    const state = new URL(calls[1].url).searchParams.get('state') || '';
    calls[1].callback(`${REDIRECT_URI}#error=access_denied&state=${encodeURIComponent(state)}`);
    expect(second).toHaveBeenCalledWith({ ok: false, error: 'cancelled' });
    expect(handler.isInFlight()).toBe(false);

    // Retry succeeds.
    const third = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, third);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(3);
    const token = completeWithToken(2, 'retry@example.com');
    expect(third).toHaveBeenCalledWith({ ok: true, idToken: token });
  });

  it('releases the in-flight state and allows retry after flow failure or invalid redirect', () => {
    const { handler, launchWebAuthFlow, completeWithError, completeWithToken, calls } = createHarness();

    const first = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, first);
    completeWithError(0, 'Authorization page could not be loaded.');
    expect(first).toHaveBeenCalledWith({ ok: false, error: 'failed' });
    expect(handler.isInFlight()).toBe(false);

    // Redirect with mismatched state.
    const second = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, second);
    calls[1].callback(`${REDIRECT_URI}#state=wrong&id_token=abc`);
    expect(second).toHaveBeenCalledWith({ ok: false, error: 'state_mismatch' });
    expect(handler.isInFlight()).toBe(false);

    // Retry succeeds.
    const third = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, third);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(3);
    const token = completeWithToken(2, 'after-fail@example.com');
    expect(third).toHaveBeenCalledWith({ ok: true, idToken: token });
  });

  it('releases the in-flight state if launchWebAuthFlow throws synchronously', () => {
    let shouldThrow = true;
    const { handler, launchWebAuthFlow, completeWithToken } = createHarness({
      launchImpl: () => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('launchWebAuthFlow synchronous failure');
        }
      },
    });

    const first = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, first);
    expect(first).toHaveBeenCalledWith({ ok: false, error: 'failed' });
    expect(handler.isInFlight()).toBe(false);

    const second = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, second);
    expect(launchWebAuthFlow).toHaveBeenCalledTimes(2);
    const token = completeWithToken(1, 'after-throw@example.com');
    expect(second).toHaveBeenCalledWith({ ok: true, idToken: token });
  });

  it('keeps working even if the first requester channel throws on sendResponse', () => {
    const { handler, completeWithToken } = createHarness();
    const throwingResponse = vi.fn((_res: GoogleIdTokenResponse) => {
      throw new Error('Receiving end does not exist');
    });

    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, throwingResponse);
    expect(() => completeWithToken(0, 'gone@example.com')).not.toThrow();
    expect(handler.isInFlight()).toBe(false);

    const next = vi.fn();
    handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, next);
    const token = completeWithToken(1, 'next@example.com');
    expect(next).toHaveBeenCalledWith({ ok: true, idToken: token });
  });

  it('does not block attempts after a service worker restart (new handler instance)', () => {
    const firstWorker = createHarness();
    firstWorker.handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, vi.fn());
    expect(firstWorker.handler.isInFlight()).toBe(true);

    // Simulated worker restart creates a fresh in-memory handler.
    const restartedWorker = createHarness();
    expect(restartedWorker.handler.isInFlight()).toBe(false);
    const afterRestart = vi.fn();
    restartedWorker.handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, afterRestart);
    const token = restartedWorker.completeWithToken(0, 'restarted@example.com');
    expect(afterRestart).toHaveBeenCalledWith({ ok: true, idToken: token });
  });
});
