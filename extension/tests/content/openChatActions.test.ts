import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { en } from '../../content/i18n/translations/en.js';
import { ActiveChatService } from '../../content/services/ActiveChatService';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';
import { MessageService } from '../../content/services/message/MessageService';
import { PermissionService } from '../../content/services/PermissionService';
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager';
import { QuickReplyManager } from '../../content/services/smartReply/managers/QuickReplyManager';
import { ChatStripUI } from '../../content/services/ui/ChatStripUI';
import { SlashReplyUI } from '../../content/services/ui/SlashReplyUI';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { WAProService } from '../../content/services/WAProService';
import { toast } from '../../content/utils/toastUtils';

// The buttons under a chat work for the chat that is open in WhatsApp.
const [ana, ben] = ['1@c.us', '2@c.us'];
const botInfo = { role: 'Sales', workContent: 'Answers customers' };
let openChat: string;
let wa: any;
let posted: ReturnType<typeof vi.spyOn>;
let chats: any;

/** WhatsApp opens a chat. The buttons stay, because it keeps the box to write in. */
const open = (chatId: string) => {
  openChat = chatId;
  chats.leave(chatId);
};
const answer = async (chatId: string, aiAssistantEnabled = false) => {
  chats.handleActiveChatChange(chatId, { aiAssistantEnabled }, {});
  await vi.advanceTimersByTimeAsync(1500);
};
const later = () => vi.advanceTimersByTimeAsync(4000);
const settle = () => vi.advanceTimersByTimeAsync(200);
const button = (name: string) => document.querySelector<HTMLElement>(`[data-wa-plus-button="${name}"]`)!;
const showReplies = async (direct: boolean) => {
  button('quick-reply').click();
  await settle();
  const box = document.querySelector<HTMLInputElement>('body > div input[type="checkbox"]:not(#ai-assistant-checkbox)')!;
  box.checked = direct;
};
const choose = async () => {
  document.querySelector<HTMLElement>('.quick-reply-entry')!.click();
  await settle();
};
const switched = () => posted.mock.calls.filter(([m]: any) => m.type === 'UPDATE_CONTACT_AI_ASSISTANT').map(([m]: any) => m.payload);

beforeEach(async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="main"><footer><div contenteditable="true"></div></footer></div>';
  wa = { getActiveChatId: vi.fn(async () => openChat), sendMessage: vi.fn(async () => ({ messageSendResult: 'OK' })), setInputText: vi.fn() };
  vi.spyOn(PermissionService.getInstance(), 'has').mockReturnValue(true);
  vi.spyOn(QuickReplyManager.getInstance(), 'getKnowledgeEntriesFromIframe')
    .mockResolvedValue({ knowledgeEntries: [{ title: 'Price', answer: 'Ten euros' }] });
  vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockResolvedValue({ payload: { success: true, data: botInfo } } as any);
  vi.spyOn(ChatStripUI.getInstance(), 'mount').mockImplementation(() => {});
  vi.spyOn(PluginManager.getInstance(), 'displayPluginsInChat').mockResolvedValue(undefined);
  const observer = ChatMessageObserverUI.getInstance();
  for (const name of ['init', 'setCurrentChatId', 'initializeChatMessageObserver', 'leaveChat'] as const) {
    vi.spyOn(observer, name).mockImplementation(() => {});
  }
  posted = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  chats = ActiveChatService.getInstance();
  Object.assign(chats, { currentActiveChatId: null, openChatId: null });
  chats.setWAPro(wa, {});
  open(ana);
  await answer(ana);
});
afterEach(() => {
  SmartReplyButtonsUI.getInstance().removeSmartReplyButtons();
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('sends a quick reply to the chat that is open', async () => {
  open(ben);
  await showReplies(true);
  await choose();
  expect(wa.sendMessage.mock.calls).toEqual([[ben, 'Ten euros']]);
});

it('fills in a quick reply in the chat that is open', async () => {
  open(ben);
  await showReplies(false);
  await choose();
  expect(wa.setInputText.mock.calls).toEqual([['Ten euros', ben]]);
});

it.each([true, false])('neither sends nor fills in when the chat changes while the list is open (direct: %s)', async direct => {
  await showReplies(direct);
  open(ben);
  await answer(ben);
  await choose();
  expect(wa.sendMessage).not.toHaveBeenCalled();
  expect(wa.setInputText).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(en.chatJustChanged);
});

it.each([
  ['no chat is open', async () => null, en.chatJustChanged],
  ['it is not connected', async () => 'OFFLINE', en.whatsappUnavailable],
  ['it fails', async () => { throw new Error('No'); }, en.whatsappUnavailable],
  ['it never answers', () => new Promise(() => {}), en.whatsappUnavailable],
])('neither sends nor fills in when WhatsApp does not say which chat is open: %s', async (_name, active, message) => {
  const warn = vi.spyOn(toast, 'warning');
  await showReplies(true);
  wa.getActiveChatId.mockImplementation(active);
  await choose();
  await later();
  const slash = SlashReplyUI.getInstance() as any;
  slash.items = [{ title: 'Price', answer: 'Ten euros' }];
  void slash.choose(0);
  await later();
  expect(wa.sendMessage).not.toHaveBeenCalled();
  expect(wa.setInputText).not.toHaveBeenCalled();
  expect(warn.mock.calls).toEqual([[message], [message]]);
});

it('says so when the text could not be filled in', async () => {
  wa.setInputText.mockResolvedValue(null);
  await showReplies(false);
  await choose();
  expect(document.body.textContent).toContain(en.quickReplySetFailed);
});

it('takes the "/" list away with the chat it was opened in', () => {
  const close = vi.spyOn(SlashReplyUI.getInstance(), 'close');
  open(ana);
  expect(close).not.toHaveBeenCalled();
  open(ben);
  expect(close).toHaveBeenCalled();
});

it('fills in a reply from the "/" list in the chat that is open', async () => {
  const slash = SlashReplyUI.getInstance() as any;
  open(ben);
  slash.items = [{ title: 'Price', answer: 'Ten euros' }];
  await slash.choose(0);
  expect(wa.setInputText.mock.calls).toEqual([['Ten euros', ben]]);
});

it('fills in nothing from the "/" list when the chat changes before WhatsApp answers', async () => {
  const slash = SlashReplyUI.getInstance() as any;
  slash.items = [{ title: 'Price', answer: 'Ten euros' }];
  let say = (_: string) => {};
  wa.getActiveChatId.mockReturnValue(new Promise(resolve => { say = resolve; }));
  const done = slash.choose(0);
  open(ben);
  say(ben);
  await done;
  expect(wa.setInputText).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(en.chatJustChanged);
});

it('shows what is saved while WhatsApp does not answer', async () => {
  const checkbox = button('ai-assistant').querySelector('input')!;
  wa.getActiveChatId.mockReturnValue(new Promise(() => {}));
  checkbox.click();
  expect(checkbox.checked).toBe(false);
  await later();
  expect(checkbox.checked).toBe(false);
  expect(switched()).toEqual([]);
  expect(document.body.textContent).toContain(en.whatsappUnavailable);
});

it('keeps the switch as it is when the settings cannot be read', async () => {
  const checkbox = button('ai-assistant').querySelector('input')!;
  let ready = (_: unknown) => {};
  vi.mocked(ApiProxyService.getInstance().sendToIframe).mockReturnValue(new Promise(resolve => { ready = resolve; }) as any);
  checkbox.click();
  await settle();
  open(ben);
  await answer(ben, true);
  ready({ payload: { success: false } });
  await settle();
  expect(checkbox.checked).toBe(true);
  expect(posted.mock.calls.filter(([m]: any) => m.type === 'OPEN_SETTINGS')).toEqual([]);
});

it('writes no AI draft when the chat changes while it is prepared', async () => {
  const draft = vi.spyOn(MessageService.getInstance(), 'draftAIAssistantReplyForChat').mockResolvedValue('Hello');
  let ready = (_: unknown) => {};
  vi.mocked(ApiProxyService.getInstance().sendToIframe).mockReturnValue(new Promise(resolve => { ready = resolve; }) as any);
  button('ai-assistant').click();
  await settle();
  open(ben);
  await answer(ben);
  ready({ payload: { success: true, data: botInfo } });
  await settle();
  expect(draft).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(en.chatJustChanged);
});

it('switches the assistant on for the chat that is open', async () => {
  const checkbox = button('ai-assistant').querySelector('input')!;
  open(ben);
  checkbox.click();
  await settle();
  expect(switched()).toEqual([]);
  expect(checkbox.checked).toBe(false);
  expect(document.body.textContent).toContain(en.chatJustChanged);
  await answer(ben);
  checkbox.click();
  await settle();
  expect(switched()).toEqual([{ contactId: ben, enabled: true }]);
  expect(checkbox.checked).toBe(true);
});

it('does not switch the assistant on when the chat changes while the settings are read', async () => {
  const checkbox = button('ai-assistant').querySelector('input')!;
  let ready = (_: unknown) => {};
  vi.mocked(ApiProxyService.getInstance().sendToIframe).mockReturnValue(new Promise(resolve => { ready = resolve; }) as any);
  checkbox.click();
  await settle();
  open(ben);
  await answer(ben);
  ready({ payload: { success: true, data: botInfo } });
  await settle();
  expect(switched()).toEqual([]);
  expect(checkbox.checked).toBe(false);
});

it('writes an AI draft only for the chat that is open', async () => {
  const draft = vi.spyOn(MessageService.getInstance(), 'draftAIAssistantReplyForChat').mockResolvedValue('Hello');
  open(ben);
  button('ai-assistant').click();
  await settle();
  expect(draft).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(en.chatJustChanged);
  await answer(ben);
  button('ai-assistant').click();
  await settle();
  expect(draft.mock.calls.map(([chatId]) => chatId)).toEqual([ben]);
});

it('fills in no text that WhatsApp refuses', async () => {
  const refuse = async () => { throw new Error('Chat not found'); };
  vi.stubGlobal('WPP', { chat: { setInputText: refuse, getActiveChat: () => ({ id: { _serialized: openChat } }) } });
  const service = WAProService.getInstance() as WAProService;
  const box = document.querySelector<HTMLElement>('footer [contenteditable]')!;
  open(ben);
  expect(await service.setInputText('For Ana', ana)).toBeNull();
  expect(box.textContent).toBe('');
  expect(await service.setInputText('For Ben', ben)).toBe(true);
  expect(box.textContent).toBe('For Ben');
  vi.unstubAllGlobals();
});
