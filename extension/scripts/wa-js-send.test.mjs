import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { paths } from './update-wa-js.mjs';

// Load the shipped code unchanged. Only WhatsApp's native modules are fixtures.
function packagedChat() {
  const browser = {
    require: id => id === '__debug' ? { modulesMap: {} } : undefined,
    __d() {}, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    navigator: { userAgent: '', language: 'en' }, location: { href: 'https://web.whatsapp.com/' },
    document: { title: 'WhatsApp', referrer: '' }, localStorage: {}, URLSearchParams, URL,
  };
  browser.self = browser.window = browser;
  runInNewContext(readFileSync(paths.bundle, 'utf8'), browser);
  const { loader, chat } = browser.WPP;
  const state = {};
  class Wid {
    static isXWid() {}
    constructor(value) { this.value = value; this.server = 'g.us'; }
    toString() { return this.value; }
    isGroup() { return true; }
    isLid() { return false; }
    isBot() { return false; }
    isUser() { return false; }
    equals() { return true; }
  }
  class Groups {
    onParentGroupChange() {}
    async find() {}
    get() { return { id: 'group', groupType: 'COMMUNITY', joinedSubgroups: [], isParentGroup: true }; }
  }
  const id = new Wid('1@g.us');
  const model = { id, get isParentGroup() { return state.community; } };
  loader.injectFallbackModule('groups', { default: new Groups() });
  loader.injectFallbackModule('wid', { default: Wid, isWidlike: w => w instanceof Wid, createWidFromWidLike: w => w, createWid: w => new Wid(w) });
  loader.injectFallbackModule('native', {
    findOrCreateLatestChat: async () => state.noChat ? {} : { chat: model },
    ChatCollection: { get: () => {
      if (state.noStore) return undefined;
      if (state.changedGroup && state.read++) return { id: { isGroup: () => false } };
      return model;
    } },
    getMaybeMeUser: () => id, getMaybeMeLidUser: () => state.noLid ? null : id,
    ACK: { CLOCK: 0 }, ACK_STRING: {}, unixTime: () => 1, getEphemeralFields: () => ({}),
  });
  const send = (body = 'Hello', options = {}) => chat.sendTextMessage(id, body, {
    messageId: { fromMe: true, remote: id }, linkPreview: false, markIsRead: false, ...options,
  });
  return { state, send, afterSend: () => chat.sendRawMessage(id, { type: 'chat' }, {}, true) };
}

test('packaged sends reject invalid groups, mentions and community parents before queueing', async () => {
  const { state, send } = packagedChat();
  state.community = true;
  await assert.rejects(send(), { code: 'can_not_send_message_to_this_groupType' });
  state.community = false;
  await assert.rejects(send('Hi', { mentionedList: ['2@g.us'] }), { code: 'mentioned_is_not_user' });
  // The group disappeared between finding the chat and checking its participants.
  Object.assign(state, { changedGroup: true, read: 0 });
  await assert.rejects(send('Hi @123'), { code: 'not_a_group' });
});

test('packaged sends identify failed chat and account lookups only before sending', async () => {
  const { state, send, afterSend } = packagedChat();
  for (const [flag, message] of [
    ['noChat', 'Failed to find or create chat for 1@g.us'],
    ['noStore', 'Chat not found in ChatStore for 1@g.us'],
    ['noLid', 'The account LID is unavailable'],
  ]) {
    state[flag] = true;
    await assert.rejects(send(), { code: 'send_lookup_failed', message });
    await assert.rejects(afterSend(), error => error.message === message && !error.code);
    state[flag] = false;
  }
});
