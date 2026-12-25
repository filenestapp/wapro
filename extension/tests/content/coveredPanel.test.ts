import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatPlugins } from '../../content/services/chatPlugins';
import { EventListener } from '../../content/listener/EventListener';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { AutoReplyService } from '../../content/services/AutoReplyService';
import { ChatCompanionUI } from '../../content/services/chatCompanion/ChatCompanionUI';
import { ChatStripUI } from '../../content/services/ui/ChatStripUI';
import { MainUI } from '../../content/services/ui/MainUI';
import { MessageService } from '../../content/services/message/MessageService';
import { MessageForwardingService } from '../../content/services/messageForwarding/MessageForwardingService';
import { PermissionService } from '../../content/services/PermissionService';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { TranslateService } from '../../content/services/TranslateService';
import { setPanelCovered } from '../../content/services/panelCover';

const chatId = '6580001111@c.us';
const message = { id: 'm1', serialized: 'm1', type: 'chat', chatId, from: chatId, body: 'Hello', timestamp: 1, t: 1, fromMe: false } as any;
const wa = { sendMessage: vi.fn(), forwardMessages: vi.fn(), getCallLogs: vi.fn(), getMessageById: vi.fn(), getActiveChatId: vi.fn() };
/** The panel asks and answers. `during` runs while a request of this type is on its way. */
let during: Record<string, () => void>;
let asked: string[];
const answers: Record<string, any> = {
  AI_ASSISTANT_ANALYZE: { success: true, code: 0, data: { type: 'reply', replyContent: 'Hi' } },
  GET_CONTACT_DATA_REQUEST: { contactData: { aiAssistantEnabled: true } },
};
const meanwhile: Array<[string, () => void]> = [
  ['is covered', () => setPanelCovered(true)],
  ['is covered and goes on', () => { setPanelCovered(true); setPanelCovered(false); }],
];

beforeEach(() => {
  asked = [];
  during = {};
  vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockImplementation(async ({ type }: any) => {
    asked.push(type);
    await Promise.resolve();
    during[type]?.();
    return { type, payload: answers[type] } as any;
  });
  vi.spyOn(TranslateService.getInstance(), 'getFormattedChatContext').mockResolvedValue([]);
  vi.spyOn(SmartReplyButtonsUI.getInstance(), 'getAIAssistantBotInfo').mockResolvedValue(null as any);
  vi.spyOn(SmartReplyButtonsUI.getInstance(), 'isCurrentChat').mockReturnValue(false);
});
afterEach(() => {
  setPanelCovered(false);
  vi.restoreAllMocks();
  Object.values(wa).forEach((mock) => mock.mockReset());
});

describe('while the panel is covered', () => {
  const service = () => {
    const messages = MessageService.getInstance() as any;
    messages.WAPro = wa;
    return messages;
  };
  const talk = () => service().processAIAssistantConversation(message, 'Hello', chatId, {}, { useAnimation: false });

  it('an answer is sent otherwise', async () => {
    await talk();
    expect(wa.sendMessage).toHaveBeenCalledOnce();
  });

  it.each(meanwhile)('no answer is sent when it %s while the answer is written', async (_, change) => {
    during.AI_ASSISTANT_ANALYZE = change;
    await talk();
    expect(asked).toContain('AI_ASSISTANT_ANALYZE');
    expect(wa.sendMessage).not.toHaveBeenCalled();
  });

  it('a new message is neither read nor passed on', async () => {
    setPanelCovered(true);
    await service().handleNewMessage({ type: 'NEW_MESSAGE_EVENT', payload: { message: { ...message } } });
    expect(asked).toEqual([]);
  });

  describe('a missed call', () => {
    beforeEach(() => {
      wa.getCallLogs.mockResolvedValue([{ id: { id: 'c1', _serialized: 'c1' }, callOutcome: 'Missed' }]);
      wa.getMessageById.mockResolvedValue({ ...message, id: 'c1' });
      vi.spyOn(AutoReplyService.getInstance(), 'getCallAutoReplySettings')
        .mockReturnValue({ missed: { enabled: true, useAI: false, source: 'custom', message: 'Later', customMessage: 'Later' }, rejected: { enabled: false } } as any);
    });
    const call = () => service().handleCallStateChange({ type: 'CALL', payload: { id: 'c1', stats: 13 } });

    it('is answered otherwise', async () => {
      await call();
      expect(wa.sendMessage).toHaveBeenCalledExactlyOnceWith(chatId, 'Later');
    });

    it.each(meanwhile)('is not answered when it %s meanwhile', async (_, change) => {
      during.GET_CONTACT_DATA_REQUEST = change;
      await call();
      expect(asked).toEqual(['GET_CONTACT_DATA_REQUEST']);
      expect(wa.sendMessage).not.toHaveBeenCalled();
    });
  });

  it.each(meanwhile)('nothing is forwarded when it %s while the rules are read', async (_, change) => {
    const forwarding = MessageForwardingService.getInstance() as any;
    forwarding.initialize(wa);
    const rule = { id: 'r1', name: 'All', enabled: true, sourceChatId: chatId, targetChatId: '1@g.us', matchers: [{ messageTypes: ['chat'] }] };
    const load = vi.spyOn(forwarding, 'loadRulesFromIframe').mockImplementation(async () => [rule]);
    await forwarding.handleNewMessage({ ...message, id: `before ${_}`, serialized: `before ${_}` });
    expect(wa.forwardMessages).toHaveBeenCalledOnce();
    load.mockImplementation(async () => { change(); return [rule]; });
    await forwarding.handleNewMessage({ ...message, id: `after ${_}`, serialized: `after ${_}` });
    expect(wa.forwardMessages).toHaveBeenCalledOnce();
  });

  it('an automatic reply is not sent', async () => {
    const replies = AutoReplyService.getInstance() as any;
    replies.WAPro = wa;
    await replies.sendAutoReply(chatId, 'Hi');
    expect(wa.sendMessage).toHaveBeenCalledOnce();
    setPanelCovered(true);
    await replies.sendAutoReply(chatId, 'Hi');
    expect(wa.sendMessage).toHaveBeenCalledOnce();
  });

  it('the switch for automatic replies does nothing', async () => {
    const ui = Object.create(MainUI.prototype);
    ui.autoReplyEnabled = false;
    ui.sendToIframe = vi.fn();
    setPanelCovered(true);
    await ui.saveAutoReplyState(true);
    expect(ui.autoReplyEnabled).toBe(false);
    expect(ui.sendToIframe).not.toHaveBeenCalled();
  });
});

describe('what the panel says about it', () => {
  const host = {
    sendToIframe: vi.fn(() => ({ requestId: 'initial' })), setAppReady: vi.fn(), getAppReady: () => true, updateLanguageUI: vi.fn(),
    setPermissions: vi.fn(), updateAutoReplyFromIframe: vi.fn(),
  };
  let handler: any;
  const emit = (payload: object, type = 'APP_READY') => handler(new MessageEvent('message', { data: { type, payload } }));
  const conversations = () => (AutoReplyService.getInstance() as any).conversationContexts as Map<string, unknown>;
  beforeEach(() => {
    host.sendToIframe.mockClear();
    host.updateAutoReplyFromIframe.mockClear();
    vi.spyOn(MessageForwardingService.getInstance(), 'initialize').mockImplementation(() => {});
    vi.spyOn(SmartReplyButtonsUI.getInstance(), 'updateButtons').mockImplementation(() => {});
    wa.getActiveChatId.mockResolvedValue(chatId);
    const spy = vi.spyOn(window, 'addEventListener');
    new EventListener(host as any, wa as any, {}).init();
    handler = spy.mock.calls.find((row) => row[0] === 'message')![1];
  });
  afterEach(() => {
    window.removeEventListener('message', handler);
    delete (window as any).__waPlusEventListenerInitialized;
  });

  it('counts at once, before the permissions are saved', async () => {
    let saved!: () => void;
    vi.spyOn(PermissionService.getInstance(), 'save').mockImplementation(() => new Promise<void>((resolve) => { saved = resolve; }));
    const unmount = vi.spyOn(ChatStripUI.getInstance(), 'unmount').mockImplementation(() => {});
    const covered = vi.spyOn(ChatCompanionUI.getInstance(), 'onPanelCovered');
    conversations().set(chatId, { state: 'menu' });
    chatPlugins.set(chatId, [{ id: 'crm', name: 'CRM' }]);
    const done = emit({ covered: true, permissions: {}, autoReplyEnabled: false });
    expect(chatPlugins.get(chatId)).toBeUndefined();
    expect(conversations().size).toBe(0);
    expect(unmount).toHaveBeenCalledOnce();
    expect(covered).toHaveBeenCalledOnce();
    saved();
    await done;
    expect(host.updateAutoReplyFromIframe).toHaveBeenLastCalledWith(false);
    // An update that was on its way does not switch it on again.
    await emit({ autoReplyEnabled: true }, 'AUTO_REPLY_STATE_CHANGED');
    expect(host.updateAutoReplyFromIframe).not.toHaveBeenCalledWith(true);
  });

  it('gives the open chat its tools back afterwards', async () => {
    vi.spyOn(ChatStripUI.getInstance(), 'unmount').mockImplementation(() => {});
    await emit({ covered: false, btnConfig: {} });
    expect(host.sendToIframe).toHaveBeenCalledOnce();
    await emit({ covered: true, btnConfig: {} });
    expect(host.sendToIframe).toHaveBeenCalledOnce();
    await emit({ covered: false, btnConfig: {} });
    expect(host.sendToIframe).toHaveBeenCalledTimes(2);
    expect(host.sendToIframe).toHaveBeenLastCalledWith({ type: 'GET_CONTACT_DATA_REQUEST', payload: { contactId: chatId, startup: true } });
  });

  it('is not changed by a message without it', async () => {
    vi.spyOn(ChatStripUI.getInstance(), 'unmount').mockImplementation(() => {});
    await emit({ covered: true });
    await emit({ btnConfig: {} });
    expect(wa.getActiveChatId).not.toHaveBeenCalled();
  });

  it('starts the companion again after the panel was covered', async () => {
    vi.spyOn(ChatStripUI.getInstance(), 'unmount').mockImplementation(() => {});
    vi.spyOn(ChatCompanionUI.getInstance() as ChatCompanionUI, 'isOpen').mockReturnValue(true);
    const main = MainUI.getInstance() as MainUI;
    main.setAppReady(true);
    let count = 0;
    const sent: any[] = [];
    vi.spyOn(main, 'sendToIframe').mockImplementation((message: any) => {
      sent.push({ ...message, requestId: `companion-${count += 1}` });
      return sent.at(-1);
    });
    const opened = () => sent.filter(({ type }) => type === 'COMPANION_OPEN');
    const answer = (request: any, name: string) => handler(new MessageEvent('message', { data: {
      type: 'COMPANION_DATA', requestId: request.requestId,
      payload: { success: true, contactId: chatId, name, phone: '', tags: [], notes: `note of ${name}`, knownTags: [], session: name },
    } }));
    vi.spyOn(PermissionService.getInstance(), 'hasOperation').mockReturnValue(true);
    vi.spyOn(PermissionService.getInstance(), 'save').mockResolvedValue(undefined);
    const page = () => document.querySelector('.wa-pro-companion')!;

    await emit({ covered: false });
    await emit({ chatId, name: 'Person' }, 'ACTIVE_CHAT_CHANGED');
    await answer(opened()[0], 'Before');
    const box = page().querySelector('textarea')!;
    box.value = 'not saved yet';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await emit({}); // asks again, and the answer is still on its way
    const late = opened().at(-1);

    await emit({ covered: true, permissions: {} });
    expect(page().querySelector('textarea')).toBeNull();
    const before = opened().length;
    await emit({ permissions: {} });
    expect(opened()).toHaveLength(before);
    await answer(late, 'Before');
    expect(page().textContent).not.toContain('Before');

    await emit({ covered: false, permissions: {} });
    expect(opened()).toHaveLength(before + 1);
    await answer(late, 'Before');
    expect(page().textContent).not.toContain('Before');
    await answer(opened().at(-1), 'After');
    expect(page().querySelector('textarea')!.value).toBe('note of After');
    expect(sent.filter(({ type }) => type === 'COMPANION_SAVE')).toEqual([]);
    ChatCompanionUI.getInstance().hide();
  });

  it('tells the companion and the strip about the open chat', async () => {
    document.body.innerHTML = '<div id="main"><header></header></div>';
    const companion = ChatCompanionUI.getInstance() as ChatCompanionUI;
    const show = vi.spyOn(companion, 'show').mockImplementation(() => {});
    const setName = vi.spyOn(companion, 'setName').mockImplementation(() => {});
    (wa as any).getOpenChatName = vi.fn(async () => 'Person');
    const saved = vi.spyOn(companion, 'saved').mockImplementation(() => {});
    await emit({ covered: false, btnConfig: {} });
    await handler(new MessageEvent('message', { data: { type: 'CONTACT_DATA_RESPONSE', requestId: 'initial', payload: { chatId } } }));
    expect(show).toHaveBeenLastCalledWith(chatId);
    await vi.waitFor(() => expect(setName).toHaveBeenCalledWith(chatId, 'Person'));
    (ChatStripUI.getInstance() as ChatStripUI).mount(chatId, undefined);
    expect(document.querySelector('.wa-pro-strip')).not.toBeNull();
    await emit({ chatId: 'news@newsletter', name: 'News' }, 'ACTIVE_CHAT_CHANGED');
    expect(document.querySelector('.wa-pro-strip')).toBeNull();
    expect(show).toHaveBeenLastCalledWith('news@newsletter', 'News');
    await emit({ success: true }, 'COMPANION_SAVED');
    expect(saved).toHaveBeenCalledOnce();
  });
});
