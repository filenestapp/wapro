// Run with node --test tests/serverProblem.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import * as router from 'react-router-dom';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const texts = locale => JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), 'utf8'));
let vite;
let show;
let ApiError;
let went;
let logout;
let signOutButton;

before(async () => {
  const report = console.error;
  console.error = (...values) => { if (!String(values[0]).includes('useLayoutEffect does nothing on the server')) report(...values); };
  // The state of the sign-in is given by each test.
  const modules = {
    auth: 'export const useAuth = () => globalThis.testAuth;',
    // The copy that this file uses: vite would load the CommonJS one, whose names it does not find.
    router: `export const { ${Object.keys(router).filter(name => !['default', 'module.exports'].includes(name)).join(', ')} } = globalThis.testRouter;`,
    // The frame of the page, which also hands out its footer: nothing can be clicked here.
    frame: `import AuthPage from '/src/components/auth/AuthPage.tsx?real'; export default props => { globalThis.testFooter(props.footer); return AuthPage(props); };`,
  };
  globalThis.testRouter = { ...router, useNavigate: () => (...to) => went.push(to) };
  globalThis.testFooter = footer => { signOutButton = footer; };
  const given = {
    name: 'given', enforce: 'pre',
    resolveId: id => (id.endsWith('contexts/AuthContext') ? '\0auth' : id === 'react-router-dom' ? '\0router' : id.endsWith('auth/AuthPage') ? '\0frame' : null),
    load: id => modules[id.slice(1)] ?? null,
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  globalThis.document = { documentElement: { lang: 'en' } };
  vite = await createServer({ root, configFile: false, plugins: [given], mode: 'production', logLevel: 'silent', server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true }, ssr: { noExternal: ['react-router-dom'] } });
  const load = path => vite.ssrLoadModule(path);
  const { default: App } = await load('/src/App.tsx');
  const { LocaleProvider } = await load('/src/contexts/LocaleContext.tsx');
  const { ThemeProvider } = await load('/src/contexts/ThemeContext.tsx');
  const { IntlProvider } = await load('/src/i18n/index.tsx');
  ({ ApiError } = await load('/src/services/api.ts'));
  show = (address, restoreError, locale = 'en') => {
    went = [];
    globalThis.testAuth = { user: null, permissions: [], loading: false, restoreError, isAuthenticated: false, isSuperAdmin: false, hasPermission: () => false, roleAllows: () => false, teamPortal: null, planReadFailed: false, logout: () => logout(), updatePlan() {}, cancelPendingSignIn() {}, currentAttempt: () => 0 };
    return renderToString(h(router.MemoryRouter, { initialEntries: [address] }, h(LocaleProvider, null, h(ThemeProvider, null, h(IntlProvider, { locale }, h(App))))));
  };
});

after(async () => {
  await vite?.close();
  for (const name of ['localStorage', 'document', 'testAuth', 'testRouter', 'testFooter']) delete globalThis[name];
});

const failed = () => new ApiError('x', 500, undefined, 500);

test('a session that could not be checked shows what is wrong on every page of the portal', () => {
  for (const locale of ['en', 'zh']) {
    const text = texts(locale);
    for (const address of ['/tenant', '/login', '/register', '/forgot-password', '/billing']) {
      const page = show(address, failed(), locale);
      assert.ok(page.includes(text['serverProblem.title']), address);
      assert.match(page, new RegExp(`role="alert"[^>]*>${text['error.server']}.*${text['serverProblem.signedIn']}`));
    }
  }
});

test('without a problem the login page is shown', () => {
  const page = show('/tenant', null);
  assert.ok(page.includes(texts('en')['login.title']));
  assert.ok(!page.includes(texts('en')['serverProblem.title']));
});

test('the result of a payment is shown also during a server problem', () => {
  for (const result of ['success', 'canceled']) {
    assert.ok(show(`/billing?checkout=${result}`, failed()).includes(texts('en')[`checkout.${result}.title`]));
  }
});

test('signing out leads to the sign-in page once it is done', async () => {
  show('/tenant', failed());
  let done;
  logout = () => new Promise(resolve => { done = resolve; });
  signOutButton.props.onClick();
  assert.deepEqual(went, []);
  done();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(went, [['/login', { replace: true }]]);
});

test('a refusal that is not from the server is no inactive account', () => {
  const refused = status => Object.assign(new Error('x'), { isAxiosError: true, response: { status, data: '<html>' } });
  for (const status of [403, 409]) assert.ok(show('/tenant', refused(status)).includes(texts('en')['error.server']), status);
  assert.ok(show('/tenant', refused(429)).includes(texts('en')['auth.error.RATE_LIMITED']));
  assert.ok(show('/tenant', Object.assign(new Error('x'), { isAxiosError: true })).includes(texts('en')['auth.error.NETWORK']));
  assert.ok(show('/tenant', new Error('x')).includes(texts('en')['error.server']));
  assert.ok(show('/tenant', new ApiError('x', 403, undefined, 403)).includes(texts('en')['auth.error.ACCOUNT_INACTIVE']));
});
