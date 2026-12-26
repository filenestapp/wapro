import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { paths } from './update-wa-js.mjs';

// Load the shipped code unchanged. Only WhatsApp's native modules are fixtures.
export function packagedChat() {
  const browser = {
    require: id => id === '__debug' ? { modulesMap: {} } : undefined,
    __d() {}, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    navigator: { userAgent: '', language: 'en' }, location: { href: 'https://web.whatsapp.com/' },
    document: { title: 'WhatsApp', referrer: '' }, localStorage: {}, URLSearchParams, URL, Error, File,
  };
  browser.self = browser.window = browser;
  runInNewContext(readFileSync(paths.bundle, 'utf8'), browser);
  const { loader, chat } = browser.WPP;
  const state = { queued: 0 };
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
  const model = { id, msgs: { on() {}, off() {} }, get isParentGroup() { return state.community; } };
  loader.injectFallbackModule('groups', { default: new Groups() });
  loader.injectFallbackModule('wid', { default: Wid, isWidlike: w => w instanceof Wid, createWidFromWidLike: w => w, createWid: w => new Wid(w) });
  loader.injectFallbackModule('opaque', { default: { createFromData: async file => file } });
  loader.injectFallbackModule('native', {
    get getMeLidUserOrThrow() {
      if (state.lidError) return () => { throw state.lidError; };
    },
    getUploadLimit: () => 1024,
    prepRawMedia: () => ({
      async waitForPrep() { if (state.prepError) throw state.prepError; },
      async sendToChat() { state.queued++; throw new Error('Lost acknowledgement'); },
    }),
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
  const sendFile = () => chat.sendFileMessage(id, new File(['a'], 'a.txt', { type: 'text/plain' }), {
    type: 'document', messageId: { fromMe: true, remote: id }, markIsRead: false,
  });
  return { state, send, sendFile, accountLid: browser.WPP.conn.getMyUserLid };
}
