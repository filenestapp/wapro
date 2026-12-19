// From extension/ with Playwright on NODE_PATH and Chrome installed:
// node tests/content/composerLanguageSize.playwright.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { LANGUAGES, fullLanguage, shortLanguage } from '../../src/config/languageConfig.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const icon = readFileSync('assets/functions/translate.svg', 'base64');
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { ButtonManager } from './content/services/smartReply/managers/ButtonManager';
      import { mountTranslateButton } from './content/services/ui/translateButtonPlacement';
      import { ensureWAProUI } from './content/utils/waProUI';
      import { contentI18n } from './content/services/i18nService';
      ensureWAProUI();
      window.hostEnter = 0;
      document.addEventListener('keydown', event => { if (event.key === 'Enter') window.hostEnter++; });
      const manager = ButtonManager.getInstance();
      let unmount;
      window.activate = (chat, language, locale = 'en') => {
        contentI18n.setLanguage(locale);
        unmount?.();
        manager.initialize({}, chat, { language });
        const group = manager.createTranslateButton(() => {}, () => true);
        unmount = mountTranslateButton(group, () => true);
      };
      window.activate('alpha', 'en');
    `,
  },
  bundle: true, write: false,
});

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // A synthetic origin gives the content script isolated localStorage. No network.
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><style>
      body { font-family: Arial; }
      button { letter-spacing: -0.22px; }
      footer { overflow: hidden; transform: translateZ(0); }
      /* The pre-fix row in Chrome measured 40 / 40 / 655 / 122 / 0 / 40. */
      #row { display: flex; align-items: center; width: 920px; padding-inline: 12px 11px; box-sizing: border-box; }
      #row > div > button { width: 40px; height: 40px; }
      #emoji { flex: 1 1 0%; }
      #draft { width: calc(100% + 12px); min-width: 0; }
    </style>
    <main id="main"><footer><div id="row">
      <div><button>+</button></div><div id="emoji"><button>:)</button></div>
      <div id="draft"><div contenteditable="true" role="textbox">draft</div></div>
      <div></div><div><button>mic</button></div>
    </div></footer></main>
    <script>window.chrome = { runtime: { getURL: () => 'data:image/svg+xml;base64,${icon}' } };</script>
  ` }));
  await page.goto('https://composer.invalid/');
  await page.addScriptTag({ content: outputFiles[0].text });
  assert.deepEqual(errors, []);

  const select = page.locator('#wa-plus-lang-select');
  const input = page.getByRole('combobox');
  async function choose(code) {
    await select.click();
    await input.fill(code);
    await input.press('Enter');
  }
  async function check(width, language) {
    await page.locator('#row').evaluate((row, width) => { row.style.width = width + 'px'; }, width);
    // Allow the row's ResizeObserver to switch the button to or from icon-only mode.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const result = await select.evaluate(el => {
      const group = el.parentElement;
      const row = group.parentElement;
      const style = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.font;
      const label = el.textContent;
      return {
        language: el.value, label, text: ctx.measureText(label).width,
        content: el.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
          - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
        select: el.offsetWidth, button: el.previousElementSibling.offsetWidth,
        children: Array.from(row.children, child => child.offsetWidth),
        overflow: row.scrollWidth - row.clientWidth,
        fits: el.getBoundingClientRect().right <= group.getBoundingClientRect().right + 0.5,
        title: el.title,
      };
    });
    const context = JSON.stringify({ width, ...result });
    assert.equal(result.language, language);
    const selected = LANGUAGES.find(lang => lang.code === language);
    assert.equal(result.label, shortLanguage(selected));
    assert.ok(result.title.includes(fullLanguage(selected)));
    assert.ok(result.select >= 60 && result.content >= 42, context);
    assert.ok(result.content >= result.text - 1, context);
    assert.equal(result.overflow, 0, context);
    assert.ok(result.fits, context);
    const [attach, emoji, draft, , spacer, mic] = result.children;
    assert.deepEqual([attach, emoji, spacer, mic], [40, 40, 0, 40]);
    assert.ok(draft >= 40, context);
    return result;
  }

  const english = await check(920, 'en');
  await select.focus();
  await choose('id');
  await check(920, 'id');
  const narrow = await check(320, 'id');
  assert.ok(narrow.button < english.button);

  await choose('en');
  await check(320, 'en');
  assert.ok(await select.evaluate(el => el === document.activeElement));

  await page.locator('[contenteditable]').focus();
  await check(920, 'en');
  await page.evaluate(() => document.documentElement.style.setProperty('--wapro-font', 'monospace'));
  await check(920, 'en');
  assert.ok(await page.locator('[contenteditable]').evaluate(el => el === document.activeElement));
  await page.evaluate(() => window.activate('beta', 'ms'));
  await check(920, 'ms');
  await page.locator('footer').evaluate(footer => footer.replaceWith(footer.cloneNode(true)));
  await check(360, 'ms');
  await check(920, 'ms');

  await page.evaluate(() => document.documentElement.style.removeProperty('--wapro-font'));
  await select.click();
  const codes = await page.getByRole('option').evaluateAll(rows => rows.map(row => row.lastElementChild.textContent.toLowerCase()));
  assert.deepEqual(codes, LANGUAGES.map(lang => lang.code));
  await input.press('Escape');
  for (const width of [920, 320]) {
    if (width === 320) {
      await page.setViewportSize({width: 336, height: 400});
      await page.evaluate(() => {
        document.documentElement.className = 'dark';
        document.querySelector('footer').style.marginTop = '332px';
        window.activate('gamma', 'zh', 'zh');
      });
      await check(320, 'zh');
      await select.press('Enter');
      assert.equal(await input.getAttribute('placeholder'), '搜索语言...');
      const rect = await page.locator('.wa-pro-language-popup').boundingBox();
      assert.ok(rect.y >= 8 && rect.x >= 8 && rect.x + rect.width <= 328 && rect.y + rect.height < 340);
      await input.press('ArrowDown');
      await input.press('Enter');
      await check(320, 'ms');
    }
    for (const code of codes) {
      await choose(code);
      await check(width, code);
    }
    console.log(`${width}px: ${codes.length} languages passed`);
  }
  assert.equal(await page.evaluate(() => window.hostEnter), 0);
  assert.equal(await page.locator('[contenteditable]').textContent(), 'draft');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
