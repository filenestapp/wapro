// Run with Playwright on NODE_PATH. A synthetic page with WhatsApp's column layout, no network, no real account.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    import { MainUI } from './content/services/ui/MainUI';
    import { ChatStripUI } from './content/services/ui/ChatStripUI';
    import { chatPlugins } from './content/services/chatPlugins';
    import { ChatCompanionUI } from './content/services/chatCompanion/ChatCompanionUI';
    import { PermissionService } from './content/services/PermissionService';
    import { contentI18n } from './content/services/i18nService';
    const people = {
      'a@c.us': { name: '林晓雯', phone: '+65 8111 0001', tags: [{ name: '高意向，等报价，下周再问一次，已经寄过样品', color: '#B45309' }, { name: '老客户', color: '#0A7A55' }, { name: '托特包' }], notes: '问过蓝色托特包，住宿舍，寄件要写楼号。\\n周五前没下单就跟进一次。' },
      'b@c.us': { name: 'B'.repeat(70), phone: '+65 8111 0002', tags: [{ name: 'long'.repeat(12) }], notes: '', leftNote: 'left'.repeat(30) },
    };
    const day = 86400000;
    people['a@c.us'].followUps = [
      { id: '1', title: '问布样是否满意', due: Date.now() - day },
      { id: '2', title: '报价后跟进，' + '很长的一句话'.repeat(12), due: Date.now() + 3 * day },
      { id: '3', title: '到点发送付款提醒', due: Date.now() + 9 * day, automatic: true },
    ];
    people['b@c.us'].followUps = [{ id: '4', title: 'long'.repeat(40), due: Date.now() + day }];
    people['a@c.us'].details = { email: 'xiaowen@example.com', language: 'zh', birthday: '1990-03-14', contractEnd: Date.now() + 5 * day };
    people['b@c.us'].details = { email: 'long'.repeat(20) + '@example.com', contractEnd: Date.now() - 40 * day };
    const plugins = {
      'a@c.us': [
        { id: 'zoho', name: 'Zoho 客户', content: { name: '', content: { 负责人: '周敏', 阶段: '报价中', 上次订单: { 日期: '11 月 20 日', 金额: '¥1,280' } }, link: 'https://example.com', sync: true } },
        { id: 'erp', name: '订单系统', content: { name: '2 个未完成的订单', content: '蓝色托特包 x 20\\n等客户确认尺寸', link: '', sync: false } },
      ],
      'b@c.us': [{ id: 'zoho', name: 'long'.repeat(20), content: { name: 'x'.repeat(80), content: { ['key'.repeat(20)]: 'value'.repeat(30) }, link: 'https://example.com', sync: true } }],
    };
    PermissionService.getInstance().has = (_, page) => page === 'contacts' || window.pro !== false;
    PermissionService.getInstance().hasOperation = () => true;
    const known = [{ name: '批发', color: '#5B3BEA' }, { name: '需要发票' }, { name: '老客户', color: '#0A7A55' }];
    const main = MainUI.getInstance();
    const companion = ChatCompanionUI.getInstance();
    window.sent = [];
    Object.assign(companion.desk.host, {
      hasBotInfo: async () => true,
      write: async () => ({ text: '有的，蓝色托特包还有现货。\\n今天下单的话，周四可以送到宿舍楼下。需要我帮你留一个吗？', basis: '1' }),
      fill: async () => 'aiDraftOccupied',
      send: async (id, text) => { window.sent.push([id, text]); return true; },
      isOpen: async () => true,
      lastMessage: async () => ({ id: window.last || '1', mine: false }),
    });
    main.setAppReady(true);
    window.saved = [];
    let count = 0;
    main.sendToIframe = message => {
      const requestId = 'r' + ++count;
      if (message.type === 'COMPANION_OPEN') setTimeout(() => {
        const contactId = message.payload.contactId;
        companion.receive({ type: 'COMPANION_DATA', requestId, payload: { success: true, contactId, session: 's1', knownTags: known, ...people[contactId] } });
      });
      if (message.type === 'COMPANION_SAVE') {
        window.saved.push(message.payload);
        setTimeout(() => companion.saved({ type: 'COMPANION_SAVED', requestId, payload: { success: true } }));
      }
      return { ...message, requestId };
    };
    window.openChat = id => { companion.show(id, people[id].name); ChatStripUI.getInstance().mount(id, { customTags: people[id].tags.map(tag => tag.name), ced: people[id].details.contractEnd }); chatPlugins.set(id, plugins[id]); };
    chatPlugins.connect({ sync: async () => { throw new Error('找到两位同名客户'); }, isSyncing: () => false, reload: () => undefined });
    window.language = language => { contentI18n.setLanguage(language); companion.updateLanguageUI(); ChatStripUI.getInstance().updateLanguageUI(); };
  ` },
  bundle: true, write: false, format: 'iife', define: { global: 'globalThis' },
});
const icon = 'data:image/svg+xml;base64,' + readFileSync('assets/icon.svg').toString('base64');
const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><style>
  html,body,#app{height:100%;width:100%;margin:0;overflow:hidden;font-family:"Noto Sans SC","Noto Sans CJK SC",sans-serif}
  .page{position:relative;width:100%;height:100%;display:flex;overflow:hidden;background:#fff}
  .rail{flex:none;box-sizing:border-box;width:64px;border-right:1px solid #ddd}
  .list{flex:0 0 30%;border-right:1px solid #ddd}
  .chat{flex:1 1 auto;min-width:0;height:100%}
  #main{height:100%;display:flex;flex-direction:column;background:#F5F2EC}
  #main header{height:64px;background:#fff}
  /* New chat and settings open in a layer above, with columns of their own. Measured in WhatsApp Web on 2026-12-25. */
  .layer{position:absolute;inset:0;display:flex;pointer-events:none}
  .drawer-left{flex:0 0 30%;margin-inline-start:64px;border-inline-start:1px solid #ddd}
  .drawer-middle{flex:1 1 auto;border-inline-start:1px solid #ddd}
  .info{flex:0 0 30%;max-width:480px;border-left:1px solid #ddd}
  html.dark .page,html.dark #main,html.dark #main header{background:#161717}
</style><div id="app"><div class="page"><nav class="rail"></nav><div class="layer"><div class="drawer-left"></div><div class="drawer-middle"></div></div><div class="list"><div id="side" style="height:100%"></div></div><div class="chat"><main id="main"><header></header></main></div></div></div>
<script>window.chrome={runtime:{getURL:()=>${JSON.stringify(icon)}},storage:{local:{get:async()=>({}),set:async()=>{}}}}</script></html>`;

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: process.env.SCREENSHOT_DIR ? 2 : 1 });
  const url = 'https://web.whatsapp.com/synthetic-only';
  await context.route('**/*', route => (route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort()));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.goto(url);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const shot = name => process.env.SCREENSHOT_DIR && page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` });
  const mode = () => page.evaluate(() => document.documentElement.getAttribute('data-wa-pro-companion'));
  const box = selector => page.locator(selector).boundingBox();
  const root = page.locator('.wa-pro-companion');
  const fits = async where => assert.deepEqual(await page.evaluate(() =>
    [...document.querySelectorAll('.wa-pro-companion, .wa-pro-companion-body, .wa-pro-companion-tag, .wa-pro-companion-add, .wa-pro-companion-link, .wa-pro-companion-primary, .wa-pro-companion-option, .wa-pro-companion-follow-up, .wa-pro-companion-form, .wa-pro-companion-form input[type="datetime-local"], .wa-pro-companion-choice, .wa-pro-companion-secondary, .wa-pro-companion-reply, .wa-pro-companion-actions, .wa-pro-companion-card, .wa-pro-companion-more, .wa-pro-companion-rows')]
      .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className)), [], where);

  // No chat: the page has its full width.
  assert.equal((await box('#app')).width, 1440);
  await page.evaluate(() => { window.language('zh'); window.openChat('a@c.us'); });
  await root.locator('.wa-pro-companion-note textarea').waitFor();
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    // The page hears about its new size a moment later.
    await page.waitForFunction(size => window.innerWidth === size && document.documentElement.getAttribute('data-wa-pro-companion') === 'beside', width);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const [drawer, middle] = [await box('.drawer-left'), await box('.drawer-middle')];
    const [list, main, companion] = [await box('.list'), await box('#main'), await root.boundingBox()];
    assert.ok(Math.abs(main.x - list.x - list.width) < 1 && Math.abs(main.x + main.width - companion.x) < 1, 'no gap and no overlap');
    assert.equal(Math.round(companion.x + companion.width), width);
    assert.deepEqual([drawer.x, drawer.width, middle.x, middle.width], [list.x, list.width, main.x, main.width], 'new chat and settings have the same columns');
    const shares = [list, main, companion].map(({ width: part }) => part / (width - 64));
    console.log(`window ${width}: ${[list, main, companion].map(({ width: part }) => Math.round(part)).join(' + ')}`);
    [0.2, 0.5, 0.3].forEach((share, i) => assert.ok(Math.abs(shares[i] - share) < 0.01, `2:5:3 at ${width}: ${shares}`));
  }
  await page.setViewportSize({ width: 1440, height: 800 });
  await fits('open');
  await shot('beside');

  // The contact info of WhatsApp needs the room, then gives it back.
  await page.evaluate(() => document.querySelector('.page').insertAdjacentHTML('beforeend', '<section class="info"></section>'));
  await page.waitForFunction(() => document.documentElement.getAttribute('data-wa-pro-companion') === 'collapsed');
  assert.equal((await box('#app')).width, 1440);
  assert.equal(await page.locator('[data-wa-pro-column]').count(), 0, 'the list has its own width again');
  await page.waitForTimeout(2200);
  assert.equal(await mode(), 'collapsed', 'does not flicker');
  await page.evaluate(() => document.querySelector('.info').remove());
  await page.waitForFunction(() => document.documentElement.getAttribute('data-wa-pro-companion') === 'beside');

  // Tags and note with the keyboard only.
  await root.locator('.wa-pro-companion-add').press('Enter');
  await fits('picker');
  await shot('picker');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await root.locator('.wa-pro-companion-tag').count(), 4);
  await root.locator('.wa-pro-companion-note textarea').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('new note');
  await page.waitForFunction(() => window.saved.length === 2);
  assert.deepEqual(await page.evaluate(() => window.saved), [{ contactId: 'a@c.us', addTags: ['批发'], session: 's1' }, { contactId: 'a@c.us', notes: 'new note', session: 's1' }]);
  const long = Array(40).fill('line').join('\n');
  await root.locator('.wa-pro-companion-note textarea').fill(long);
  assert.ok((await root.locator('.wa-pro-companion-note textarea').boundingBox()).height <= 800 * 0.45 + 1);

  // A reminder with the keyboard only.
  const before = await page.evaluate(() => window.saved.length);
  await root.getByText('+ 添加').press('Enter');
  await page.keyboard.type('问尺寸');
  await fits('reminder');
  const saveButton = await box('.wa-pro-companion-form .wa-pro-companion-primary');
  assert.ok(saveButton.y + saveButton.height <= 800, 'the button to save is in sight');
  await shot('reminder');
  await page.keyboard.press('Enter');
  await page.waitForFunction(count => window.saved.length > count, before);
  const added = await page.evaluate(() => window.saved.at(-1));
  assert.equal(added.followUp.title, '问尺寸');
  assert.ok(added.followUp.due > Date.now());
  await root.locator('form').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '+ 添加');
  await page.setViewportSize({ width: 1440, height: 1300 });
  await shot('reminders');
  await page.setViewportSize({ width: 1440, height: 800 });

  // A suggested reply with the keyboard only. Nothing goes out before "send".
  const reply = root.locator('.wa-pro-companion-reply');
  await page.evaluate(() => { document.querySelector('.wa-pro-companion-body').scrollTop = 0; });
  await reply.locator('[data-act="write"]').press('Enter');
  await reply.locator('textarea').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.wa-pro-companion-reply textarea')), true);
  await page.keyboard.press('End');
  await page.keyboard.type('！');
  await fits('reply');
  await shot('reply');
  await page.waitForTimeout(700);
  await reply.locator('[data-act="fill"]').click();
  await reply.getByText('输入框里已经有文字').waitFor();
  await reply.locator('[data-act="write"]').click();
  await reply.getByText('这会替换你改过的文字').waitFor();
  await fits('replace');
  await shot('reply-replace');
  await reply.locator('[data-act="keep"]').click();
  await page.waitForTimeout(700);
  await page.evaluate(() => { window.last = '2'; });
  await reply.locator('[data-act="send"]').click();
  await reply.getByText('仍然发送').waitFor();
  await fits('newer');
  await shot('reply-newer');
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await page.waitForTimeout(700);
  await reply.locator('[data-act="send"]').press('Enter');
  await reply.getByText('已发送').waitFor();
  assert.equal((await page.evaluate(() => window.sent)).length, 1);
  await shot('reply-sent');

  // The details and the plugins.
  await root.locator('summary').press('Enter');
  await root.getByText('3月14日').waitFor();
  await root.getByRole('button', { name: '同步' }).click();
  await root.getByText('找到两位同名客户').waitFor();
  await fits('details and plugins');
  await page.setViewportSize({ width: 1440, height: 1500 });
  await shot('details-plugins');
  await page.setViewportSize({ width: 1440, height: 800 });

  // Another customer with long words, in every language.
  await page.evaluate(() => window.openChat('b@c.us'));
  await root.locator('.wa-pro-companion-note textarea').waitFor();
  assert.equal(await root.locator('.wa-pro-companion-note textarea').inputValue(), '');
  assert.deepEqual(await page.evaluate(() => window.saved.at(-1).contactId), 'a@c.us');
  for (const language of ['en', 'es', 'pt', 'ja', 'ko', 'zh']) {
    await page.evaluate(value => window.language(value), language);
    await fits(language);
    await shot(`long-${language}`);
    await reply.locator('[data-act="write"]').click();
    await reply.locator('textarea').waitFor();
    await fits(`${language}, reply`);
    await shot(`reply-${language}`);
    await root.locator('.wa-pro-companion-time').click();
    await fits(`${language}, form`);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.pro = false; window.openChat('a@c.us'); window.openChat('b@c.us'); });
    await root.locator('.wa-pro-companion-secondary').waitFor();
    await fits(`${language}, without PRO`);
    await shot(`locked-${language}`);
    await page.evaluate(() => { window.pro = true; window.openChat('a@c.us'); window.openChat('b@c.us'); });
    await root.locator('.wa-pro-companion-time').waitFor();
  }

  await page.evaluate(() => { document.documentElement.className = 'dark'; window.openChat('a@c.us'); });
  await root.locator('.wa-pro-companion-note textarea').waitFor();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await shot('dark');
  await page.setViewportSize({ width: 1440, height: 800 });

  // Collapsed: full width again, and the focus goes to the button that opens it.
  await root.locator('.wa-pro-companion-collapse').click();
  assert.equal((await box('#app')).width, 1440);
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('wa-pro-strip-customer')), true);
  await shot('collapsed');
  await page.keyboard.press('Enter');
  assert.equal(await mode(), 'beside');

  // A small window: over the chat, which keeps its width.
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-wa-pro-companion') === 'collapsed');
  const strip = await box('.wa-pro-strip-left');
  const opener = await box('.wa-pro-strip-customer');
  assert.ok(opener.x + opener.width <= strip.x + strip.width, 'the button is not cut off');
  await page.locator('.wa-pro-strip-customer').click();
  assert.equal(await mode(), 'over');
  assert.equal((await box('#app')).width, 1100);
  await shot('over');
  await page.mouse.click(500, 400);
  assert.equal(await mode(), 'collapsed');

  // Arabic and Hebrew pages start at the right.
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-wa-pro-companion') === 'beside');
  assert.deepEqual([(await box('#app')).x, (await box('#app')).width], [0, 1027]);
  assert.equal(Math.round((await box('.list')).width), 275);
  assert.deepEqual([(await box('.drawer-left')).x, (await box('.drawer-left')).width], [(await box('.list')).x, (await box('.list')).width]);

  // A version of WhatsApp whose list does not follow keeps its own columns beside the companion.
  await page.evaluate(() => { document.documentElement.dir = 'ltr'; });
  await page.locator('.wa-pro-companion-collapse').click();
  await page.addStyleTag({ content: 'html #app .page > .list { min-width: 420px !important; }' });
  await page.locator('.wa-pro-strip-customer').click();
  assert.equal(await mode(), 'beside');
  assert.equal(await page.locator('[data-wa-pro-column]').count(), 0);
  assert.ok((await box('#main')).x + (await box('#main')).width <= (await root.boundingBox()).x + 1);
  console.log('Chat companion: layout, contact info, keyboard, reminders, suggested reply, details, plugins, languages, dark, collapsed, small window and RTL passed.');
} finally {
  await browser.close();
}
