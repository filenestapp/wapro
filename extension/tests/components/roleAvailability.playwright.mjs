// Run from extension/ with built panel CSS and Playwright on NODE_PATH.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const fixtures = {
  authService: `export const authService = {
    getPermissions: () => new Promise(resolve => { window.finish = () => resolve({ roleUnavailable: true }); }),
    logout: () => { window.signedOut = true; }
  };`,
  settingService: 'export const settingService = { getSetting: async key => window.prefs[key] };',
  database: 'export const getCurrentDatabase = () => ({});',
  whatsapp: 'export default {};',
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
    import { createRoot } from 'react-dom/client';
    import { ThemeProvider } from './src/hooks/useTheme';
    import { TranslationProvider } from './src/hooks/useTranslation';
    import { translations } from './src/i18n/translations';
    import Notice from './src/components/RoleAvailabilityNotice';
    window.copy = translations[window.prefs.language];
    createRoot(document.getElementById('root')).render(
      <ThemeProvider><TranslationProvider><Notice onClose={() => { window.didClose = true; }} /></TranslationProvider></ThemeProvider>
    );
  ` },
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const language of ['zh', 'en', 'es', 'pt']) {
    for (const theme of ['light', 'dark']) {
      const width = theme === 'light' ? 690 : 380;
      const page = await browser.newPage({ viewport: { width, height: 560 } });
      page.setDefaultTimeout(4500);
      await page.route('**/*', route => route.abort());
      await page.setContent('<!doctype html><div id="root"></div>');
      await page.evaluate(prefs => { window.prefs = prefs; }, { language, theme });
      await page.addStyleTag({ path: 'dist/panel/main.css' });
      await page.addScriptTag({ content: outputFiles[0].text });
      const copy = await page.evaluate(() => window.copy);
      const button = key => page.getByRole('button', { name: copy[key], exact: true });
      await page.getByRole('heading', { name: copy.roleUnavailableTitle }).waitFor();
      if (process.env.ROLE_EVIDENCE) await page.screenshot({ path: `${process.env.ROLE_EVIDENCE}/${language}-${theme}.png` });
      await button('accountEmailRetry').click();
      assert.ok(await button('roleUnavailableRetrying').isDisabled());
      await page.evaluate(() => window.finish());
      await page.getByText(copy.roleUnavailableRetryFailed, { exact: true }).waitFor();
      assert.ok(await button('accountEmailRetry').isEnabled());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await button('close').click();
      await button('billingSignOut').click();
      assert.ok(await page.evaluate(() => window.didClose && window.signedOut));
      await page.close();
      console.log(language, theme, 'passed');
    }
  }
} finally {
  await browser.close();
}
