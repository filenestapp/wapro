// After build:prod, run with Chrome installed and Playwright on NODE_PATH.
// Checks the panel's top bar, menu tips and that the Bulk Message steps keep their place.
// SCREENSHOT_DIR=<dir> also saves pictures.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const stubs = {
  settingService: `export const settingService = {
    getSetting: async (key, fallback) => window.settings[key] ?? fallback,
    setSetting: async (key, value) => { window.settings[key] = value; }, get: async () => null
  };`,
  database: `export const getCurrentDatabase = () => ({}), getDatabaseForUser = () => null, initializeDatabase = async () => {}, closeUserDatabase = async () => {}, db = {}, dbUtils = new Proxy({}, { get: () => async () => [] });`,
  whatsapp: 'export default { getCurrentUser: async () => ({}), sendToContent() {}, request: async () => [], on() {}, off() {} };',
  contactService: `export const contactService = { list: async () => Array.from({length: 60}, (_, i) => ({
    id: '1555000' + (1000 + i) + '@c.us', contactInfo: { formattedName: 'Sample ' + i, phone: '1555000' + (1000 + i), isMyContact: true }, customData: {}
  })) };`,
  campaignService: 'export const campaignService = new Proxy({}, { get: () => async () => [] });',
  authService: 'export class StaleSignInError extends Error {} export const authService = { isAuthenticated: () => false };',
  common: `export * from 'real-common'; export const loadVersionInfo = async () => ({});`,
};
const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{ name: 'synthetic-services', setup(builder) {
    builder.onResolve({ filter: /^real-common$/ }, () => ({ path: process.cwd() + '/src/utils/common.ts' }));
    builder.onResolve({ filter: /\/(services|utils|billing|ui)\/\w+$|^\.\/\w+$/ }, ({ path }) => {
      const name = path.split('/').pop();
      if (Object.hasOwn(stubs, name) || ['ApiErrorToast', 'AuthModal', 'UpgradeModal', 'AccountEmailModal'].includes(name)) {
        return { path: name, namespace: 'fake' };
      }
    });
    builder.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path }) =>
      ({ contents: stubs[path] || 'export default () => null;', resolveDir: process.cwd() }));
  } }],
  stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { ThemeProvider } from './src/hooks/useTheme';
    import { TranslationProvider } from './src/hooks/useTranslation';
    import { NotificationProvider } from './src/contexts/NotificationContext';
    import { ExtensionPermissionProvider } from './src/contexts/ExtensionPermissionContext';
    import Layout from './src/components/Layout';
    import BulkMessage from './src/pages/BulkMessage';
    const params = new URLSearchParams(location.search);
    window.settings = { language: params.get('lang'), theme: params.get('theme') };
    function View() {
      const [page, setPage] = useState('bulk-message');
      window.page = page;
      return <Layout currentPage={page} onPageChange={setPage}>{page === 'bulk-message' ? <BulkMessage/> : <div/>}</Layout>;
    }
    createRoot(document.getElementById('root')).render(
      <ThemeProvider><TranslationProvider><NotificationProvider>
        <ExtensionPermissionProvider pagePermissions={{}} operationPermissions={{'settings:update': params.get('locked') !== '1', 'bulk-message:send': true}}>
          <View/>
        </ExtensionPermissionProvider>
      </NotificationProvider></TranslationProvider></ThemeProvider>);
  ` },
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/panel/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="stylesheet" href="main.css"><div id="root"></div><script src="app.js"></script>' });
    if (pathname === '/panel/main.css') return route.fulfill({ contentType: 'text/css', body: readFileSync('dist/panel/main.css') });
    if (pathname === '/panel/app.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
    if (pathname === '/assets/icon.svg') return route.fulfill({ contentType: 'image/svg+xml', body: readFileSync('assets/icon.svg') });
    return route.abort();
  });
  const failures = [];
  const check = (ok, message) => { if (!ok) failures.push(message); };
  const box = locator => locator.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
  const shot = name => process.env.SCREENSHOT_DIR && page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` });
  const tip = page.locator('.wa-pro-hover-tip');

  for (const [width, height, lang, theme] of [
    [900, 760, 'zh', 'light'], [700, 600, 'en', 'dark'], [440, 484, 'zh', 'light'], [440, 484, 'en', 'dark'], [440, 484, 'es', 'dark'], [440, 484, 'pt', 'light'],
  ]) {
    const name = `${width}-${lang}-${theme}`;
    await page.setViewportSize({ width, height });
    await page.goto(`https://fixture.invalid/panel/?lang=${lang}&theme=${theme}`);
    const steps = page.locator('nav ol button');
    await steps.nth(2).waitFor();
    await page.locator('[role=checkbox]').first().click();

    // The tab bar never scrolls up and down.
    const bar = page.getByRole('tablist');
    const overflow = await bar.evaluate(el => [el.scrollHeight - el.clientHeight, el.offsetWidth - el.clientWidth]);
    check(overflow[0] <= 0 && overflow[1] === 0, `${name} tab bar overflow ${overflow}`);

    // Title, step bar and message in the footer stay where they are.
    const parts = { title: page.locator('h1'), one: steps.nth(0), three: steps.nth(2), footer: page.locator('footer'), count: page.locator('footer p') };
    const seen = [];
    const body = page.locator('#bulk-message-container');
    for (const index of [0, 1, 2, 0]) {
      const scrolled = await body.evaluate(el => { el.scrollTop = 999; return el.scrollTop; });
      // Step 2 is longer than every window here, so the reset has something to undo.
      if (index === 2) check(scrolled > 0, `${name} step 2 does not scroll`);
      await steps.nth(index).click();
      await page.waitForFunction(i => document.querySelectorAll('nav ol button')[i].getAttribute('aria-current') === 'step', index);
      if (index !== 0 || seen.length) check(await body.evaluate(el => el.scrollTop) === 0, `${name} step ${index + 1} opens scrolled`);
      const now = {};
      for (const [key, locator] of Object.entries(parts)) {
        const b = await box(locator);
        now[key] = key === 'count' ? [b.x] : [b.x, b.y, b.width, b.height];
      }
      seen.push(now);
      const cut = await page.locator('footer').evaluate(el => el.scrollWidth - el.clientWidth);
      check(cut <= 0, `${name} footer cut off by ${cut} in step ${index + 1}`);
      await shot(`${name}-step${index + 1}`);
    }
    for (const [i, now] of seen.entries()) {
      for (const key of Object.keys(parts)) check(JSON.stringify(now[key]) === JSON.stringify(seen[0][key]), `${name} ${key} moved, view ${i}: ${seen[0][key]} -> ${now[key]}`);
    }

    // Keyboard focus shows the tip too, with the pointer elsewhere.
    await page.mouse.move(width - 2, height - 2);
    await page.locator('nav[aria-label="WA Pro"] button').first().focus();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement.getAttribute('data-wa-pro-tip'));
    const byKey = await tip.waitFor({ timeout: 1500 }).then(() => tip.evaluate(el => el.lastChild.textContent), () => null);
    check(focused && byKey === focused, `${name} keyboard tip: ${byKey}, expected ${focused}`);
    await page.keyboard.press('Escape');
    check(await tip.count() === 0, `${name} Escape keeps the keyboard tip`);

    // Menu tips, expanded and collapsed, inside the window.
    const sidebar = page.locator('nav[aria-label="WA Pro"]');
    const checkTip = async (target, label) => {
      await page.mouse.move(width - 2, height - 2);
      await tip.waitFor({ state: 'detached' });
      await target.hover({ force: true });
      const shown = await tip.waitFor({ timeout: 1500 }).then(() => true, () => false);
      if (!shown) return check(false, `${name} no tip: ${label}`);
      const b = await box(tip);
      check(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${name} tip outside: ${label}`);
    };
    const settings = page.locator('[data-wa-pro-tip-side=bottom] button, button[data-wa-pro-tip-side=bottom]:not([role=tab])').last();
    const themeSelect = page.locator('label:has(select[class*=opacity-0])').first();
    const language = page.locator('button[aria-haspopup=listbox]').first();
    for (const mode of ['expanded', 'collapsed']) {
      if (mode === 'collapsed') {
        await sidebar.locator('button[aria-expanded]:not([aria-haspopup])').click();
        await page.waitForFunction(() => document.querySelector('nav').offsetWidth === 64);
      }
      const items = sidebar.locator('ul button');
      for (let i = 0; i < await items.count(); i += 1) await checkTip(items.nth(i), `${mode} item ${i}`);
      await shot(`${name}-tip-${mode}`);
      for (const [label, control] of Object.entries({ settings, themeSelect, language })) {
        await checkTip(control, `${mode} ${label}`);
        const b = await box(control);
        check(b.y >= 0 && b.y + b.height <= 48 && b.x + b.width <= width, `${name} ${mode} ${label} not in top bar`);
      }
    }
    await page.keyboard.press('Escape');
    check(await tip.count() === 0, `${name} Escape keeps the tip`);

    // Tabs that do not fit scroll sideways, and the open one is always in view.
    if (width === 440) {
      await sidebar.locator('ul button').nth(3).click();
      const last = page.getByRole('tab').last();
      const inView = () => page.waitForFunction(() => {
        const bar = document.querySelector('[role=tablist]').getBoundingClientRect();
        const tab = document.querySelector('[role=tab][aria-selected=true]').getBoundingClientRect();
        // A label wider than the bar has to fill it.
        return tab.width > bar.width
          ? tab.left <= bar.left + 1 && tab.right >= bar.right - 1
          : tab.left >= bar.left - 1 && tab.right <= bar.right + 1;
      }, null, { timeout: 1500 }).then(() => true, () => false);
      await last.click();
      check(await inView(), `${name} open tab out of view`);
      await sidebar.locator('button[aria-expanded]:not([aria-haspopup])').click();
      await page.waitForFunction(() => document.querySelector('nav').offsetWidth === 208);
      const room = await bar.evaluate(el => { const fits = el.scrollWidth <= el.clientWidth; const at = el.scrollLeft; el.scrollLeft = 0; const start = el.scrollLeft; el.scrollLeft = at; return [fits, at, start]; });
      check(!room[0] && room[1] > 0 && room[2] === 0, `${name} tabs do not scroll sideways: ${room}`);
      check(await inView(), `${name} open tab out of view after expanding the menu: ${JSON.stringify([await box(bar), await box(last)])}`);
      await sidebar.locator('ul button').nth(2).click();
    }

    // The moved controls still work.
    const other = theme === 'dark' ? 'light' : 'dark';
    await themeSelect.locator('select').selectOption(other);
    await page.waitForFunction(dark => document.documentElement.classList.contains('dark') === dark, other === 'dark');
    await language.click();
    const popup = await box(page.locator('.wa-pro-language-popup'));
    check(popup.x >= 0 && popup.x + popup.width <= width && popup.y + popup.height <= height, `${name} language list outside`);
    await page.locator('.wa-pro-language-popup input').fill('en');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.settings.language === 'en');
    await settings.click();
    await page.waitForFunction(() => window.page === 'settings');
    check(await settings.getAttribute('aria-current') === 'page', `${name} settings not marked as open`);
    await shot(`${name}-settings`);

    await page.goto(`https://fixture.invalid/panel/?lang=${lang}&theme=${theme}&locked=1`);
    await steps.nth(2).waitFor();
    check(await language.isDisabled() && await themeSelect.locator('select').isDisabled(), `${name} locked controls are enabled`);
    await checkTip(themeSelect, 'locked theme');
    await checkTip(language, 'locked language');
    console.log(name, 'checked');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log('Panel navigation passed.');
} finally {
  await browser.close();
}
