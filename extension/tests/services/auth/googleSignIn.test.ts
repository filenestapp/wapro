import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_AVAILABILITY_TIMEOUT_MS,
  GoogleSignInError,
  checkGoogleSignInAvailable,
  isGoogleSignInAvailable,
  parseExtensionGoogleResponse,
} from '../../../src/services/auth/googleSignIn';

const BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';

function enterDesktopRuntime() {
  window.history.pushState({}, '', '/panel/index.html?desktop=true');
}

describe('googleSignIn desktop availability and Chrome response mapping', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('isGoogleSignInAvailable returns false synchronously on desktop runtime', () => {
    enterDesktopRuntime();
    expect(isGoogleSignInAvailable()).toBe(false);
  });

  it('resolves true on desktop when the host replies with configured: true', async () => {
    enterDesktopRuntime();
    const postSpy = vi.spyOn(window, 'postMessage').mockImplementation((message: any, targetOrigin: string) => {
      expect(targetOrigin).toBe(window.location.origin);
      expect(message).toMatchObject({
        channel: BRIDGE_CHANNEL,
        type: 'GOOGLE_OAUTH_STATUS_REQUEST',
      });
      expect(typeof message.requestId).toBe('string');
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          channel: BRIDGE_CHANNEL,
          type: 'GOOGLE_OAUTH_STATUS_RESULT',
          requestId: message.requestId,
          ok: true,
          configured: true,
        },
        origin: window.location.origin,
        source: window,
      }));
    });

    await expect(checkGoogleSignInAvailable()).resolves.toBe(true);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('resolves false on desktop when the host replies with configured: false', async () => {
    enterDesktopRuntime();
    vi.spyOn(window, 'postMessage').mockImplementation((message: any) => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          channel: BRIDGE_CHANNEL,
          type: 'GOOGLE_OAUTH_STATUS_RESULT',
          requestId: message.requestId,
          ok: true,
          configured: false,
        },
        origin: window.location.origin,
        source: window,
      }));
    });

    await expect(checkGoogleSignInAvailable()).resolves.toBe(false);
  });

  it('settles to false after a short bound when an older desktop host never answers', async () => {
    vi.useFakeTimers();
    enterDesktopRuntime();
    let capturedRequestId = '';
    vi.spyOn(window, 'postMessage').mockImplementation((message: any) => {
      capturedRequestId = message.requestId;
    });

    const pending = checkGoogleSignInAvailable();
    expect(capturedRequestId.length).toBeGreaterThanOrEqual(8);

    await vi.advanceTimersByTimeAsync(DESKTOP_AVAILABILITY_TIMEOUT_MS);
    await expect(pending).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores forged status answers (wrong origin, source, channel, requestId or ok flag)', async () => {
    vi.useFakeTimers();
    enterDesktopRuntime();
    let capturedRequestId = '';
    vi.spyOn(window, 'postMessage').mockImplementation((message: any) => {
      capturedRequestId = message.requestId;
    });

    const pending = checkGoogleSignInAvailable();

    // Wrong origin.
    window.dispatchEvent(new MessageEvent('message', {
      data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: capturedRequestId, ok: true, configured: true },
      origin: 'https://web.whatsapp.com',
      source: window,
    }));
    // Wrong source (not window).
    window.dispatchEvent(new MessageEvent('message', {
      data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: capturedRequestId, ok: true, configured: true },
      origin: window.location.origin,
      source: null,
    }));
    // Wrong channel.
    window.dispatchEvent(new MessageEvent('message', {
      data: { channel: 'OTHER_CHANNEL', type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: capturedRequestId, ok: true, configured: true },
      origin: window.location.origin,
      source: window,
    }));
    // Wrong requestId.
    window.dispatchEvent(new MessageEvent('message', {
      data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: 'forged-request-id', ok: true, configured: true },
      origin: window.location.origin,
      source: window,
    }));

    // After all forged messages are ignored, the real host answer (or timeout) decides.
    await vi.advanceTimersByTimeAsync(DESKTOP_AVAILABILITY_TIMEOUT_MS);
    await expect(pending).resolves.toBe(false);

    // Also verify ok: false with configured: true is treated as unavailable.
    const pendingNotOk = checkGoogleSignInAvailable();
    window.dispatchEvent(new MessageEvent('message', {
      data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: capturedRequestId, ok: false, configured: true },
      origin: window.location.origin,
      source: window,
    }));
    await expect(pendingNotOk).resolves.toBe(false);
  });

  it('removes its listener and clears its timer when aborted', async () => {
    vi.useFakeTimers();
    enterDesktopRuntime();
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const controller = new AbortController();
    const pending = checkGoogleSignInAvailable({ signal: controller.signal });

    const messageCall = addSpy.mock.calls.find(([type]) => type === 'message');
    expect(messageCall).toBeDefined();
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();
    await expect(pending).resolves.toBe(false);
    expect(removeSpy).toHaveBeenCalledWith('message', messageCall?.[1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('maps Chrome service worker responses including in_progress', () => {
    expect(parseExtensionGoogleResponse({ ok: true, idToken: 'tok-1' })).toEqual({
      kind: 'idToken',
      idToken: 'tok-1',
    });

    for (const [error, expectedReason] of [
      ['in_progress', 'in_progress'],
      ['cancelled', 'cancelled'],
      ['not_configured', 'not_configured'],
      ['timeout', 'timeout'],
      ['state_mismatch', 'failed'],
      [undefined, 'failed'],
    ] as const) {
      let caught: unknown;
      try {
        parseExtensionGoogleResponse({ ok: false, error });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(GoogleSignInError);
      expect((caught as GoogleSignInError).reason).toBe(expectedReason);
    }
  });
});
