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

before(async () => {
  backend = createHttpServer((request, response) => {
    requests.push(request.url);
    response.writeHead(answer.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(answer.body));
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

test('checking a stored session leaves the address', async () => {
  api.setAuthToken('ended');
  await assert.rejects(api.me({ skipAuthRedirect: true }));
  assert.deepEqual(went, []);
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
