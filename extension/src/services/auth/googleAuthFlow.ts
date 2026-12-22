// Single-flight controller for Chrome extension Google sign-in (chrome.identity.launchWebAuthFlow).
// Kept free of global chrome.* calls so the service worker's Google handler can be unit tested.
import {
  buildGoogleIdTokenUrl,
  isValidGoogleClientId,
  parseGoogleIdTokenRedirect,
  randomUrlSafeString,
} from './googleOAuth';

export type GoogleIdTokenResponse =
  | { ok: true; idToken: string }
  | { ok: false; error: string };

export interface GoogleAuthFlowSender {
  id?: string;
  url?: string;
}

export interface GoogleAuthFlowDeps {
  getRuntimeId: () => string | undefined;
  getPanelUrl: () => string;
  getClientId: () => unknown;
  getRedirectUrl: () => string;
  hasIdentityApi?: () => boolean;
  launchWebAuthFlow: (
    details: { url: string; interactive: boolean },
    callback: (redirectUrl?: string) => void,
  ) => void;
  getLastErrorMessage: () => string;
  createNonce?: () => string;
  createState?: () => string;
  onWarn?: (message: string, detail: string) => void;
}

const isAuthorizedPanelSender = (
  sender: GoogleAuthFlowSender,
  runtimeId: string | undefined,
  panelUrl: string,
): boolean => {
  if (!runtimeId || sender.id !== runtimeId) return false;
  const senderUrl = sender.url || '';
  return (
    senderUrl === panelUrl ||
    (senderUrl.startsWith(panelUrl) && /^[?#]/.test(senderUrl.slice(panelUrl.length)))
  );
};

export function createGoogleIdTokenHandler(deps: GoogleAuthFlowDeps) {
  let activeFlow: symbol | null = null;

  const safeRespond = (
    sendResponse: (response: GoogleIdTokenResponse) => void,
    payload: GoogleIdTokenResponse,
  ) => {
    try {
      sendResponse(payload);
    } catch {
      // The requesting panel or message channel may already be closed.
    }
  };

  return {
    isInFlight: (): boolean => activeFlow !== null,

    handleRequest: (
      sender: GoogleAuthFlowSender,
      sendResponse: (response: GoogleIdTokenResponse) => void,
    ): boolean => {
      if (!isAuthorizedPanelSender(sender, deps.getRuntimeId(), deps.getPanelUrl())) {
        safeRespond(sendResponse, { ok: false, error: 'forbidden' });
        return true;
      }

      const clientId = deps.getClientId();
      const identityAvailable = deps.hasIdentityApi
        ? deps.hasIdentityApi()
        : typeof deps.launchWebAuthFlow === 'function';
      if (!isValidGoogleClientId(clientId) || !identityAvailable) {
        safeRespond(sendResponse, { ok: false, error: 'not_configured' });
        return true;
      }

      if (activeFlow !== null) {
        safeRespond(sendResponse, { ok: false, error: 'in_progress' });
        return true;
      }

      const flowToken = Symbol('google-oauth-flow');
      activeFlow = flowToken;
      let settled = false;

      const finish = (payload: GoogleIdTokenResponse) => {
        if (settled) return;
        settled = true;
        if (activeFlow === flowToken) {
          activeFlow = null;
        }
        safeRespond(sendResponse, payload);
      };

      try {
        const nonce = (deps.createNonce ?? randomUrlSafeString)();
        const state = (deps.createState ?? randomUrlSafeString)();
        const redirectUri = deps.getRedirectUrl();
        const url = buildGoogleIdTokenUrl({ clientId, redirectUri, nonce, state });

        deps.launchWebAuthFlow({ url, interactive: true }, (redirectUrl) => {
          const lastError = deps.getLastErrorMessage();
          if (lastError || !redirectUrl) {
            // Chrome reports a closed window as "The user did not approve access."; anything else
            // (no network, a redirect URI Google rejects) is a failure the user should see.
            const cancelled = /did not approve|user cancel|closed/i.test(lastError);
            deps.onWarn?.('[WAPro] Google sign-in did not finish:', lastError || 'no redirect');
            finish({ ok: false, error: cancelled ? 'cancelled' : 'failed' });
            return;
          }
          const result = parseGoogleIdTokenRedirect(redirectUrl, { state, nonce, redirectUri });
          finish(result.ok ? { ok: true, idToken: result.idToken } : { ok: false, error: result.error });
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error || 'launch failed');
        deps.onWarn?.('[WAPro] Google sign-in failed to start:', detail);
        finish({ ok: false, error: 'failed' });
      }

      return true;
    },
  };
}
