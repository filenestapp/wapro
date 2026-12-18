// Pure helpers for Google sign-in in the extension (chrome.identity.launchWebAuthFlow,
// OpenID Connect implicit flow for an ID token). Used by the background service worker; kept free
// of chrome.* so they can be unit tested.

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const CLIENT_ID_PATTERN = /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/;

export const isValidGoogleClientId = (value: unknown): value is string =>
  typeof value === 'string' && CLIENT_ID_PATTERN.test(value);

export const randomUrlSafeString = (bytes = 32): string => {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  let binary = '';
  buffer.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const buildGoogleIdTokenUrl = (options: { clientId: string; redirectUri: string; nonce: string; state: string }): string => {
  const params = new URLSearchParams({
    client_id: options.clientId,
    response_type: 'id_token',
    redirect_uri: options.redirectUri,
    scope: 'openid email profile',
    nonce: options.nonce,
    state: options.state,
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
};

// The decoded payload of a JWT, or null. Only for reading claims the client needs (email, nonce);
// the server verifies the signature.
export const decodeJwtPayload = (token: string): Record<string, unknown> | null => {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

export type GoogleRedirectResult =
  | { ok: true; idToken: string }
  | { ok: false; error: 'cancelled' | 'state_mismatch' | 'nonce_mismatch' | 'missing_token' | string };

// Reads the ID token from the redirect URL launchWebAuthFlow returns and checks state and nonce.
// The redirect must be our callback (same origin and path as redirectUri) and carry our state
// before anything else in it is read.
export const parseGoogleIdTokenRedirect = (
  redirectUrl: string,
  expected: { state: string; nonce: string; redirectUri?: string },
): GoogleRedirectResult => {
  let fragment: URLSearchParams;
  try {
    const url = new URL(redirectUrl);
    if (expected.redirectUri) {
      const callback = new URL(expected.redirectUri);
      if (url.origin !== callback.origin || url.pathname !== callback.pathname) {
        return { ok: false, error: 'state_mismatch' };
      }
    }
    fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  } catch {
    return { ok: false, error: 'missing_token' };
  }
  if (fragment.get('state') !== expected.state) return { ok: false, error: 'state_mismatch' };
  const error = fragment.get('error');
  if (error) return { ok: false, error: error === 'access_denied' ? 'cancelled' : error };
  const idToken = fragment.get('id_token');
  if (!idToken) return { ok: false, error: 'missing_token' };
  if (decodeJwtPayload(idToken)?.nonce !== expected.nonce) return { ok: false, error: 'nonce_mismatch' };
  return { ok: true, idToken };
};

// The email claim of a Google ID token, or '' (used to address the verification code).
export const emailFromIdToken = (idToken: string): string => {
  const email = decodeJwtPayload(idToken)?.email;
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+$/.test(email.trim()) ? email.trim() : '';
};
