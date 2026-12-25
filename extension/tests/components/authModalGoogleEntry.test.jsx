import { setOpenNumber } from '../../src/services/auth/sessionStore';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import AuthModal from '../../src/components/billing/AuthModal';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
import { whatsappService } from '../../src/services/whatsapp';
import * as googleSignIn from '../../src/services/auth/googleSignIn';
import { createGoogleIdTokenHandler } from '../../src/services/auth/googleAuthFlow';

const BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';
const RUNTIME_ID = 'ext-runtime-id';
const PANEL_URL = `chrome-extension://${RUNTIME_ID}/panel/index.html`;
const REDIRECT_URI = 'https://abcdefghijklmnop.chromiumapp.org/';
const CLIENT_ID = '123-abc.apps.googleusercontent.com';

const open = (detail) => act(() => {
  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail }));
});

const renderModal = () => render(
  <TranslationProvider>
    <AuthModal />
  </TranslationProvider>,
);

const jwt = (payload) =>
  `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.sig`;

beforeEach(() => {
  setOpenNumber('6580001111@c.us');
  vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
});

describe('AuthModal Google entry (desktop availability & Chrome single-flight)', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.pushState({}, '', '/');
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
    vi.spyOn(whatsappService, 'checkStatus').mockResolvedValue({ ready: false });
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('desktop configured: shows the Google button after host confirms while keeping email usable', async () => {
    window.history.pushState({}, '', '/panel/index.html?desktop=true');
    let requestId = '';
    vi.spyOn(window, 'postMessage').mockImplementation((message) => {
      if (message?.type === 'GOOGLE_OAUTH_STATUS_REQUEST') {
        requestId = message.requestId;
      }
    });

    renderModal();
    open({ mode: 'login' });

    // Before host replies: Google button is hidden, email sign-in is already usable.
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    const emailInput = screen.getByLabelText('Email');
    expect(emailInput).toBeEnabled();
    fireEvent.change(emailInput, { target: { value: 'ana@example.com' } });
    expect(emailInput).toHaveValue('ana@example.com');
    expect(requestId).not.toBe('');

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ok: true, configured: true },
        origin: window.location.origin,
        source: window,
      }));
    });

    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
  });

  it('desktop not configured: keeps the Google button hidden and allows email sign-in', async () => {
    window.history.pushState({}, '', '/panel/index.html?desktop=true');
    const login = vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(window, 'postMessage').mockImplementation((message) => {
      if (message?.type === 'GOOGLE_OAUTH_STATUS_REQUEST') {
        window.dispatchEvent(new MessageEvent('message', {
          data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: message.requestId, ok: true, configured: false },
          origin: window.location.origin,
          source: window,
        }));
      }
    });

    renderModal();
    open({ mode: 'login' });

    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(login).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it('desktop older host (no answer): settles to hidden after timeout and ignores late answers', async () => {
    vi.useFakeTimers();
    window.history.pushState({}, '', '/panel/index.html?desktop=true');
    let requestId = '';
    vi.spyOn(window, 'postMessage').mockImplementation((message) => {
      if (message?.type === 'GOOGLE_OAUTH_STATUS_REQUEST') {
        requestId = message.requestId;
      }
    });

    renderModal();
    open({ mode: 'login' });

    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeEnabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(googleSignIn.DESKTOP_AVAILABILITY_TIMEOUT_MS);
    });

    // Late answer after the timeout must be ignored because the listener was removed.
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ok: true, configured: true },
        origin: window.location.origin,
        source: window,
      }));
    });

    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it('desktop forged answer: ignores forged messages and keeps the Google button hidden', async () => {
    vi.useFakeTimers();
    window.history.pushState({}, '', '/panel/index.html?desktop=true');
    let requestId = '';
    vi.spyOn(window, 'postMessage').mockImplementation((message) => {
      if (message?.type === 'GOOGLE_OAUTH_STATUS_REQUEST') {
        requestId = message.requestId;
      }
    });

    renderModal();
    open({ mode: 'login' });

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ok: true, configured: true },
        origin: 'https://web.whatsapp.com',
        source: window,
      }));
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ok: true, configured: true },
        origin: window.location.origin,
        source: null,
      }));
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: 'FORGED', type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId, ok: true, configured: true },
        origin: window.location.origin,
        source: window,
      }));
      window.dispatchEvent(new MessageEvent('message', {
        data: { channel: BRIDGE_CHANNEL, type: 'GOOGLE_OAUTH_STATUS_RESULT', requestId: 'wrong-id-1234', ok: true, configured: true },
        origin: window.location.origin,
        source: window,
      }));
    });

    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(googleSignIn.DESKTOP_AVAILABILITY_TIMEOUT_MS);
    });
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it('desktop unmount cleans up the availability listener and timer', () => {
    window.history.pushState({}, '', '/panel/index.html?desktop=true');
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    const { unmount } = renderModal();
    open({ mode: 'login' });

    const messageCall = addSpy.mock.calls.find(([type]) => type === 'message');
    expect(messageCall).toBeDefined();
    const availabilityTimerIndices = setTimeoutSpy.mock.calls
      .map(([, delay], index) => (delay === googleSignIn.DESKTOP_AVAILABILITY_TIMEOUT_MS ? index : -1))
      .filter((index) => index >= 0);
    expect(availabilityTimerIndices).toHaveLength(1);
    const availabilityTimerId = setTimeoutSpy.mock.results[availabilityTimerIndices[0]]?.value;
    expect(availabilityTimerId).toBeDefined();
    expect(clearTimeoutSpy).not.toHaveBeenCalledWith(availabilityTimerId);

    unmount();

    expect(removeSpy).toHaveBeenCalledWith('message', messageCall?.[1]);
    expect(clearTimeoutSpy).toHaveBeenCalledWith(availabilityTimerId);
  });

  it('Chrome: reopening and clicking again while the first Google window is open blocks a second window and isolates the first token', async () => {
    const launchCalls = [];
    const handler = createGoogleIdTokenHandler({
      getRuntimeId: () => RUNTIME_ID,
      getPanelUrl: () => PANEL_URL,
      getClientId: () => CLIENT_ID,
      getRedirectUrl: () => REDIRECT_URI,
      launchWebAuthFlow: (details, callback) => {
        launchCalls.push({ url: details.url, callback });
      },
      getLastErrorMessage: () => '',
    });

    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockImplementation(
      () => new Promise((resolve, reject) => {
        handler.handleRequest({ id: RUNTIME_ID, url: PANEL_URL }, (response) => {
          try {
            resolve(googleSignIn.parseExtensionGoogleResponse(response));
          } catch (err) {
            reject(err);
          }
        });
      }),
    );
    const serverGoogle = vi.spyOn(authService, 'googleSignIn').mockResolvedValue({});

    const finishFlow = (index, email) => {
      const authUrl = new URL(launchCalls[index].url);
      const state = authUrl.searchParams.get('state') || '';
      const nonce = authUrl.searchParams.get('nonce') || '';
      const idToken = jwt({ nonce, email });
      launchCalls[index].callback(`${REDIRECT_URI}#state=${encodeURIComponent(state)}&id_token=${encodeURIComponent(idToken)}`);
      return idToken;
    };

    renderModal();
    open({ mode: 'login' });

    // First click opens Google's window.
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(launchCalls).toHaveLength(1);

    // User closes and reopens the dialog while the first Google window is still open.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    open({ mode: 'login' });

    // Second click must not open a second window and must show a clear message.
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(launchCalls).toHaveLength(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A Google sign-in window is already open. Finish or close it, then try again.',
    );

    // First window finishes later: its token must NOT sign in the reopened dialog.
    await act(async () => {
      finishFlow(0, 'stale@example.com');
    });
    expect(serverGoogle).not.toHaveBeenCalled();
    expect(handler.isInFlight()).toBe(false);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Now the user clicks again: a fresh window opens and its token completes sign-in.
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(launchCalls).toHaveLength(2);
    let freshToken = '';
    await act(async () => {
      freshToken = finishFlow(1, 'fresh@example.com');
    });
    await waitFor(() => expect(serverGoogle).toHaveBeenCalledTimes(1));
    expect(serverGoogle).toHaveBeenCalledWith(
      expect.objectContaining({ idToken: freshToken }),
      expect.anything(),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
