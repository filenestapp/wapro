import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../content/i18n/translations/en.js';
import { AIAssistantManager } from '../../content/services/smartReply/managers/AIAssistantManager';
import { isTextReply, QuickReplyManager } from '../../content/services/smartReply/managers/QuickReplyManager';
import { SlashReplyUI } from '../../content/services/ui/SlashReplyUI';
import { WAProService } from '../../content/services/WAProService';
import { toast } from '../../content/utils/toastUtils';
import { knowledgeService } from '../../src/services/knowledgeService';
import { whatsappService } from '../../src/services/whatsapp';
import { initializeDatabase } from '../../src/utils/database';
import * as bridge from '../../src/utils/desktopPanelBridge';

const ana = '1@c.us';
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a quick reply that runs a flow', () => {
  const entries = [
    { id: 'a', title: 'Price', answer: 'Ten euros', answerType: 'text', tags: [] },
    { id: 'b', title: 'Price flow', answer: 'flow_123', answerType: 'workflow', workflowId: 'flow_123', tags: [] },
    { id: 'c', title: 'Price old', answer: 'flow_456', workflowId: 'flow_456', tags: [] },
    { id: 'd', title: 'Price plain', answer: 'About ten', tags: [] },
    { id: 'e', title: 'Price former flow', answer: 'Nine euros', answerType: 'text', workflowId: 'flow_789', tags: [] },
    { id: 'f', title: 'Price wrong kind', answer: 'flow_789', answerType: 'text', workflowId: 'flow_789', tags: [] },
  ];
  /** What the panel really answers. */
  const fromPanel = async () => {
    await initializeDatabase('quick-replies', { skipDefaults: true });
    vi.spyOn(knowledgeService, 'list').mockResolvedValue(entries as any);
    const out = vi.spyOn(bridge, 'postMessageToHost').mockImplementation(() => {});
    await whatsappService.handleMessage(new MessageEvent('message', { source: window, data: { type: 'KNOWLEDGE_ENTRIES_REQUEST', payload: {}, requestId: 'k' } }));
    await vi.waitFor(() => expect(out).toHaveBeenCalled());
    return (out.mock.calls.map(([message]: any) => message).find(message => message.requestId === 'k')).payload;
  };
  const manager = QuickReplyManager.getInstance();

  it('is known by its kind, also without the ID of the flow', () => {
    expect(isTextReply({ title: 'a', answer: 'flow_1', answerType: 'workflow' })).toBe(false);
    expect(isTextReply({ title: 'a', answer: 'Ten', answerType: 'text' })).toBe(true);
  });

  it('is not in the list of the button', async () => {
    vi.spyOn(manager, 'getKnowledgeEntriesFromIframe').mockResolvedValue(await fromPanel());
    manager.initialize({ getActiveChatId: async () => ana });
    await manager.showQuickReplyPopup(document.createElement('button'));
    const list = [...document.querySelectorAll('.quick-reply-entry')].map(entry => entry.textContent);
    expect(list).toHaveLength(3);
    expect(list.join()).toContain('Nine euros');
    expect(list.join()).not.toMatch(/flow_|Price flow|Price old|wrong kind/);
  });

  it('is not in the "/" list', async () => {
    vi.spyOn(manager, 'getKnowledgeEntriesFromIframe').mockResolvedValue(await fromPanel());
    document.body.innerHTML = '<footer><div contenteditable="true">/pri</div></footer>';
    const slash = SlashReplyUI.getInstance() as any;
    slash.cache = null;
    const found = await slash.load();
    slash.items = [];
    const { rankQuickReplies } = await import('../../content/services/ui/SlashReplyUI');
    expect(rankQuickReplies(found, 'pri').map(entry => entry.title)).toEqual(['Price', 'Price plain', 'Price former flow']);
    slash.cache = null;
  });
});

describe('a quick reply that is sent directly', () => {
  it.each([
    ['is sent', async () => ({ messageSendResult: 'OK' }), undefined],
    ['is refused', async () => ({ outcome: 'failed', messageSendResult: 'Invalid WID' }), en.quickReplySendFailed],
    ['has no clear result', async () => ({ messageSendResult: 'ERROR_UNKNOWN' }), en.companionReplyUnsure],
    ['gets no answer', async () => { throw new Error('timed out'); }, en.companionReplyUnsure],
    ['is not connected', async () => 'OFFLINE', en.companionReplyUnsure],
  ])('%s', async (_name, sendMessage, message) => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
    const manager = QuickReplyManager.getInstance();
    manager.initialize({ getActiveChatId: async () => ana, sendMessage });
    await manager.applyQuickReply('Ten euros', true);
    expect(error.mock.calls).toEqual(message ? [[message]] : []);
  });
});

describe('the text in the message box while AI writes an automatic reply', () => {
  const waiting = en.aiAssistantThinking;
  const drafts: Record<string, string> = {};
  let open: string;
  let manager: any;
  const box = () => document.querySelector<HTMLElement>('footer [contenteditable]')!;
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  const show = (id: string) => {
    if (open) drafts[open] = box().textContent!;
    open = id;
    box().textContent = drafts[id] || '';
  };
  beforeEach(() => {
    for (const id of Object.keys(drafts)) delete drafts[id];
    open = '';
    document.body.innerHTML = '<div id="main"><footer><div contenteditable="true" role="textbox"></div></footer></div><div id="b"><span class="wa-plus-icon"></span><span>AI</span></div>';
    show(ana);
    const chat = (id: string) => ({ id: { _serialized: id }, getComposeContents: () => ({ text: open === id ? box().textContent : drafts[id] }) });
    vi.stubGlobal('WPP', { chat: {
      get: chat, getActiveChat: () => chat(open),
      setInputText: async (text: string, id = open) => { if (id === open) box().textContent = text; else drafts[id] = text; return { text }; },
    } });
    manager = AIAssistantManager.getInstance();
    manager.initialize({}, ana, new (WAProService as any)());
  });
  const start = async () => { manager.startAnimation(document.querySelector('#b'), ana); await settle(); };
  const stop = async () => { manager.stopAnimation(); await settle(); };

  it('comes and goes in an empty box', async () => {
    await start();
    expect(box().textContent).toBe(waiting);
    await stop();
    expect(box().textContent).toBe('');
  });

  it('never replaces what the user is writing', async () => {
    box().textContent = 'Dear Ana';
    await start();
    expect(box().textContent).toBe('Dear Ana');
    await stop();
    expect(box().textContent).toBe('Dear Ana');
  });

  it('leaves what the user has written meanwhile', async () => {
    await start();
    box().textContent = `${waiting} Dear Ana`;
    await stop();
    expect(box().textContent).toBe('Dear Ana');
    await start();
    box().textContent = 'Something else';
    await stop();
    expect(box().textContent).toBe('Something else');
  });

  it('is not written any more after three seconds', async () => {
    const page = manager.waPro;
    manager.waPro = { fillEmptyInput: async (...args: any[]) => { vi.setSystemTime(Date.now() + 3000); return page.fillEmptyInput(...args); }, removeInputText: vi.fn() };
    vi.useFakeTimers({ toFake: ['Date'] });
    await start();
    expect(box().textContent).toBe('');
    await stop();
    expect(manager.waPro.removeInputText).not.toHaveBeenCalled();
  });

  it('is not looked for when the box was taken', async () => {
    const remove = vi.spyOn(manager.waPro, 'removeInputText');
    box().textContent = 'Dear Ana';
    await start();
    box().textContent = `${waiting} is what it says`;
    await stop();
    expect(remove).not.toHaveBeenCalled();
    expect(box().textContent).toBe(`${waiting} is what it says`);
  });

  it('keeps the space or line break that the user has just typed', async () => {
    for (const typed of ['Dear ', 'Dear Ana,\n']) {
      box().textContent = '';
      await start();
      box().textContent = `${waiting} ${typed}`;
      await stop();
      expect(box().textContent).toBe(typed);
    }
  });

  it('is also taken away while the box is not on the page, as during a recording', async () => {
    await start();
    const footer = document.querySelector('footer')!;
    const main = footer.parentElement!;
    const input = box();
    footer.remove();
    const chat = { id: { _serialized: ana }, getComposeContents: () => ({ text: input.textContent }) };
    Object.assign((window as any).WPP.chat, {
      get: () => chat, getActiveChat: () => chat, setInputText: async (text: string) => { input.textContent = text; return { text }; },
    });
    await stop();
    main.append(footer);
    expect(box().textContent).toBe('');
  });

  it('is also found when WhatsApp shows the emoji as a picture', async () => {
    await start();
    box().innerHTML = `<p><img alt="🤖">${waiting.replace('🤖', '')}</p>`;
    await stop();
    expect(box().textContent).toBe('');
  });

  it('does not stay in a chat that was left, and the next chat is not touched', async () => {
    await start();
    show('2@c.us');
    box().textContent = 'Hello Ben';
    manager.initialize({}, '2@c.us', manager.waPro);
    await stop();
    expect(drafts[ana]).toBe('');
    expect(box().textContent).toBe('Hello Ben');
  });

  it('does not touch what it cannot read', async () => {
    await start();
    box().innerHTML = `${waiting} <span contenteditable="false">@Carl</span> hi`;
    await stop();
    expect(box().querySelector('span')).not.toBeNull();
  });
});
