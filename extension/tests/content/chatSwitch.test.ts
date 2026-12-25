import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventListener } from '../../content/listener/EventListener';
import { ActiveChatService } from '../../content/services/ActiveChatService';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';
import { IconManager } from '../../content/services/chatMessage/managers/IconManager';
import { MessageForwardingService } from '../../content/services/messageForwarding/MessageForwardingService';
import { MessageIdMappingService } from '../../content/services/MessageIdMappingService';
import { PermissionService } from '../../content/services/PermissionService';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';

// The buttons on a message, from "WhatsApp shows another chat" to "the panel has sent its data".
const [ana, ben, carl] = ['1@c.us', '2@c.us', '3@c.us'];
const toolbar = '.wa-plus-message-functions';
let ui: any;
let handler: any;
const emit = (type: string, payload?: object) => handler(new MessageEvent('message', { data: { type, payload } }));
const show = (chatId: string) => {
  document.body.innerHTML = `<div id="main"><div class="copyable-area"><div tabindex="0">
    <div data-id="false_${chatId}_X"><div data-testid="msg-container">Text</div></div></div></div></div>`;
};
/** WhatsApp opens a chat. It keeps the pane, so what we put there stays unless we take it away. */
const open = async (chatId: string) => {
  const row = document.querySelector<HTMLElement>('[data-id]');
  if (row) row.dataset.id = `false_${chatId}_X`;
  else show(chatId);
  await emit('ACTIVE_CHAT_CHANGED', { chatId, name: '' });
};
const answer = (chatId: string) => emit('CONTACT_DATA_RESPONSE', { chatId, contactData: { functions: [{ id: 'f', name: 'Price' }] } });
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(ActiveChatService.getInstance() as any, { currentActiveChatId: null, openChatId: null });
  vi.spyOn(MessageForwardingService.getInstance(), 'initialize').mockImplementation(() => {});
  for (const name of ['setChatId', 'insertSmartReplyButtons', 'updateButtons'] as const) {
    vi.spyOn(SmartReplyButtonsUI.getInstance(), name).mockImplementation(() => {});
  }
  vi.spyOn(IconManager.getInstance(), 'loadSVGIcon').mockResolvedValue('<svg></svg>');
  vi.spyOn(MessageIdMappingService.getInstance(), 'preloadForChat').mockResolvedValue(undefined);
  ui = ChatMessageObserverUI.getInstance();
  ui.init();
  const added = vi.spyOn(window, 'addEventListener');
  new EventListener({ sendToIframe: vi.fn(), getAppReady: () => true, getAutoReplyEnabled: () => false } as any, { getActiveChatId: async () => ana } as any, {}).init();
  handler = added.mock.calls.find(([type]) => type === 'message')![1];
});
afterEach(async () => {
  await emit('GOTO_EMPTY_CHAT');
  window.removeEventListener('message', handler);
  delete (window as any).__waPlusEventListenerInitialized;
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('takes the buttons and the chat away at once, also if the panel never answers', async () => {
  await open(ana);
  await answer(ana);
  await later(2000);
  expect(ui.currentChatId).toBe(ana);
  expect(document.querySelectorAll(toolbar)).toHaveLength(1);
  document.body.insertAdjacentHTML('beforeend', '<div class="wa-plus-actions-dropdown"></div>');
  await open(ben);
  expect(ui.currentChatId).toBeUndefined();
  expect(document.querySelector(`${toolbar}, .wa-plus-actions-dropdown`)).toBeNull();
  await later(60_000);
  expect(ui.currentChatId).toBeUndefined();
  expect(document.querySelector(toolbar)).toBeNull();
  await answer(ben);
  await later(2000);
  expect(ui.currentChatId).toBe(ben);
  expect(document.querySelectorAll(toolbar)).toHaveLength(1);
});

it('never knows the second chat while the third one is open', async () => {
  await open(ana);
  await answer(ana);
  await later(2000);
  await open(ben);
  await answer(ben);
  await later(500);
  await open(carl); // the second one was to be set up in half a second
  await later(5000);
  expect(ui.currentChatId).toBeUndefined();
  await answer(ben); // and its data comes once more, late
  await later(5000);
  expect(ui.currentChatId).toBeUndefined();
  await answer(carl);
  await later(2000);
  expect(ui.currentChatId).toBe(carl);
});

it('goes back to the first chat, and stays with nobody when no chat is open', async () => {
  await open(ana);
  await answer(ana);
  await later(2000);
  await open(ben);
  await open(ana);
  await answer(ben);
  await answer(ana);
  await later(2000);
  expect(ui.currentChatId).toBe(ana);
  await emit('ACTIVE_CHAT_CHANGED', { chatId: ana, name: '' }); // the same one again changes nothing
  expect(ui.currentChatId).toBe(ana);
  await emit('GOTO_EMPTY_CHAT');
  expect(ui.currentChatId).toBeUndefined();
  await answer(ana);
  await later(2000);
  expect(ui.currentChatId).toBeUndefined();
});

it.each([['stays', false], ['changes', true], ['changes and comes back', 'back']])('the list of functions that comes late, when the chat %s', async (_name, change) => {
  let list!: (answer: unknown) => void;
  vi.spyOn(PermissionService.getInstance(), 'has').mockReturnValue(true);
  vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockReturnValue(new Promise(resolve => { list = resolve; }) as any);
  await open(ana);
  await answer(ana);
  await later(2000);
  document.querySelector<HTMLElement>('.wa-plus-function-more')!.click();
  await later(100);
  if (change) {
    await open(ben);
    await answer(ben);
    await later(2000);
  }
  if (change === 'back') {
    await open(ana);
    await answer(ana);
    await later(2000);
  }
  list({ payload: { success: true, data: [{ id: 'x', name: 'Other' }] } });
  await later(500);
  expect(document.querySelectorAll('.wa-plus-actions-dropdown')).toHaveLength(change ? 0 : 1);
});
