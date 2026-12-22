// After build:prod, run with Chrome installed and Playwright on NODE_PATH.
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
  database: 'export const getCurrentDatabase = () => ({}), dbUtils = { getActions: async () => [] };',
  whatsapp: 'export default { getCurrentUser: async () => ({}), sendToContent: (...args) => window.events.push(args) };',
  functions: 'export const GetTodoBadgeCount = async () => ({pendingCount: 3, overdueCount: 1}), placeholderArray = [], parseRelativeTime = () => 0;',
  common: 'export const loadVersionInfo = async () => ({});',
  authService: 'export const authService = {isAuthenticated: () => false};',
  billingService: 'export const getCachedSubscriptionSnapshot = () => null;',
  aiService: 'export const aiService = {translateText: () => window.events.push("unexpected translation")};',
  desktopPanelBridge: 'export const postMessageToHost = () => {};',
};
const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'synthetic-services', setup(builder) {
    builder.onResolve({ filter: /\/(services|utils|billing|sync|components|ui)\/\w+$/ }, ({ path }) => {
      const mod = path.split('/').pop();
      if (mod in stubs || ['ApiErrorToast', 'AuthModal', 'UpgradeModal', 'AccountEmailModal',
        'ActionsSelector', 'SyncTimeManager', 'MediaLibrarySelector'].includes(mod)) return { path: mod, namespace: 'fake' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path }) =>
      ({ contents: stubs[path] || 'export default () => null;' }));
  } }],
  stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
    import React from 'react';
    import { flushSync } from 'react-dom';
    import { createRoot } from 'react-dom/client';
    import { ThemeProvider } from './src/hooks/useTheme';
    import { TranslationProvider, useTranslation } from './src/hooks/useTranslation';
    import { NotificationProvider } from './src/contexts/NotificationContext';
    import { ExtensionPermissionProvider } from './src/contexts/ExtensionPermissionContext';
    import Layout from './src/components/Layout';
    import Settings from './src/pages/Settings';
    import ContactModal from './src/pages/Contacts/components/ContactModal';
    import TemplateEditorModal from './src/pages/MessageTemplates/components/TemplateEditorModal';
    import MessageEditor from './src/pages/BulkMessage/components/MessageEditor';
    import TranslationWidget from './src/components/ui/TranslationWidget';
    window.events = [];
    window.settings = {language: 'en', theme: 'light'};
    const close = () => window.events.push('close');
    function View({mode}) {
      const { t } = useTranslation();
      if (mode === 'contact') return <ContactModal contacts={[]} customTags={[]} whatsappLabels={[]} onClose={close}/>;
      if (mode === 'template') return <TemplateEditorModal t={t} isOpen onClose={close} categories={[]} workflows={[]}
        placeholders={[]} formData={{messageType: 'text', name: 'Sample', content:'draft', category:'', workflowId:''}}/>;
      // This branch has no widget in MessageEditor. Exercise it in the same clipped form as the real editor.
      if (mode === 'bulk') return <form onSubmit={event => {event.preventDefault(); window.events.push('submit')}}
        style={{height:'90vh', overflow:'auto', transform:'translateZ(0)', padding:12}}>
        <MessageEditor messageType="text" messageContent="draft" messageMedia={[]} randomTexts={[]} />
        <div style={{overflow:'hidden', marginLeft:'auto', width:235}}><TranslationWidget sourceText="draft"/></div>
      </form>;
      return <Layout currentPage="settings" onPageChange={page => window.events.push(page)}><Settings/></Layout>;
    }
    const root = createRoot(document.getElementById('root'));
    window.show = (mode, allowed = true) => flushSync(() => root.render(
      <ThemeProvider><TranslationProvider><NotificationProvider>
        <ExtensionPermissionProvider pagePermissions={{settings:true}} operationPermissions={{'settings:update':allowed}}>
          <View mode={mode}/>
        </ExtensionPermissionProvider>
      </NotificationProvider></TranslationProvider></ThemeProvider>));
    window.show('settings');
  ` },
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const page = await browser.newPage({ colorScheme: 'light' });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  await page.route('**/*', route => route.request().url().endsWith('/assets/icon.svg')
    ? route.fulfill({ contentType: 'image/svg+xml', body: readFileSync('assets/icon.svg') }) : route.abort());
  await page.setContent('<!doctype html><base href="https://fixture.invalid/panel/"><div id="root"></div>');
  await page.addStyleTag({ path: 'dist/panel/main.css' });
  await page.addScriptTag({ content: outputFiles[0].text });
  const sidebar = page.locator('nav');
  const controls = page.locator('[role=tablist] + div');
  const ui = controls.locator('[aria-haspopup=listbox]');
  const theme = controls.locator('select');
  const collapse = sidebar.locator('button[aria-expanded]:not([aria-haspopup])');
  const popup = page.locator('.wa-pro-language-popup');
  const input = popup.getByRole('combobox');
  const picker = page.locator('button[aria-haspopup=listbox]').last();
  const show = async (mode, allowed = true) => {
    await page.evaluate(([mode, allowed]) => window.show(mode, allowed), [mode, allowed]);
    await page.waitForFunction(mode => mode === 'settings' ? !!document.querySelector('[role=radiogroup]')
      : !document.querySelector('nav[aria-label="WA Pro"]') && !!document.querySelector('button[aria-haspopup=listbox]'), mode);
  };
  async function checkPopup(trigger) {
    await input.waitFor();
    const result = await popup.evaluate(el => {
      const {top, bottom, left, right} = el.getBoundingClientRect();
      return {
        top, bottom, left, right, width: innerWidth, height: innerHeight,
        inside: [top + 12, bottom - 12].every(y => [left + 12, right - 12].every(x => el.contains(document.elementFromPoint(x, y)))),
        focused: document.activeElement === el.querySelector('input'),
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    const {top, bottom, left, right, width, height, inside, focused, overflow} = result;
    assert.ok(top >= 7 && bottom <= height - 7 && left >= 7 && right <= width - 7 && inside && focused && !overflow, JSON.stringify(result));
    const anchor = await trigger.boundingBox();
    if (anchor.y > height - 120) assert.ok(bottom < anchor.y);
  }
  for (const [width, height, locale, color] of [[1152, 810, 'en', 'light'], [440, 484, 'zh', 'dark']]) {
    await page.setViewportSize({ width, height });
    await show('settings');
    await ui.click();
    await checkPopup(ui);
    assert.equal(await popup.getByRole('option').count(), 4);
    await input.fill(locale);
    await input.press('Enter');
    await page.waitForFunction(code => window.settings.language === code, locale);
    await theme.selectOption(color);
    await page.waitForFunction(color => document.documentElement.classList.contains('dark') === (color === 'dark'), color);
    assert.equal(await picker.textContent(), locale === 'zh' ? '🇨🇳 ZH' : '🇬🇧 EN');
    const tabLines = await page.getByRole('tab').evaluateAll(tabs => tabs.map(tab => {
      const range = document.createRange();
      range.selectNodeContents(tab.firstChild);
      return range.getClientRects().length;
    }));
    assert.ok(tabLines.length > 0 && tabLines.every(count => count === 1), JSON.stringify(tabLines));
    const business = page.locator('h1 + section button').first();
    assert.ok(await business.evaluate(el => el.firstElementChild.clientWidth >= 96));
    const rows = await controls.locator(':is(button, label)').evaluateAll(nodes =>
      nodes.map(node => [node.offsetHeight, node.getBoundingClientRect().top]));
    assert.equal(rows.length, 3);
    for (const row of rows) assert.deepEqual(row, rows[0]);
    await sidebar.evaluate(el => Promise.all(el.getAnimations({subtree:true}).filter(animation => animation instanceof CSSTransition).map(animation => animation.finished)));
    const ink = await ui.evaluate(button => getComputedStyle(button).color);
    assert.equal(ink, color === 'dark' ? 'rgb(209, 213, 219)' : 'rgb(55, 65, 81)');
    await picker.click();
    await checkPopup(picker);
    await input.press('Escape');
    assert.ok(await picker.evaluate(button => document.activeElement === button));
    await collapse.press('Enter');
    await page.waitForFunction(() => document.querySelector('nav').offsetWidth === 64);
    await ui.click();
    await checkPopup(ui);
    await input.press('Escape');
    await theme.selectOption('system');
    await page.waitForFunction(() => window.settings.theme === 'system' && document.querySelector('[role=tablist] + div select').value === 'system');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.emulateMedia({colorScheme: 'dark'});
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    await page.emulateMedia({colorScheme: 'light'});
    await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
    await theme.selectOption(color);
    await collapse.click();
    await show('settings', false);
    await page.waitForSelector('[role=tablist] + div select:disabled', {state: 'attached'});
    assert.ok(await ui.isDisabled() && await picker.isDisabled());
    for (const mode of ['template', 'contact', 'bulk']) {
      await show(mode);
      const before = await page.evaluate(() => window.events.length);
      await picker.click();
      await checkPopup(picker);
      assert.equal(await input.getAttribute('placeholder'), locale === 'zh' ? '搜索语言...' : 'Search languages...');
      assert.equal(await popup.getByRole('option').count(), 47);
      assert.ok(await popup.getByRole('listbox').evaluate(el => el.scrollHeight > el.clientHeight));
      await input.press('End');
      assert.ok(await popup.getByRole('listbox').evaluate(el => el.scrollTop > 0));
      await input.press('Escape');
      assert.ok(await picker.evaluate(button => button === document.activeElement));
      await picker.click();
      await input.fill('日本');
      await input.press('Enter');
      assert.equal(await picker.textContent(), '🇯🇵 JA');
      assert.equal(await page.evaluate(() => window.events.length), before);
      await picker.click();
      await page.setViewportSize({width: width - 30, height: height - 20});
      await page.waitForFunction(() => document.querySelector('.wa-pro-language-popup')?.getBoundingClientRect().right <= innerWidth);
      await checkPopup(picker);
      await page.mouse.click(4, 4);
      await popup.waitFor({state: 'detached'});
      await page.setViewportSize({width, height});
      assert.equal(await page.evaluate(() => window.settings.language), locale);
      console.log(mode, width, color, locale, 'passed');
    }
  }
  assert.deepEqual(await page.evaluate(() => window.events.filter(event => !Array.isArray(event) && event !== 'close')), []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
