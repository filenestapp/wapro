// Run from extension/ after "npm run build", with Playwright on NODE_PATH.
// The packaged extension itself, with its content script, its page script and its panel, on a page that only
// pretends to be WhatsApp. No real account, no real WhatsApp and no server: nothing leaves this computer.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ME = '6580000000@c.us';
const ANA = '6581110001@c.us';
const BEN = '6581110002@c.us';
const MY_LID = '7001@lid';
const CARL = '7002@lid';
const GROUP = '120363000000000001@g.us';

// ---------- The server ----------
const all = names => Object.fromEntries(names.map(name => [name, true]));
const permissions = {
  pages: all(['dashboard', 'contacts', 'todolist', 'settings', 'knowledge-base', 'workflow', 'plugins']),
  operations: all(['contacts:create', 'contacts:update', 'todolist:create', 'todolist:update', 'todolist:delete', 'smartReply', 'messageFunctions', 'settings:update']),
};
const subscription = {
  tenantId: 1, planCode: 'pro', effectivePlanCode: 'pro', planName: 'Pro', status: 'active', billingInterval: 'month', seatLimit: 1, seatsUsed: 1,
  aiCreditsLimit: 1000, aiCreditsUsed: 0, aiCreditsRemaining: 1000, storageLimitMb: 1000, periodKey: 'now', cancelAtPeriodEnd: false,
  hasStripeCustomer: true, hasStripeSubscription: true, hasOpenInvoice: false, features: { ai: true }, ...permissions,
};
const analyses = [];
const runs = [];
/** Holds the next answer of the AI until it is called. */
let hold;
async function answer(route) {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace(/^\/api/, '');
  const send = (status, value) => route.fulfill({
    status, contentType: 'application/json', body: JSON.stringify(value),
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' },
  });
  if (path === '/auth/identify') {
    return send(200, { code: 0, data: {
      token: 'test', expiresAt: Math.floor(Date.now() / 1000) + 86400, plan: 'pro', permissions, subscription, tenant: { id: 1, code: 't', name: 'Test' },
      user: { id: 1, externalId: ME, displayName: 'Test', phone: '6580000000', locale: 'en', role: 'owner' },
    } });
  }
  if (path === '/auth/permissions') return send(200, { code: 0, data: permissions });
  if (path === '/billing/subscription') return send(200, { code: 0, data: subscription });
  if (path === '/user/ai/assistant/analyze') {
    const question = request.postDataJSON();
    analyses.push(question);
    const number = analyses.length;
    if (hold) await hold;
    // Nobody waits any more after the panel was loaded again.
    return send(200, { code: 0, data: { type: 'reply', replyContent: `Answer ${number} to ${question.messageText}` } }).catch(() => undefined);
  }
  if (path === '/integrations/actions') {
    return send(200, { code: 0, data: [{ id: 'look', name: 'Orders', kind: 'read', inputs: ['contact.id'] }, { id: 'save', name: 'Save', kind: 'write', inputs: ['contact.id'] }] });
  }
  if (/^\/integrations\/actions\/(look|save)\/run$/.test(path)) {
    runs.push([path.split('/')[3], request.postDataJSON().input]);
    return send(200, { code: 0, data: { runId: String(runs.length), output: { name: 'Shop orders', data: { order: 'A-17', price: '<b>12</b>' }, link: 'https://example.com/a-17' } } });
  }
  return send(404, { code: 404, message: 'Not here' });
}

// ---------- WhatsApp ----------
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Not WhatsApp</title><style>
  html,body,#app{height:100%;margin:0} .page{display:flex;height:100%} .list{flex:0 0 30%} .chat{flex:1;min-width:0;height:100%}
  #main{height:100%;display:flex;flex-direction:column} #main header{height:64px} .copyable-area{flex:1} footer{min-height:62px}
</style><div id="app"><div class="page"><div class="list"><div id="side"></div></div><div class="chat"><main id="main"><header></header>
<div class="copyable-area"><div tabindex="0"><div data-id="false_${ANA}_1"><div data-testid="msg-container">Hello</div></div></div></div><footer><div class="lexical-rich-text-input"><div contenteditable="true" role="textbox" data-tab="10" aria-label="Type a message"></div></div></footer></main></div></div></div>`;

function pretend([me, ana, ben, myLid, carl, group]) {
  const wid = id => ({ _serialized: id, user: id.split('@')[0], server: id.split('@')[1], toString: () => id });
  const person = (id, name) => ({ id: wid(id), name, pushname: name, formattedName: name, isUser: () => true, isGroup: () => false, isMyContact: true, isWAContact: true, type: 'in' });
  const people = { [me]: person(me, 'Me'), [ana]: person(ana, 'Ana'), [ben]: person(ben, 'Ben') };
  const chats = Object.fromEntries([ana, ben].map(id => [id, { id: wid(id), formattedTitle: people[id].name, name: people[id].name, contact: people[id], isUser: true, msgs: [] }]));
  // In a group everybody has an ID without the phone number, and a mention is an object.
  people[carl] = person(carl, 'Carl');
  people[group] = { ...person(group, 'Shop group'), isUser: () => false, isGroup: () => true, isMyContact: false };
  chats[group] = { id: wid(group), formattedTitle: 'Shop group', name: 'Shop group', contact: people[group], isGroup: true, msgs: [] };
  const handlers = {};
  let active;
  let count = 0;
  const fire = async (name, value) => { for (const run of handlers[name] || []) await run(value); };
  const add = (chat, body, fromMe, more) => {
    const id = `${fromMe}_${chat}_${++count}`;
    const from = wid(fromMe ? me : chat);
    const message = {
      id: { _serialized: id, id: String(count), fromMe, remote: wid(chat) }, body, type: 'chat', t: Math.floor(Date.now() / 1000), from, to: wid(fromMe ? chat : me),
      ack: 1, isNewMsg: true, chat: chats[chat], senderObj: people[fromMe ? me : chat], toJSON: () => ({}), ...more,
    };
    chats[chat].msgs.push(message);
    return message;
  };
  const host = window.host = {
    sent: [],
    quoted: [],
    sendAnswer: 'OK',
    async open(id) { active = chats[id]; await fire('chat.active_chat', active); },
    async write(id, body, fromMe = false) { await fire('chat.new_message', add(id, body, fromMe)); },
    async writeInGroup(body, mentions) {
      await fire('chat.new_message', add(group, body, false, { isGroupMsg: true, author: wid(carl), senderObj: people[carl], mentionedJidList: mentions.map(wid) }));
    },
    box: () => document.querySelector('footer [contenteditable]'),
  };
  add(ana, 'Hello', false);
  add(ana, 'Is it in stock?', false);
  add(ben, 'How much?', false);
  const nothing = async () => undefined;
  const nothingNow = () => undefined;
  const lists = host.lists = {};
  const addChats = async (id, ids) => {
    for (const chat of ids) lists[id].labelItemCollection._models.push({ parentType: 'Chat', parentId: chat });
  };
  const WPP = {
    isFullReady: true, isReady: true, isInjected: true,
    conn: { getMyUserId: () => wid(me), getMyUserLid: () => wid(myLid), isMainReady: () => true, isAuthenticated: () => true },
    contact: { get: async id => people[id], list: async () => Object.values(people), getProfilePictureUrl: nothing, getStatus: nothing, queryExists: nothing },
    blocklist: { all: () => [wid('6589990000@c.us')] },
    labels: { getAllLabels: async () => [] },
    lists: {
      list: () => Object.values(lists),
      getColorPalette: () => ['#ff0000', '#00ff00'],
      async create(name, ids, hexColor) {
        const id = '42';
        lists[id] = { id, type: 5, name, hexColor, labelItemCollection: { _models: [] } };
        await addChats(id, ids);
        return id;
      },
      addChats,
      async removeChats(id, ids) {
        const items = lists[id].labelItemCollection;
        items._models = items._models.filter(item => !ids.includes(item.parentId));
      },
      async rename(id, name) { lists[id].name = name; },
      async remove(id) { delete lists[id]; },
    },
    profile: {},
    whatsapp: {
      functions: {}, lidPnCache: { getPhoneNumber: nothingNow, getCurrentLid: nothingNow },
      LabelStore: { get: id => lists[id], getModelsArray: () => Object.values(lists) },
      ChatStore: { get: id => chats[id], getModelsArray: () => Object.values(chats) },
    },
    ev: { on(name, run) { (handlers[name] ||= []).push(run); }, off() {} },
    chat: {
      getActiveChat: () => active,
      get: id => chats[id],
      list: async () => Object.values(chats),
      getMessageById: async id => Object.values(chats).flatMap(chat => chat.msgs).find(message => message.id._serialized === id),
      async getMessages(id, { count = 20, direction, id: near } = {}) {
        const { msgs } = chats[id];
        const end = direction === 'before' ? msgs.findIndex(message => message.id._serialized === near) : msgs.length;
        return msgs.slice(count < 0 ? 0 : Math.max(0, end - count), end);
      },
      async setInputText(text) { host.box().textContent = text; },
      async sendTextMessage(id, text, options) {
        if (host.sendAnswer !== 'OK') return { id: '', ack: 0, sendMsgResult: { messageSendResult: host.sendAnswer } };
        host.sent.push([id, text]);
        host.quoted.push(options?.quotedMsg);
        const message = add(id, text, true);
        await fire('chat.new_message', message);
        return { id: message.id._serialized, ack: 1, sendMsgResult: { messageSendResult: 'OK' } };
      },
    },
  };
  // The real library is loaded too. It must not take the place of this one.
  Object.defineProperty(window, 'WPP', { configurable: false, get: () => WPP, set() {} });
}

const profile = mkdtempSync(join(tmpdir(), 'wapro-packaged-'));
const dist = resolve('dist');
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 1440, height: 900 }, locale: 'en-US',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  context.setDefaultTimeout(20_000);
  await context.route(url => url.pathname.startsWith('/api/'), answer);
  await context.route('https://web.whatsapp.com/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  const page = context.pages()[0] || await context.newPage();
  if (process.env.DEBUG) page.on('console', message => console.log(message.type(), message.text().slice(0, 300)));
  await page.addInitScript(pretend, [ME, ANA, BEN, MY_LID, CARL, GROUP]);
  await page.goto('https://web.whatsapp.com/');

  const root = page.locator('.wa-pro-companion');
  const reply = root.locator('.wa-pro-companion-reply');
  const act = name => reply.locator(`[data-act="${name}"]`);
  const shot = name => (process.env.SCREENSHOT_DIR ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/packaged-${name}.png` }) : undefined);
  const panel = () => page.frames().find(frame => frame.url().startsWith('chrome-extension://'));
  const stored = (store, key) => panel().evaluate(async ([store, key]) => {
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((done, failed) => { const open = indexedDB.open(name); open.onsuccess = () => done(open.result); open.onerror = failed; });
      try {
        if (!db.objectStoreNames.contains(store)) continue;
        const rows = await new Promise((done, failed) => { const read = db.transaction(store).objectStore(store).getAll(); read.onsuccess = () => done(read.result); read.onerror = failed; });
        const found = key ? rows.find(row => row.id === key) : rows;
        if (key ? found : found.length) return found;
      } finally { db.close(); }
    }
    return undefined;
  }, [store, key]);
  const put = (store, rows) => panel().evaluate(async ([store, rows]) => {
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise(done => { const open = indexedDB.open(name); open.onsuccess = () => done(open.result); });
      if (db.objectStoreNames.contains(store)) {
        await new Promise((done, failed) => {
          const change = db.transaction(store, 'readwrite');
          rows.forEach(row => change.objectStore(store).put(row));
          change.oncomplete = done; change.onerror = failed;
        });
      }
      db.close();
    }
  }, [store, rows]);
  const save = settings => put('settings', Object.entries(settings).map(([key, value]) => ({ key, value })));
  const until = async (what, check) => {
    const end = Date.now() + 15_000;
    let last;
    while (Date.now() < end) {
      last = await check();
      if (last) return last;
      await page.waitForTimeout(100);
    }
    throw new Error(`Never happened: ${what}`);
  };
  const calm = () => page.waitForTimeout(700);
  const sent = () => page.evaluate(() => window.host.sent);

  // ---------- Step 1: the sidebar, tags and the note ----------
  await page.waitForFunction(() => !!document.querySelector('#wa-plus-drawer iframe'));
  await until('the panel has a database', () => panel()?.evaluate(async () => (await indexedDB.databases()).length > 0));
  await page.evaluate(id => window.host.open(id), ANA);
  await root.getByText('Ana', { exact: true }).waitFor();
  await root.getByText('+ Tag').click();
  await page.keyboard.type('VIP');
  await page.keyboard.press('Enter');
  await root.locator('.wa-pro-companion-tag', { hasText: 'VIP' }).waitFor();
  const contact = id => stored('contacts', id);
  await until('the tag is stored', async () => (await contact(ANA))?.customData?.customTags?.includes('VIP'));
  await root.locator('.wa-pro-companion-note textarea').fill('Likes blue');
  await until('the note is stored', async () => (await contact(ANA))?.customData?.notes === 'Likes blue');
  await page.evaluate(id => window.host.open(id), BEN);
  await root.getByText('Ben', { exact: true }).waitFor();
  assert.doesNotMatch(await root.innerText(), /VIP|Likes blue/);
  assert.equal(await root.locator('.wa-pro-companion-note textarea').inputValue(), '');
  await page.evaluate(id => window.host.open(id), ANA);
  await root.locator('.wa-pro-companion-tag', { hasText: 'VIP' }).waitFor();
  assert.equal(await root.locator('.wa-pro-companion-note textarea').inputValue(), 'Likes blue');
  console.log('Step 1: chat, tag and note passed.');

  // Start in the panel so every write passes through both extension scripts.
  const requestList = (apiType, payload) => panel().evaluate(([apiType, payload]) => new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const receive = ({ data }) => {
      if (data?.type !== 'WA_RESPONSE' || data.requestId !== requestId) return;
      window.removeEventListener('message', receive);
      clearTimeout(timer);
      resolve(data.payload);
    };
    const timer = setTimeout(() => {
      window.removeEventListener('message', receive);
      reject(new Error(apiType + ' timed out'));
    }, 10_000);
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'WA_REQUEST', requestId, payload: { apiType, ...payload } }, '*');
  }), [apiType, { ...payload, expectedNumber: ME }]);
  const list = () => page.evaluate(() => window.host.lists['42']);
  assert.deepEqual(await requestList('CREATE_LIST', { name: 'Leads', color: '#05ee00' }), { id: '42' });
  assert.equal((await list()).name, 'Leads');
  assert.equal((await list()).hexColor, '#00ff00');
  const listId = '42';
  assert.deepEqual(await requestList('CHANGE_LIST', { listId, add: [ANA], remove: [] }), { changed: [ANA] });
  assert.deepEqual((await list()).labelItemCollection._models, [{ parentType: 'Chat', parentId: ANA }]);
  assert.deepEqual(await requestList('CHANGE_LIST', { listId, add: [BEN], remove: [ANA] }), { changed: [BEN, ANA] });
  assert.deepEqual((await list()).labelItemCollection._models, [{ parentType: 'Chat', parentId: BEN }]);
  assert.deepEqual(await requestList('RENAME_LIST', { listId, name: 'Priority' }), {});
  assert.equal((await list()).name, 'Priority');
  assert.deepEqual(await requestList('DELETE_LIST', { listId }), {});
  assert.equal(await list(), undefined);

  // ---------- Step 2: follow-up reminders ----------
  await root.getByText('+ Add').click();
  await root.locator('form textarea').fill('Ask about the colour');
  await root.locator('form button[type="submit"]').click();
  const row = root.locator('.wa-pro-companion-follow-up', { hasText: 'Ask about the colour' });
  await row.waitFor();
  const todos = async () => (await stored('todos')) || [];
  await until('the reminder is stored', async () => (await todos()).some(todo => todo.title === 'Ask about the colour' && !todo.completed));
  await shot('reminder');
  await row.locator('input').click();
  await until('the reminder is completed', async () => (await todos()).some(todo => todo.title === 'Ask about the colour' && todo.completed));
  await root.getByText('Undo').click();
  await row.waitFor();
  await until('it is open again', async () => (await todos()).some(todo => todo.title === 'Ask about the colour' && !todo.completed));
  console.log('Step 2: a reminder was added, completed and opened again.');

  // ---------- Step 3: the suggested reply ----------
  await act('write').click();
  await act('setup').waitFor();
  assert.equal(analyses.length, 0);
  await save({ aiAssistantBotInfo: { role: 'Shop', workContent: 'Bags' } });
  await calm();
  await act('write').click();
  const text = reply.locator('textarea');
  await text.waitFor();
  assert.equal(await text.inputValue(), 'Answer 1 to Is it in stock?');
  assert.equal(analyses.length, 1);
  assert.deepEqual(analyses[0].contextMessages.map(message => message.body), ['Hello']);
  assert.deepEqual(await sent(), []);
  await shot('reply');

  // A new message comes: it is asked again.
  await calm();
  await page.evaluate(id => window.host.write(id, 'Hello?'), ANA);
  await reply.getByText('There is a new message').waitFor();
  await calm();
  await text.fill('Yes, it is.');
  await act('send').click();
  await reply.getByText('Sent', { exact: true }).waitFor();
  assert.deepEqual(await sent(), [[ANA, 'Yes, it is.']]);
  await act('write').click({ delay: 0 });
  await page.waitForTimeout(200);
  assert.equal(analyses.length, 1);

  // Into the message box, with a double click. From there the person sends it.
  await page.evaluate(id => window.host.write(id, 'And in red?'), ANA);
  await reply.getByText('Write a reply').waitFor();
  await calm();
  await act('write').click();
  await text.waitFor();
  await calm();
  await act('fill').dblclick();
  await until('it is in the message box', () => page.evaluate(() => window.host.box().textContent === 'Answer 2 to And in red?'));
  await act('send').waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
  assert.doesNotMatch(await reply.innerText(), /already/);
  await page.evaluate(async id => {
    const box = window.host.box();
    await window.host.write(id, box.textContent, true);
    box.textContent = '';
  }, ANA);
  await reply.getByText('Write a reply').waitFor();

  // The chat changes while a reply is written, and the panel is loaded again while another one is.
  await calm();
  let go;
  hold = new Promise(done => { go = done; });
  await act('write').click();
  await until('the AI is asked', () => analyses.length === 3);
  await page.evaluate(id => window.host.open(id), BEN);
  await root.getByText('Ben', { exact: true }).waitFor();
  go();
  hold = undefined;
  await page.waitForTimeout(500);
  assert.equal(await text.count(), 0);
  await page.evaluate(id => window.host.open(id), ANA);
  await text.waitFor();
  assert.match(await text.inputValue(), /^Answer 3/);
  await page.evaluate(id => window.host.open(id), BEN);
  await root.getByText('Ben', { exact: true }).waitFor();
  hold = new Promise(done => { go = done; });
  await calm();
  await act('write').click();
  await until('the AI is asked', () => analyses.length === 4);
  await save({ autoReplyEnabled: true, autoReplyMessage: 'Back soon' });
  await panel().evaluate(() => { setTimeout(() => location.reload()); });
  // The new panel does not know the question, so nobody waits for its answer.
  await reply.getByText('Write a reply').waitFor();
  go();
  hold = undefined;
  await calm();
  await act('write').click();
  await text.waitFor();
  assert.equal(await text.inputValue(), 'Answer 5 to How much?');
  assert.deepEqual(await sent(), [[ANA, 'Yes, it is.']]);

  // While AI answers a customer by itself, a reply is written for another one. Both arrive.
  await page.waitForTimeout(3000);
  hold = new Promise(done => { go = done; });
  await page.evaluate(id => window.host.write(id, 'Anybody there?'), ANA);
  await until('AI is asked for the automatic reply', () => analyses.length === 6);
  await act('write').click();
  await until('AI is asked for the other one', () => analyses.length === 7);
  go();
  hold = undefined;
  await until('the automatic reply', async () => (await sent()).length === 2);
  assert.deepEqual((await sent())[1], [ANA, 'Answer 6 to Anybody there?']);
  await until('the suggested reply', async () => (await text.inputValue()) === 'Answer 7 to How much?');
  assert.equal((await sent()).length, 2);
  await shot('after-reload');
  console.log('Step 3: written, changed, sent once, put into the message box, new message, other chat, new panel and automatic reply passed.');

  // ---------- Step 4: more details and the cards of the plugins ----------
  const ana = await contact(ANA);
  await put('contacts', [{ ...ana, customData: { ...ana.customData, email: 'ana@example.com', birthday: '1990-05-04' } }]);
  await put('plugins', [{ id: 'p1', name: 'Orders', icon: 'Puzzle', actionId: 'look', syncActionId: 'save', scope: 'all', position: 'right-of-name', enabled: true, createdAt: new Date(), updatedAt: new Date() }]);
  await page.evaluate(id => window.host.open(id), ANA);
  const plugin = root.locator('.wa-pro-companion-plugin');
  await plugin.getByText('A-17').waitFor();
  assert.equal(await plugin.locator('b').count(), 0);
  assert.match(await plugin.innerText(), /<b>12<\/b>/);
  assert.equal(await plugin.locator('a').getAttribute('href'), 'https://example.com/a-17');
  assert.equal(await page.locator('.wa-plugin-badge').count(), 1);
  assert.deepEqual(runs.map(([action]) => action), ['look']);
  assert.match(JSON.stringify(runs[0][1]), new RegExp(ANA.split('@')[0]));
  await plugin.getByText('Sync', { exact: true }).click();
  await plugin.getByText('Synced').waitFor();
  assert.deepEqual(runs.map(([action]) => action), ['look', 'save']);
  await root.locator('.wa-pro-companion-more summary').click();
  await root.getByText('ana@example.com').waitFor();
  await root.getByText('May 4').waitFor();
  await shot('plugins');
  // Nothing of one customer stays for the next one.
  await page.evaluate(id => window.host.open(id), BEN);
  await root.getByText('Ben', { exact: true }).waitFor();
  assert.doesNotMatch(await root.innerText(), /ana@example/);
  await until('the plugin is asked for the other one', () => runs.length === 3);
  assert.match(JSON.stringify(runs[2][1]), new RegExp(BEN.split('@')[0]));
  assert.equal((await sent()).length, 2);
  console.log('Step 4: details, a plugin card and its sync passed.');

  // ---------- A group: only a mention gets an automatic reply ----------
  await page.evaluate(([body, mentions]) => window.host.writeInGroup(body, mentions), ['Good morning all', []]);
  await page.evaluate(([body, mentions]) => window.host.writeInGroup(body, mentions), ['Carl knows it', [CARL]]);
  await page.waitForTimeout(3000);
  assert.equal(analyses.length, 7);
  await page.evaluate(([body, mentions]) => window.host.writeInGroup(body, mentions), ['Are you open today?', [MY_LID]]);
  await until('the reply in the group', async () => (await sent()).length === 3);
  assert.deepEqual((await sent())[2], [GROUP, 'Answer 8 to Are you open today?']);
  await page.waitForTimeout(1000);
  assert.equal(analyses.length, 8);
  console.log('Group: a mention was answered once, other messages were not.');

  // ---------- "Send" in a result window, after another chat was opened ----------
  await page.evaluate(id => window.host.open(id), ANA);
  await root.getByText('Ana', { exact: true }).waitFor();
  const node = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  await put('actions', [{
    id: 'wait', name: 'Wait a moment', label: 'frontend', isActive: 1, createdAt: Date.now(), updatedAt: Date.now(),
    action: JSON.stringify({ workflowGraph: {
      version: 1, nodes: [node('start', 'start'), node('d', 'delay', { duration: 2, unit: 'seconds' }), node('end', 'end')],
      edges: [{ id: 'a', source: 'start', target: 'd' }, { id: 'b', source: 'd', target: 'end' }],
    } }),
  }]);
  await page.locator('.wa-plus-function-more').press('Enter');
  await page.locator('.wa-plus-action-item', { hasText: 'Wait a moment' }).click();
  await page.evaluate(id => window.host.open(id), BEN);
  const result = page.locator('.wa-send-btn');
  await result.waitFor();
  await page.getByText(`Send to: Ana · +${ANA.split('@')[0]}`).waitFor();
  await shot('result');
  // It is not clear whether it was sent. The message can be closed, the window stays, and it asks before it sends again.
  await page.evaluate(() => { window.host.sendAnswer = 'ERROR_UNKNOWN'; });
  await result.click();
  await page.getByText('It is not clear whether this was sent').waitFor();
  await page.locator('.wa-plus-toast-close').click();
  await page.locator('.wa-plus-toast').waitFor({ state: 'detached' });
  assert.equal(await result.count(), 1);
  await page.evaluate(() => { window.host.sendAnswer = 'OK'; });
  const questions = [];
  page.once('dialog', dialog => { questions.push(dialog.message()); return dialog.accept(); });
  await result.click();
  await result.waitFor({ state: 'detached' });
  await page.waitForTimeout(1000);
  const messages = await sent();
  assert.equal(questions.length, 1);
  assert.equal(messages.length, 4);
  assert.equal(messages[3][0], ANA);
  assert.match(messages[3][1], /2000/);
  assert.equal((await page.evaluate(() => window.host.quoted))[3], `false_${ANA}_1`);
  console.log('Result window: sent once, to the customer it was made for, with the original quoted.');

  // ---------- A quick reply, sent directly ----------
  await put('knowledgeEntries', [{ id: 'k1', title: 'Price list', question: '', answer: 'Ten euros', tags: [], createdAt: new Date(), updatedAt: new Date() }, { id: 'k2', title: 'Price flow', question: '', answer: 'flow_1', answerType: 'workflow', workflowId: 'flow_1', tags: [], createdAt: new Date(), updatedAt: new Date() }]);
  const quick = page.locator('[data-wa-plus-button="quick-reply"]');
  const choose = async () => {
    await quick.click();
    await page.getByText('Price list').waitFor();
    assert.equal(await page.locator('.quick-reply-entry').count(), 1); // not the one that runs a flow
    await page.locator('label', { hasText: 'Send immediately when selecting a reply' }).check();
  };
  await choose();
  await page.evaluate(id => window.host.open(id), ANA);
  await page.locator('.quick-reply-entry').click();
  await page.getByText('The chat has just changed').waitFor();
  assert.equal((await sent()).length, 4);
  await page.evaluate(id => window.host.open(id), BEN);
  await choose();
  await page.locator('.quick-reply-entry').click();
  await until('the quick reply', async () => (await sent()).length === 5);
  assert.deepEqual((await sent())[4], [BEN, 'Ten euros']);
  console.log('Quick reply: sent once, to the open chat.');
} finally {
  await context?.close();
  rmSync(profile, { recursive: true, force: true });
}
