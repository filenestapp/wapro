import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const http = require('node:http');
const {
  authorizeWithLoopback,
  buildAuthorizationUrl,
  cancelActiveFlow,
  createPkcePair,
  resolveDesktopClientId,
} = require('../src/google-oauth.cjs');

const CLIENT_ID = '123-abc.apps.googleusercontent.com';

// Plays the browser: reads the authorization URL and calls the loopback redirect.
const browserThatRedirects = (makeQuery) => async (authorizationUrl) => {
  const url = new URL(authorizationUrl);
  const redirect = new URL(url.searchParams.get('redirect_uri'));
  const query = makeQuery(url.searchParams);
  setTimeout(() => {
    fetch(`${redirect}?${new URLSearchParams(query)}`).catch(() => {});
  }, 0);
};

test('PKCE challenge is the S256 hash of the verifier', () => {
  const { codeVerifier, codeChallenge } = createPkcePair();
  assert.match(codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  const expected = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  assert.equal(codeChallenge, expected);
});

test('authorization URL asks for an OpenID code with PKCE on the loopback redirect', () => {
  const url = new URL(buildAuthorizationUrl({
    clientId: CLIENT_ID,
    redirectUri: 'http://127.0.0.1:5000/oauth2/callback',
    codeChallenge: 'challenge',
    state: 'state-1',
  }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:5000/oauth2/callback');
});

test('client ID comes from the environment, then package.json, and must look like a Google client ID', () => {
  assert.equal(resolveDesktopClientId({ WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: ` ${CLIENT_ID} ` }, null), CLIENT_ID);
  assert.equal(resolveDesktopClientId({}, { wapro: { googleDesktopClientId: CLIENT_ID } }), CLIENT_ID);
  assert.equal(resolveDesktopClientId({ WA_PRO_GOOGLE_DESKTOP_CLIENT_ID: 'not-a-client' }, { wapro: { googleDesktopClientId: '' } }), '');
});

test('loopback flow returns the code, verifier and redirect URI', async () => {
  let challenge = '';
  const result = await authorizeWithLoopback({
    clientId: CLIENT_ID,
    openExternal: browserThatRedirects((params) => {
      challenge = params.get('code_challenge');
      return { state: params.get('state'), code: 'auth-code' };
    }),
  });
  assert.equal(result.code, 'auth-code');
  assert.match(result.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/oauth2\/callback$/);
  assert.equal(crypto.createHash('sha256').update(result.codeVerifier).digest('base64url'), challenge);
});

test('a redirect with the wrong state is ignored', async () => {
  await assert.rejects(
    authorizeWithLoopback({
      clientId: CLIENT_ID,
      timeoutMs: 300,
      openExternal: browserThatRedirects(() => ({ state: 'forged', code: 'stolen' })),
    }),
    (error) => error.reason === 'timeout',
  );
});

test('a denied consent is reported as cancelled', async () => {
  await assert.rejects(
    authorizeWithLoopback({
      clientId: CLIENT_ID,
      openExternal: browserThatRedirects((params) => ({ state: params.get('state'), error: 'access_denied' })),
    }),
    (error) => error.reason === 'cancelled',
  );
});

test('without a client ID nothing is opened', async () => {
  let opened = false;
  await assert.rejects(
    authorizeWithLoopback({ clientId: '', openExternal: () => { opened = true; } }),
    (error) => error.reason === 'not_configured',
  );
  assert.equal(opened, false);
});

test('authorization URL suggests a verified email as login_hint, and ignores anything else', () => {
  const base = { clientId: CLIENT_ID, redirectUri: 'http://127.0.0.1:5000/oauth2/callback', codeChallenge: 'c', state: 's' };
  assert.equal(new URL(buildAuthorizationUrl({ ...base, loginHint: 'ana@example.com' })).searchParams.get('login_hint'), 'ana@example.com');
  assert.equal(new URL(buildAuthorizationUrl({ ...base, loginHint: 'not an email' })).searchParams.get('login_hint'), null);
});

// Sends a raw request to the loopback server with a chosen method and Host header.
const rawRequest = (redirect, { method = 'GET', host, path }) => new Promise((resolve) => {
  const request = http.request({ host: '127.0.0.1', port: redirect.port, method, path, headers: host ? { Host: host } : {} }, (response) => {
    response.resume();
    resolve(response.statusCode);
  });
  request.on('error', () => resolve(0));
  request.end();
});

test('the callback refuses other methods, other Host names and malformed targets, then still accepts the real redirect', async () => {
  const statuses = [];
  const result = await authorizeWithLoopback({
    clientId: CLIENT_ID,
    openExternal: async (authorizationUrl) => {
      const url = new URL(authorizationUrl);
      const redirect = new URL(url.searchParams.get('redirect_uri'));
      const state = url.searchParams.get('state');
      const path = `${redirect.pathname}?state=${state}&code=bad`;
      setTimeout(async () => {
        statuses.push(await rawRequest(redirect, { method: 'POST', path }));
        statuses.push(await rawRequest(redirect, { host: `evil.example:${redirect.port}`, path }));
        statuses.push(await rawRequest(redirect, { path: `http://evil.example${path}` }));
        statuses.push(await rawRequest(redirect, { path: '/%%%' }));
        await fetch(`${redirect}?${new URLSearchParams({ state, code: 'good' })}`).catch(() => {});
      }, 0);
    },
  });
  assert.deepEqual(statuses, [400, 400, 400, 404]);
  assert.equal(result.code, 'good');
});

test('cancelling stops the flow and releases the port', async () => {
  let redirect;
  const flow = authorizeWithLoopback({
    clientId: CLIENT_ID,
    openExternal: (authorizationUrl) => {
      redirect = new URL(new URL(authorizationUrl).searchParams.get('redirect_uri'));
      setTimeout(cancelActiveFlow, 0);
    },
  });
  await assert.rejects(flow, (error) => error.reason === 'cancelled');
  await assert.rejects(fetch(redirect));
});

// Plays the browser and keeps what the callback page says.
const browserThatReads = (makeQuery, pages) => async (authorizationUrl) => {
  const url = new URL(authorizationUrl);
  const redirect = new URL(url.searchParams.get('redirect_uri'));
  setTimeout(async () => {
    const response = await fetch(`${redirect}?${new URLSearchParams(makeQuery(url.searchParams))}`);
    pages.push(await response.text());
  }, 0);
};

test('the browser receives the whole localized page on success, denial and provider failure', async () => {
  const pages = [];
  await authorizeWithLoopback({ clientId: CLIENT_ID, openExternal: browserThatReads((p) => ({ state: p.get('state'), code: 'c' }), pages) });
  await assert.rejects(authorizeWithLoopback({ clientId: CLIENT_ID, openExternal: browserThatReads((p) => ({ state: p.get('state'), error: 'access_denied' }), pages) }), (e) => e.reason === 'cancelled');
  await assert.rejects(authorizeWithLoopback({ clientId: CLIENT_ID, openExternal: browserThatReads((p) => ({ state: p.get('state'), error: 'server_error' }), pages) }), (e) => e.reason === 'failed');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(pages.length, 3);
  assert.match(pages[0], /Return to WAPro to finish signing in/);
  assert.match(pages[0], /<p lang="pt">/);
  assert.doesNotMatch(pages[0], /Signed in/);
  assert.match(pages[1], /Sign-in was cancelled/);
  assert.match(pages[2], /could not complete sign-in/);
});
