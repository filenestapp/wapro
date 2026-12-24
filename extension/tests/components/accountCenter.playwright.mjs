// Run after the panel build, with Playwright on NODE_PATH and Chrome installed.
// The two URL modes exercise shared UI only. No extension install or Electron host.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const stubs = {
  settingService: 'export const settingService = {getSetting: async key => window.settings[key]};',
  database: 'export const getCurrentDatabase = () => ({});',
  functions: 'export const GetTodoBadgeCount = async () => ({});',
  common: 'export const loadVersionInfo = async () => ({});',
  whatsapp: 'export default {getCurrentUser: async () => ({id:"seat@c.us"})};',
  websocketService: 'export const websocketService = {connect: async () => {}, disconnect() {}};',
  websocketEvents: 'export function initializeWebSocketEvents() {}',
  apiClient: `
    export const EMAIL_VERIFICATION_REQUIRED_EVENT = 'billing:email-verification-required';
    let token;
    export const apiClient = {
      setAuthToken(value) { token = value; }, getAuthToken: () => token,
      setSignedInCheck() {}, setRefreshToken() {},
      request: async path => ({data: window.reply(path)})
    };`,
};
const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'synthetic-transport', setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path }) => {
      const name = path.split('/').pop();
      if (Object.hasOwn(stubs, name)) return { path: name, namespace: 'fixture' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: stubs[path] }));
  } }],
  stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ThemeProvider } from './src/hooks/useTheme';
    import { TranslationProvider } from './src/hooks/useTranslation';
    import Layout from './src/components/Layout';
    import { translations } from './src/i18n/translations';
    window.copy = translations[window.settings.language];
    let id = 0;
    window.unexpected = [];
    window.reply = path => {
      if (path === '/auth/login') id++;
      const first = id === 1;
      const gated = first && !window.verified;
      if (window.fail) throw new TypeError('Synthetic outage');
      const subscription = {
        tenantId: id, planCode: first ? 'pro' : 'business', status: first ? 'trialing' : 'active',
        effectivePlanCode: gated || window.expired ? 'free' : first ? 'pro' : 'business', emailVerificationRequired: gated,
        trialEndsAt: new Date(Date.now() + (window.expired ? -1 : 6.5) * 86400000).toISOString(), currentPeriodEnd: '2030-07-01T12:00:00Z',
        aiCreditsUsed: 127, aiCreditsLimit: first ? 2000 : 10000, aiCreditsRemaining: first ? 1873 : 9873,
        seatsUsed: 1, seatLimit: first ? 1 : 3, hasStripeCustomer: !first, hasStripeSubscription: !first,
      };
      if (path === '/auth/login' || path === '/auth/bind-whatsapp') return {
        user: { id, role: 'user', externalId: 'seat@c.us', displayName: 'Chat alias', email: 'seat@example.invalid' },
        tenant: { id, name: first ? 'Studio North' : 'Orchid Lab' }, subscription, token: 'fixture'
      };
      if (path === '/billing/subscription') return subscription;
      if (path === '/auth/email/verification') return {
        emailHint: first ? 'a***@' + 'long-domain-'.repeat(4) + 'example.invalid' : 'b***@example.invalid',
        emailVerified: !gated, verificationRequired: true
      };
      window.unexpected.push(path);
      throw Error('Unexpected request');
    };
    createRoot(document.getElementById('root')).render(
      <ThemeProvider><TranslationProvider>
        <Layout currentPage="dashboard" pagePermissions={{ dashboard: true }} onPageChange={() => {}} />
      </TranslationProvider></ThemeProvider>);
  ` },
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const host of ['extension', 'desktop']) {
    for (const language of ['en', 'zh', 'es', 'pt']) {
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({ viewport: { width: 375, height: 620 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.hostname === 'fixture.invalid' && url.pathname === '/panel/') {
            return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' });
          }
          if (url.pathname === '/assets/icon.svg') return route.fulfill({ contentType: 'image/svg+xml', body: readFileSync('assets/icon.svg') });
          return route.abort();
        });
        await page.goto('https://fixture.invalid/panel/?desktop=' + (host === 'desktop'));
        await page.evaluate(settings => { window.settings = settings; }, { language, theme });
        await page.addStyleTag({ path: 'dist/panel/main.css' });
        await page.addScriptTag({ content: outputFiles[0].text });
        const copy = await page.evaluate(() => window.copy);
        const nav = page.locator('nav');
        const entry = nav.locator('[aria-haspopup=dialog]');
        const dialog = page.locator('dialog');
        const screenshot = async stage => {
          if (process.env.ACCOUNT_EVIDENCE) await page.screenshot({
            path: process.env.ACCOUNT_EVIDENCE + '/' + [host, language, theme, stage].join('-') + '.png',
          });
        };
        const capture = async stage => {
          assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.contains(document.activeElement)));
          assert.doesNotMatch(await dialog.innerText(), /Chat alias|seat@|accountCenter|undefined|NaN/);
          await screenshot(stage);
        };
        const login = async name => {
          await nav.getByRole('button', { name: copy.billingSignInCta }).click();
          await page.getByRole('radio', { name: copy.billingAuthSignInTab, exact: true }).click();
          await page.locator('#wapro-auth-email').fill(name + '@example.invalid');
          await page.locator('#wapro-auth-password').fill('synthetic');
          await page.locator('form button[type=submit]').click();
          await page.locator('#wapro-auth-email').waitFor({ state: 'detached' });
          assert.equal(await entry.getAttribute('aria-label'), copy.accountCenterTitle);
          await entry.press('Enter');
        };
        await nav.getByRole('button', { name: copy.billingSignInCta }).waitFor();
        assert.equal(await entry.count(), 0);
        await screenshot('guest');
        await login('alpha');
        await dialog.getByText(copy.accountCenterUnverified, { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), theme === 'dark');
        await capture('gate');
        await page.evaluate(() => { window.verified = true; });
        await dialog.getByRole('button', { name: copy.accountCenterRefresh }).click();
        await dialog.getByText(copy.accountCenterVerified, { exact: true }).waitFor();
        await capture('trial');
        await page.keyboard.press('Tab');
        assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
        await page.evaluate(() => { window.fail = true; });
        await dialog.getByRole('button', { name: copy.accountCenterRefresh }).click();
        await dialog.getByText(copy.accountCenterError).waitFor();
        await capture('error');
        await page.evaluate(() => { window.fail = false; window.expired = true; });
        await dialog.getByRole('button', { name: copy.accountEmailRetry }).click();
        await dialog.getByText(copy.accountCenterExpired).waitFor();
        await capture('expired');
        await page.evaluate(() => { window.expired = false; });
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.ok(await entry.evaluate(el => el === document.activeElement));
        await screenshot('sidebar');
        await nav.locator('button[aria-expanded]:not([aria-haspopup])').click();
        await page.waitForFunction(() => document.querySelector('nav').offsetWidth === 64);
        await entry.click();
        await dialog.getByRole('button', { name: copy.billingSignOut }).click();
        await entry.waitFor({ state: 'detached' });
        assert.doesNotMatch(await page.locator('body').innerText(), /Studio North|long-domain|1873/);
        await page.setViewportSize({ width: 920, height: 750 });
        await login('bravo');
        await dialog.getByText('b***@example.invalid').waitFor();
        assert.doesNotMatch(await dialog.innerText(), /Studio North|long-domain/);
        await dialog.getByRole('button', { name: copy.billingManageCta }).waitFor();
        await capture('paid');
        await page.context().setOffline(true);
        await dialog.getByText(copy.accountCenterOffline).waitFor();
        await capture('offline');
        assert.deepEqual(await page.evaluate(() => window.unexpected), []);
        assert.deepEqual(errors, []);
        await page.close();
        console.log(host, language, theme, 'passed');
      }
    }
  }
} finally {
  await browser.close();
}
