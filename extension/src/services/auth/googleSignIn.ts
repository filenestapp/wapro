// Starts Google sign-in from the panel and returns what the server needs:
// - Chrome: an ID token from the background service worker (chrome.identity.launchWebAuthFlow);
// - desktop app: an authorization code from the desktop host (system browser, loopback + PKCE),
//   exchanged by the server at POST /api/auth/google/exchange.
import { isDesktopPanelRuntime } from '../../utils/desktopPanelBridge';
import { isValidGoogleClientId, randomUrlSafeString } from './googleOAuth';

export const GOOGLE_ID_TOKEN_MESSAGE = 'GOOGLE_ID_TOKEN';
const DESKTOP_BRIDGE_CHANNEL = 'WA_PRO_DESKTOP_PANEL_BRIDGE';
const DESKTOP_REQUEST = 'GOOGLE_OAUTH_REQUEST';
const DESKTOP_RESULT = 'GOOGLE_OAUTH_RESULT';
const DESKTOP_CANCEL = 'GOOGLE_OAUTH_CANCEL';
// The user picks an account in the browser; give up after the desktop host's own timeout.
const DESKTOP_TIMEOUT_MS = 5 * 60 * 1000 + 5000;

export type GoogleCredential =
  | { kind: 'idToken'; idToken: string }
  | { kind: 'desktopCode'; code: string; codeVerifier: string; redirectUri: string };

export class GoogleSignInError extends Error {
  // 'cancelled': the user closed the window; 'timeout': no answer in time; 'not_configured': no
  // client ID; 'failed': anything else.
  constructor(public reason: 'cancelled' | 'timeout' | 'not_configured' | 'failed', message?: string) {
    super(message || reason);
    this.name = 'GoogleSignInError';
  }
}

// The Google OAuth web client ID for the extension, injected at build time.
export const getExtensionGoogleClientId = (): string => {
  const value = (globalThis as any).__WA_PLUS_GOOGLE_CLIENT_ID;
  return isValidGoogleClientId(value) ? value : '';
};

const hasChromeRuntime = (): boolean =>
  typeof chrome !== 'undefined' && !!chrome.runtime?.id && typeof chrome.runtime.sendMessage === 'function';

// Whether a Google button should be shown. The desktop host reports "not configured" itself.
export const isGoogleSignInAvailable = (): boolean =>
  isDesktopPanelRuntime() || (hasChromeRuntime() && !!getExtensionGoogleClientId());

const requestExtensionIdToken = async (): Promise<GoogleCredential> => {
  const clientId = getExtensionGoogleClientId();
  if (!clientId || !hasChromeRuntime()) throw new GoogleSignInError('not_configured');
  // The service worker uses its own build-time client ID; the panel only asks.
  const response = await chrome.runtime.sendMessage({ type: GOOGLE_ID_TOKEN_MESSAGE });
  if (response?.ok && typeof response.idToken === 'string') {
    return { kind: 'idToken', idToken: response.idToken };
  }
  throw new GoogleSignInError(response?.error === 'cancelled' ? 'cancelled' : 'failed', response?.error);
};

const toReason = (error: unknown): GoogleSignInError['reason'] =>
  error === 'cancelled' || error === 'timeout' || error === 'not_configured' ? error : 'failed';

// The desktop request waiting for the browser, so the dialog can cancel exactly that one.
let pendingDesktopRequestId: string | null = null;

const requestDesktopCode = (loginHint?: string): Promise<GoogleCredential> =>
  new Promise((resolve, reject) => {
    const requestId = randomUrlSafeString(16);
    pendingDesktopRequestId = requestId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (pendingDesktopRequestId === requestId) pendingDesktopRequestId = null;
      window.removeEventListener('message', onMessage);
      if (timer) clearTimeout(timer);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        data?.channel !== DESKTOP_BRIDGE_CHANNEL ||
        data?.type !== DESKTOP_RESULT ||
        data?.requestId !== requestId
      ) {
        return;
      }
      cleanup();
      if (data.ok && typeof data.code === 'string' && typeof data.codeVerifier === 'string' && typeof data.redirectUri === 'string') {
        resolve({ kind: 'desktopCode', code: data.code, codeVerifier: data.codeVerifier, redirectUri: data.redirectUri });
        return;
      }
      reject(new GoogleSignInError(toReason(data.error), data.error));
    };
    window.addEventListener('message', onMessage);
    timer = setTimeout(() => {
      // Tell the host to stop waiting for this request, then give up here.
      window.postMessage({ channel: DESKTOP_BRIDGE_CHANNEL, type: DESKTOP_CANCEL, requestId }, window.location.origin);
      cleanup();
      reject(new GoogleSignInError('timeout'));
    }, DESKTOP_TIMEOUT_MS);
    window.postMessage(
      { channel: DESKTOP_BRIDGE_CHANNEL, type: DESKTOP_REQUEST, requestId, ...(loginHint ? { loginHint } : {}) },
      window.location.origin,
    );
  });

// loginHint (desktop): suggest the Google account whose email was just verified.
export const requestGoogleCredential = (options: { loginHint?: string } = {}): Promise<GoogleCredential> =>
  isDesktopPanelRuntime() ? requestDesktopCode(options.loginHint) : requestExtensionIdToken();

// Stops a desktop sign-in that is waiting for the browser (the dialog was closed). Chrome's own
// window is closed by the user, so there is nothing to do there.
export const cancelGoogleCredentialRequest = (): void => {
  if (isDesktopPanelRuntime() && pendingDesktopRequestId) {
    window.postMessage(
      { channel: DESKTOP_BRIDGE_CHANNEL, type: DESKTOP_CANCEL, requestId: pendingDesktopRequestId },
      window.location.origin,
    );
  }
};
