// Run after build:prod with Chrome installed and Playwright on NODE_PATH.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const { manifest_version, content_scripts, web_accessible_resources } = JSON.parse(readFileSync('dist/manifest.json'));
const fixture = mkdtempSync(resolve('tests/content/.marks-'));
let context;
try {
  // Retain the packaged origin and asset restrictions, with only the scoped UI under test.
  mkdirSync(fixture + '/assets');
  assert.deepEqual(readFileSync('dist/assets/icon.svg'), readFileSync('assets/icon.svg'));
  copyFileSync('dist/assets/icon.svg', fixture + '/assets/icon.svg');
  writeFileSync(fixture + '/manifest.json', JSON.stringify({
    manifest_version, name: 'Synthetic rail', version: '1.0', web_accessible_resources,
    content_scripts: [{ matches: content_scripts[0].matches, js: ['fixture.js'] }],
  }));
  await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { MainUI } from './content/services/ui/MainUI';
      import { ChatStripUI } from './content/services/ui/ChatStripUI';
      const main = MainUI.getInstance();
      main.openDrawer = page => document.body.dataset.opened = page;
      main.createEntry();
      main.updateTodoBadge(7, 2);
      main.updateAutoReplyFromIframe(true);
      main.beginAutoReplyProcessing();
      ChatStripUI.getInstance().mount('fixture', {customTags: ['Sample']});
    ` },
    bundle: true, outfile: fixture + '/fixture.js',
  });
  context = await chromium.launchPersistentContext('', {
    channel: 'chrome', serviceWorkers: 'block', ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  const session = await context.browser().newBrowserCDPSession();
  const { id } = await session.send('Extensions.loadUnpacked', { path: fixture });
  const page = context.pages()[0];
  page.setDefaultTimeout(5000);
  // Intercept the entire document before navigation. DNS is disabled as a second guard.
  const url = 'https://web.whatsapp.com/synthetic-only';
  await context.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>
        body{margin:0} nav{position:fixed;top:0;left:0;width:64px;height:100vh}
        main{margin-left:64px} header{height:48px}
      </style><main id="main"><header><button>Native</button></header></main>` })
    : route.request().url().startsWith('chrome-extension://' + id + '/') ? route.continue() : route.abort());
  await page.goto(url);
  const rail = page.locator('.wa-pro-rail-tile');
  await page.locator('.is-floating img').waitFor();
  const verify = async () => {
    const marks = await page.locator('img.wa-pro-mark').evaluateAll(async images =>
      Promise.all(images.map(async image => { await image.decode(); return [image.src, image.naturalWidth]; })));
    assert.deepEqual(marks, Array(2).fill(['chrome-extension://' + id + '/assets/icon.svg', 40]));
    assert.equal(await page.locator('header button').count(), 1);
    assert.equal(await rail.locator('.is-late').textContent(), '2');
    assert.ok(await rail.locator('.wa-pro-status-dot').isVisible());
    assert.ok(await rail.getAttribute('aria-label'));
    assert.ok(await rail.evaluate(el => el.classList.contains('is-replying')));
  };
  await verify();
  await page.evaluate(() => {
    document.documentElement.className = 'dark';
    document.body.insertAdjacentHTML('afterbegin', '<nav><button>Chats</button></nav>');
  });
  await page.locator('nav .wa-pro-rail-tile').waitFor();
  await verify();
  await rail.hover();
  const tip = page.locator('.wa-pro-hover-tip');
  await tip.waitFor();
  assert.equal(await tip.evaluate(el => el.lastChild.textContent), await rail.getAttribute('aria-label'));
  assert.ok(await tip.evaluate(el => el.getBoundingClientRect().left >= document.querySelector('.wa-pro-rail-tile').getBoundingClientRect().right));
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/rail-tip.png' });
  await rail.press('Enter');
  await tip.waitFor({ state: 'detached' });
  assert.equal(await page.locator('body').getAttribute('data-opened'), 'dashboard');
  console.log('MV3 packaged SVG decoded in rail, fallback and strip. Badge, busy status and keyboard passed.');
} finally {
  await context?.close();
  rmSync(fixture, { recursive: true });
}
