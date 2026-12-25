// Run with node --test tests/signInRequests.test.mjs.
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const stored = new Map();
const requests = [];
let answer;
let went;
let backend;
let vite;
let api;
let auth;
let authErrorMessage;

before(async () => {
  backend = createHttpServer((request, response) => {
    requests.push(request.url);
    if (!answer) return void request.destroy();
    response.writeHead(answer.status, { 'Content-Type': 'application/json' });
    response.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
  });
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const location = { reload: () => went.push('reload') };
  Object.defineProperty(location, 'href', { set: address => went.push(address) });
  globalThis.window = { __WAPRO_RUNTIME_CONFIG__: { VITE_API_URL: `http://127.0.0.1:${backend.address().port}` }, location };
  globalThis.document = { documentElement: { lang: 'en' } };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) },
  });
  vite = await createServer({ root, configFile: false, mode: 'production', logLevel: 'silent', server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  api = (await vite.ssrLoadModule('/src/services/api.ts')).default;
  ({ authErrorMessage } = await vite.ssrLoadModule('/src/utils/authErrors.ts'));
  const { AuthProvider, useAuth } = await vite.ssrLoadModule('/src/contexts/AuthContext.tsx');
  renderToString(createElement(AuthProvider, null, createElement(() => { auth = useAuth(); return null; })));
});

after(async () => {
  await vite?.close();
  backend?.close();
});

beforeEach(() => {
  requests.length = 0;
  went = [];
  answer = { status: 401, body: { code: 401, message: 'Invalid or expired token' } };
  api.clearAuth();
});

test('a session that ends while the portal is open reloads the same address', async () => {
  api.setAuthToken('ended');
  await assert.rejects(api.getAdminUsers());
  assert.deepEqual(went, ['reload']);
  assert.equal(stored.has('admin_token'), false);
});

test('a refused request without a session opens the login page', async () => {
  await assert.rejects(api.getAdminUsers());
  assert.deepEqual(went, ['/login']);
});

test('signing out of an ended session leaves the way to the caller', async () => {
  api.setAuthToken('ended');
  await assert.rejects(api.logout());
  assert.deepEqual(requests, ['/admin/logout']);
  assert.deepEqual(went, []);
});

test('a stored session that is over is dropped at the same address', async () => {
  for (const body of [answer.body, '<html>']) {
    answer = { status: 401, body };
    api.setAuthToken('ended');
    assert.equal(await api.restoreSession(), null);
    assert.equal(stored.has('admin_token'), false);
  }
  assert.deepEqual(requests, ['/admin/me', '/admin/me']);
  assert.deepEqual(went, []);
});

const intl = { formatMessage: ({ id }) => id };

test('a server problem keeps the stored session and says so', async () => {
  for (const [status, body] of [[500, { code: 500, message: 'x' }], [500, { code: 401, message: 'error.auth.invalidToken' }], [502, '<html>'], [503, { message: 'x' }]]) {
    answer = { status, body };
    api.setAuthToken('kept');
    const error = await api.restoreSession().then(() => assert.fail('no error'), problem => problem);
    assert.equal(authErrorMessage(intl, error, 'fallback'), 'error.server', status);
    assert.equal(stored.get('admin_token'), 'kept');
    // Also while the portal is open.
    await assert.rejects(api.getAdminUsers());
    assert.equal(stored.get('admin_token'), 'kept');
  }
  assert.deepEqual(went, []);
});

test('no answer keeps the stored session', async () => {
  answer = null;
  api.setAuthToken('kept');
  const error = await api.restoreSession().then(() => assert.fail('no error'), problem => problem);
  assert.equal(authErrorMessage(intl, error, 'fallback'), 'auth.error.NETWORK');
  assert.equal(stored.get('admin_token'), 'kept');
});

test('a sign-in tells a server problem from wrong details', async () => {
  const message = async () => authErrorMessage(intl, await auth.login('a', 'b').catch(problem => problem), 'fallback', 'login');
  assert.equal(await message(), 'auth.error.INVALID_CREDENTIALS');
  answer = { status: 500, body: { code: 500, message: 'Sign-in failed. Please try again.' } };
  assert.equal(await message(), 'error.server');
});

test('Google signs in through the portal route and signs up through the account route', async () => {
  answer = { status: 403, body: { code: 'NO_ADMIN_ACCESS', message: 'x' } };
  await assert.rejects(auth.loginWithGoogle('token'), { code: 'NO_ADMIN_ACCESS' });
  assert.deepEqual(requests, ['/admin/auth/google']);
  requests.length = 0;
  await assert.rejects(auth.registerWithGoogle({ idToken: 'token', locale: 'en' }));
  assert.deepEqual(requests, ['/api/auth/google']);
  assert.deepEqual(went, []);
});
