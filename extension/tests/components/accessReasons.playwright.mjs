// Run from extension/ after the production build. Use Chrome and Playwright on NODE_PATH.
// Shared panel URL variants only. The identity, plan and transport are synthetic.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const fixtures = {
  authService: `export const authService = {
    isAuthenticated: () => true,
    getSessionGeneration: () => 1,
    getState: () => ({ isOnline: true, userAuth: { tenant: { id: 1 }, subscription: window.plan } }),
    getPermissions: async () => window.allowFlow(),
  };`,
  billingService: `export const getCachedSubscriptionSnapshot = () => window.plan;
    export const billingService = { listPlans: async () => [] };`,
  settingService: 'export const settingService = { getSetting: async key => window.prefs[key] };',
  database: 'export const getCurrentDatabase = () => ({});',
  common: 'export const loadVersionInfo = async () => ({});',
  functions: 'export const GetTodoBadgeCount = async () => ({});',
  apiClient: `export const apiClient = {}, EMAIL_VERIFICATION_REQUIRED = 'EMAIL_VERIFICATION_REQUIRED', isPaywallErrorCode = () => false;`,
  whatsapp: 'export default {};',
  desktopPanelBridge: 'export const postMessageToHost = () => {};',
  ApiErrorToast: 'export default () => null;',
  AuthModal: 'export default () => null;',
  AccountEmailModal: 'export default () => null;',
};
const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path }) => {
      const key = path.split('/').pop();
      if (Object.hasOwn(fixtures, key)) return { path: key, namespace: 'fixture' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: fixtures[path] }));
  } }],
  stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ThemeProvider } from './src/hooks/useTheme';
    import { TranslationProvider } from './src/hooks/useTranslation';
    import { translations } from './src/i18n/translations';
    import Layout from './src/components/Layout';
    window.copy = translations[window.prefs.language];
    window.plan = {
      tenantId: 1, planCode: 'pro', effectivePlanCode: 'pro', status: 'trialing',
      trialEndsAt: new Date(Date.now() + 604800000).toISOString(),
      pages: { settings: true, credentials: false, plugins: false, 'knowledge-base': true, workflow: true, 'message-forwarding': true }
    };
    function App() {
      const [page, change] = React.useState('settings');
      const [pages, update] = React.useState({ ...window.plan.pages, workflow: false });
      window.allowFlow = () => update(window.plan.pages);
      window.showPlan = (planCode, currentPage, denied) => {
        const paid = planCode !== 'free';
        const business = planCode === 'business';
        const pages = {
          settings: true, credentials: business, plugins: business,
          'knowledge-base': paid, workflow: paid, 'message-forwarding': paid,
        };
        window.plan = {
          tenantId: 1, planCode: paid ? planCode : 'pro', effectivePlanCode: planCode,
          status: paid ? 'active' : 'trialing', trialEndsAt: paid ? null : '2020-01-01', pages,
        };
        window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail: window.plan }));
        update(denied ? { ...pages, [denied]: false } : pages);
        change(currentPage);
      };
      return <Layout currentPage={page} onPageChange={change} pagePermissions={pages}><output>{page}</output></Layout>;
    }
    createRoot(document.getElementById('root')).render(<ThemeProvider><TranslationProvider><App /></TranslationProvider></ThemeProvider>);
  ` },
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const mode of ['extension', 'desktop']) {
    for (const language of ['en', 'zh', 'es', 'pt']) {
      for (const theme of ['light', 'dark']) {
        const width = theme === 'light' ? 900 : 375;
        const page = await browser.newPage({ viewport: { width, height: 650 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(4000);
        await page.route('**/*', route => route.request().resourceType() === 'document'
          ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' })
          : route.abort());
        await page.goto('https://fixture.invalid/panel/?desktop=' + (mode === 'desktop'));
        await page.evaluate(prefs => { window.prefs = prefs; }, { language, theme });
        await page.addStyleTag({ path: 'dist/panel/main.css' });
        await page.addScriptTag({ content: outputFiles[0].text });
        const copy = await page.evaluate(() => window.copy);
        const tab = name => page.getByRole('tab', { name: copy[name], exact: true });
        const dialog = page.getByRole('dialog');
        const capture = async name => {
          assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth && node.contains(document.activeElement)));
          if (process.env.ACCESS_EVIDENCE) await page.screenshot({
            path: process.env.ACCESS_EVIDENCE + '/' + [mode, language, theme, name].join('-') + '.png',
          });
        };
        if (width < 500) await page.getByRole('button', { name: copy.collapse, exact: true }).click();
        const workspace = page.getByRole('button', { name: copy.navWorkspace, exact: true });
        const upgrade = async feature => {
          // A dialog that access has just closed is still being cleaned up for a moment.
          await page.waitForTimeout(100);
          await page.evaluate(id => window.dispatchEvent(new CustomEvent('billing:open-upgrade', {
            detail: { code: 'UPGRADE_REQUIRED', feature: id, pageOnly: true },
          })), feature);
        };
        await page.getByRole('button', { name: copy.navSettings, exact: true }).waitFor();
        assert.equal(await workspace.count(), 0);
        assert.equal(await page.getByRole('tab').count(), 0);
        for (const id of ['plugins', 'credentials']) {
          const button = page.getByRole('button', { name: copy.navToday, exact: true });
          await button.focus();
          await upgrade(id);
          await dialog.getByText(copy.accessBusiness, { exact: true }).waitFor();
          assert.equal(await dialog.getByText(copy.billingSelectPro, { exact: true }).count(), 0);
          await dialog.getByText(copy.billingSelectBusiness, { exact: true }).waitFor();
          await capture(id);
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
          assert.ok(await button.evaluate(node => document.activeElement === node));
        }
        await page.getByRole('button', { name: copy.navAutomation, exact: true }).click();
        await tab('tabForwarding').click();
        await page.getByText('message-forwarding', { exact: true }).waitFor();
        await tab('tabFlows').press('Space');
        await dialog.getByText(copy.accessPermissions, { exact: true }).waitFor();
        await capture('permissions');
        await dialog.getByText(copy.accessRefresh, { exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        await tab('tabFlows').press('Enter');
        await page.getByText('workflow', { exact: true }).waitFor();
        await page.evaluate(() => window.showPlan('pro', 'settings'));
        await upgrade('plugins');
        await dialog.getByText(copy.accessBusiness, { exact: true }).waitFor();
        assert.equal(await dialog.getByText(copy.billingSelectPro).count(), 0);
        await capture('paid-pro');
        await page.keyboard.press('Escape');

        await page.evaluate(() => window.showPlan('business', 'settings', 'plugins'));
        await workspace.click();
        await page.getByText('credentials', { exact: true }).waitFor();
        const bar = page.getByRole('tablist');
        assert.ok(await bar.evaluate(node => node.scrollHeight <= node.clientHeight));
        if (process.env.ACCESS_EVIDENCE) await page.screenshot({
          path: process.env.ACCESS_EVIDENCE + '/' + [mode, language, theme, 'workspace'].join('-') + '.png',
        });
        await tab('tabPlugins').click();
        await dialog.getByText(copy.accessPermissions, { exact: true }).waitFor();
        assert.equal(await dialog.getByText(copy.billingSelectBusiness).count(), 0);
        await capture('business-role');
        await dialog.getByText(copy.accessRefresh, { exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        await tab('tabPlugins').click();
        await page.getByText('plugins', { exact: true }).waitFor();

        await tab('tabPlugins').focus();
        await page.evaluate(() => window.showPlan('free', 'plugins'));
        await page.getByText('dashboard', { exact: true }).waitFor();
        const today = page.getByRole('button', { name: copy.navToday, exact: true });
        assert.ok(await today.evaluate(node => document.activeElement === node));
        assert.equal(await workspace.count(), 0);
        await page.getByRole('button', { name: copy.navAutomation, exact: true }).click();
        await dialog.getByText(copy.accessAutomation, { exact: true }).waitFor();
        assert.ok((await dialog.innerText()).includes(copy.accountCenterExpired));
        assert.ok(!(await dialog.innerText()).includes(copy.billingTrialOffer));
        await capture('expired');
        assert.deepEqual(errors, []);
        await page.close();
        console.log(mode, language, theme, 'passed');
      }
    }
  }
} finally {
  await browser.close();
}
