'use strict';

// Google sign-in for the desktop app (contract §4.1 item 9): opens Google in the system browser
// with an OAuth "installed app" request (loopback redirect + PKCE), waits for the redirect on
// 127.0.0.1, and returns the authorization code. The panel sends the code, verifier and redirect
// URI to POST /api/auth/google/exchange; the server holds the client secret.

const http = require('node:http');
const crypto = require('node:crypto');

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const CALLBACK_PATH = '/oauth2/callback';
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const CLIENT_ID_PATTERN = /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/;
const LOGIN_HINT_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

const base64Url = (buffer) =>
  buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function createPkcePair() {
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

// The desktop OAuth client ID: WA_PRO_GOOGLE_DESKTOP_CLIENT_ID, else package.json
// "wapro.googleDesktopClientId". Empty when not configured.
function resolveDesktopClientId(env = process.env, packageJson = safeRequirePackageJson()) {
  const candidates = [env.WA_PRO_GOOGLE_DESKTOP_CLIENT_ID, packageJson?.wapro?.googleDesktopClientId];
  for (const value of candidates) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (CLIENT_ID_PATTERN.test(trimmed)) return trimmed;
  }
  return '';
}

function isDesktopGoogleConfigured(env = process.env, packageJson = safeRequirePackageJson()) {
  return resolveDesktopClientId(env, packageJson) !== '';
}

function getDesktopGoogleStatus(env = process.env, packageJson = safeRequirePackageJson()) {
  return { ok: true, configured: isDesktopGoogleConfigured(env, packageJson) };
}

function safeRequirePackageJson() {
  try {
    return require('../package.json');
  } catch {
    return null;
  }
}

function buildAuthorizationUrl({ clientId, redirectUri, codeChallenge, state, loginHint }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    prompt: 'select_account',
  });
  // After an email check, suggest the account whose address was just verified.
  if (typeof loginHint === 'string' && LOGIN_HINT_PATTERN.test(loginHint)) {
    params.set('login_hint', loginHint);
  }
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

// Static page shown in the browser after the redirect (no request data is echoed). Sign-in
// finishes in WAPro, which may still ask for an email code, so the page does not say "signed in".
const RESULT_MESSAGES = {
  done: [
    ['en', 'Return to WAPro to finish signing in. You can close this window.'],
    ['zh', '请返回 WAPro 完成登录。可以关闭此窗口。'],
    ['es', 'Vuelve a WAPro para terminar de iniciar sesión. Puedes cerrar esta ventana.'],
    ['pt', 'Volte ao WAPro para concluir o login. Você pode fechar esta janela.'],
  ],
  cancelled: [
    ['en', 'Sign-in was cancelled. You can close this window.'],
    ['zh', '登录已取消。可以关闭此窗口。'],
    ['es', 'Se canceló el inicio de sesión. Puedes cerrar esta ventana.'],
    ['pt', 'O login foi cancelado. Você pode fechar esta janela.'],
  ],
  failed: [
    ['en', 'Google could not complete sign-in. Return to WAPro and try again.'],
    ['zh', 'Google 未能完成登录。请返回 WAPro 重试。'],
    ['es', 'Google no pudo completar el inicio de sesión. Vuelve a WAPro e inténtalo de nuevo.'],
    ['pt', 'O Google não conseguiu concluir o login. Volte ao WAPro e tente novamente.'],
  ],
};
const RESULT_PAGE = (kind) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>WAPro</title>
<style>body{font-family:-apple-system,Segoe UI,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;color:#16132B}p{margin:4px 0}</style>
</head><body>${RESULT_MESSAGES[kind].map(([lang, text]) => `<p lang="${lang}">${text}</p>`).join('')}</body></html>`;

class GoogleSignInError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

// One sign-in at a time; starting another cancels the previous one.
let activeFlow = null;

function cancelActiveFlow() {
  if (activeFlow) activeFlow.cancel('cancelled');
}

/**
 * Runs one loopback authorization.
 * @param {{ clientId: string, openExternal: (url: string) => Promise<void> | void, timeoutMs?: number, loginHint?: string }} options
 * @returns {Promise<{ code: string, codeVerifier: string, redirectUri: string }>}
 * Rejects with GoogleSignInError reason 'cancelled' (user or app), 'timeout', 'not_configured' or 'failed'.
 */
function authorizeWithLoopback({ clientId, openExternal, timeoutMs = DEFAULT_TIMEOUT_MS, loginHint }) {
  if (!CLIENT_ID_PATTERN.test(clientId || '')) {
    return Promise.reject(new GoogleSignInError('not_configured'));
  }
  cancelActiveFlow();

  return new Promise((resolve, reject) => {
    const { codeVerifier, codeChallenge } = createPkcePair();
    const state = base64Url(crypto.randomBytes(16));
    let redirectUri = '';
    let settled = false;
    let timer = null;

    const server = http.createServer((request, response) => {
      try {
        handleCallback(request, response);
      } catch {
        // Malformed request: answer it and keep waiting for the real redirect.
        if (!response.headersSent) response.writeHead(400);
        response.end();
      }
    });

    function handleCallback(request, response) {
      // Only the browser's GET of our callback, addressed to this exact loopback host and port
      // (a page that reached the port through another host name is refused).
      const expectedHost = `127.0.0.1:${server.address()?.port}`;
      const target = request.url || '';
      // Origin-form only ("/path?query"): not "//host/...", not an absolute URL.
      if (request.method !== 'GET' || request.headers.host !== expectedHost || !target.startsWith('/') || target.startsWith('//')) {
        response.writeHead(400).end();
        return;
      }
      // The raw path must be exactly the callback path (no normalization by the URL parser).
      if (target.split('?')[0] !== CALLBACK_PATH) {
        response.writeHead(404).end();
        return;
      }
      const url = new URL(target, `http://${expectedHost}`);
      if (url.origin !== `http://${expectedHost}` || url.pathname !== CALLBACK_PATH) {
        response.writeHead(404).end();
        return;
      }
      // A request without our state is not our redirect (another page probing the port).
      if (url.searchParams.get('state') !== state) {
        response.writeHead(400, { 'Content-Type': 'text/plain' }).end('Invalid state');
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      // The page is sent completely before the server closes its connections.
      if (error || !code) {
        const reason = error === 'access_denied' || !error ? 'cancelled' : 'failed';
        response.end(RESULT_PAGE(reason), () => finish(new GoogleSignInError(reason)));
        return;
      }
      response.end(RESULT_PAGE('done'), () => finish(null, { code, codeVerifier, redirectUri }));
    }

    const flow = {
      cancel: (reason) => finish(new GoogleSignInError(reason)),
    };
    activeFlow = flow;

    function finish(error, result) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (activeFlow === flow) activeFlow = null;
      server.close();
      // Let the browser's keep-alive connection go so the port is released.
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      if (error) reject(error);
      else resolve(result);
    }

    server.on('error', () => finish(new GoogleSignInError('failed')));
    server.listen(0, '127.0.0.1', async () => {
      // Cancelled (or replaced) before the port was ready: do not open the browser.
      if (settled) return;
      const address = server.address();
      redirectUri = `http://127.0.0.1:${address.port}${CALLBACK_PATH}`;
      timer = setTimeout(() => finish(new GoogleSignInError('timeout')), timeoutMs);
      try {
        await openExternal(buildAuthorizationUrl({ clientId, redirectUri, codeChallenge, state, loginHint }));
      } catch {
        finish(new GoogleSignInError('failed'));
      }
    });
  });
}

module.exports = {
  CALLBACK_PATH,
  GoogleSignInError,
  authorizeWithLoopback,
  buildAuthorizationUrl,
  cancelActiveFlow,
  createPkcePair,
  getDesktopGoogleStatus,
  isDesktopGoogleConfigured,
  resolveDesktopClientId,
};
