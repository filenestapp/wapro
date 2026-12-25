import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventListener } from '../../content/listener/EventListener';
import { ActiveChatService } from '../../content/services/ActiveChatService';
import { SmartReplyButtonsUI } from '../../content/services/ui/SmartReplyButtonsUI';
import { MessageForwardingService } from '../../content/services/messageForwarding/MessageForwardingService';
import { WAProService } from '../../content/services/WAProService';

describe('actions when the chat precedes panel initialization', () => {
  const host = {
    sendToIframe: vi.fn(() => ({ requestId: 'initial' })),
    setAppReady: vi.fn(), getAppReady: () => true, updateLanguageUI: vi.fn(),
  };
  const readActive = vi.fn();
  const activate = vi.fn();
  let handler: EventListenerOrEventListenerObject;
  async function emit(type: string, payload: object, requestId?: string) {
    await (handler as any)(new MessageEvent('message', { data: { type, payload, requestId } }));
  }
  beforeEach(() => {
    vi.spyOn(MessageForwardingService.getInstance(), 'initialize').mockImplementation(() => {});
    vi.spyOn(SmartReplyButtonsUI.getInstance(), 'updateButtons').mockImplementation(() => {});
    vi.spyOn(ActiveChatService.getInstance(), 'handleActiveChatChange').mockImplementation(activate);
    vi.spyOn(ActiveChatService.getInstance(), 'setWAPro').mockImplementation(() => {});
    const listener = new EventListener(host as any, { getActiveChatId: readActive, getOpenChatName: async () => '' } as any, {});
    const spy = vi.spyOn(window, 'addEventListener');
    listener.init();
    handler = spy.mock.calls.find(row => row[0] === 'message')![1];
  });
  afterEach(() => {
    window.removeEventListener('message', handler);
    delete (window as any).__waPlusEventListenerInitialized;
    vi.restoreAllMocks();
    vi.clearAllMocks();
    readActive.mockReset();
  });
  it('requests the already open chat once and initializes the toolbar', async () => {
    readActive.mockResolvedValue('a');
    await emit('APP_READY', {});
    expect(readActive).not.toHaveBeenCalled();
    await emit('APP_READY', { btnConfig: {} });
    await emit('APP_READY', { btnConfig: {} });
    expect(host.sendToIframe).toHaveBeenCalledTimes(1);
    expect(host.sendToIframe).toHaveBeenCalledWith({ type: 'GET_CONTACT_DATA_REQUEST', payload: { contactId: 'a', startup: true } });
    await emit('CONTACT_DATA_RESPONSE', { chatId: 'a', contactData: {} }, 'initial');
    expect(activate).toHaveBeenCalledWith('a', {}, undefined);
  });
  it('ignores late responses if the live chat changed during startup', async () => {
    readActive.mockResolvedValueOnce('a').mockResolvedValueOnce('b');
    await emit('APP_READY', { btnConfig: {} });
    await emit('CONTACT_DATA_RESPONSE', { chatId: 'a', contactData: {} }, 'initial');
    expect(activate).not.toHaveBeenCalled();
  });
  it('returns only the ID through the page bridge', async () => {
    const spy = vi.spyOn(WAProService.getInstance(), 'getActiveChatId');
    const wpp = (window as any).WPP;
    try {
      (window as any).WPP = { chat: { getActiveChat: () => ({ id: { _serialized: 'a' } }) } };
      expect(await WAProService.getInstance().getActiveChatId()).toBe('a');
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      (window as any).WPP = wpp;
    }
  });
});
