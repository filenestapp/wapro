import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageForwardingService } from '../../content/services/messageForwarding/MessageForwardingService';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { toast } from '../../content/utils/toastUtils';
import { NO_ANSWER } from '../../src/utils/noAnswer';
import { Singleton } from '../../content/utils/Singleton';

describe('MessageForwardingService', () => {
  beforeEach(() => {
    (Singleton as any).instances = new Map();
  });

  it('forwards media messages with caption display enabled', async () => {
    const rule = {
      id: 'r1',
      name: 'Image forwarding',
      enabled: true,
      sourceChatId: '120363111@g.us',
      targetChatId: '120363222@g.us',
      matchers: [{ messageTypes: ['image'] }],
    };
    const apiProxy = ApiProxyService.getInstance() as ApiProxyService;
    vi.spyOn(apiProxy, 'sendToIframe').mockResolvedValue({
      type: 'MESSAGE_FORWARD_RULES_RESPONSE',
      payload: { rules: [rule] },
    } as any);

    const waPro = {
      forwardMessages: vi.fn().mockResolvedValue([]),
    };
    const service = MessageForwardingService.getInstance() as MessageForwardingService;
    service.initialize(waPro);

    await service.handleNewMessage({
      id: 'false_120363111@g.us_IMG',
      serialized: 'false_120363111@g.us_IMG',
      chatId: '120363111@g.us',
      type: 'image',
      caption: 'damage photo',
      fromMe: false,
    });

    expect(waPro.forwardMessages).toHaveBeenCalledWith(
      '120363222@g.us',
      ['false_120363111@g.us_IMG'],
      { displayCaptionText: true },
    );
  });

  it('says that it is not certain when no answer arrives, and does not forward the message again', async () => {
    const rule = { id: 'r9', name: 'Slow', enabled: true, sourceChatId: '1@g.us', targetChatId: '9@g.us', matchers: [{ messageTypes: ['chat'] }] };
    vi.spyOn(ApiProxyService.getInstance() as ApiProxyService, 'sendToIframe').mockResolvedValue({ payload: { rules: [rule] } } as any);
    const error = vi.spyOn(toast, 'error').mockClear().mockImplementation(() => {});
    const forwardMessages = vi.fn().mockRejectedValue(Object.assign(new Error('timed out'), { code: NO_ANSWER }));
    const service = MessageForwardingService.getInstance() as MessageForwardingService;
    service.initialize({ forwardMessages });
    const message = { id: 'm9', serialized: 'm9', chatId: '1@g.us', type: 'chat', body: 'x', fromMe: false };
    await service.handleNewMessage(message);
    await service.handleNewMessage(message);
    expect(forwardMessages).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/not certain.*Slow/));
    // A real failure of the same rule is another thing to know.
    forwardMessages.mockResolvedValue(['m10']);
    await service.handleNewMessage({ ...message, id: 'm10', serialized: 'm10' });
    expect(error).toHaveBeenCalledTimes(2);
    expect(error.mock.lastCall![0]).toMatch(/not forwarded.*Slow/);
  });

  it.each([
    ['lost answer', async () => { throw new Error('connection lost'); }, 1],
    ['no result', async () => undefined, 1],
    ['refused', async () => ['m'], 2],
    ['not queued', async () => ({ outcome: 'failed', messageSendResult: 'Missing chat' }), 2],
    ['sent', async () => [], 1],
  ] as const)('only releases a definitely failed forward: %s', async (_, answer, count) => {
    const rule = { id: 'r', name: 'Forward', enabled: true, sourceChatId: '1@g.us', targetChatId: '2@g.us', matchers: [{ messageTypes: ['chat'] }] };
    vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockResolvedValue({ payload: { rules: [rule] } } as any);
    const service = MessageForwardingService.getInstance();
    const forwardMessages = vi.fn(answer);
    service.initialize({ forwardMessages });
    const message = { id: 'm', chatId: '1@g.us', type: 'chat', body: 'x', fromMe: false };
    await service.handleNewMessage(message);
    await service.handleNewMessage(message);
    expect(forwardMessages).toHaveBeenCalledTimes(count);
  });

  it('shows the failures of two rules at once', async () => {
    const rule = (id: string) => ({ id, name: `Rule ${id}`, enabled: true, sourceChatId: '1@g.us', targetChatId: `${id}@g.us`, matchers: [{ messageTypes: ['chat'] }] });
    vi.spyOn(ApiProxyService.getInstance() as ApiProxyService, 'sendToIframe').mockResolvedValue({ payload: { rules: [rule('7'), rule('8')] } } as any);
    vi.mocked(toast.error).mockRestore?.();
    const service = MessageForwardingService.getInstance() as MessageForwardingService;
    service.initialize({ forwardMessages: vi.fn().mockRejectedValue(new Error('not a member')) });
    await service.handleNewMessage({ id: 'm1', serialized: 'm1', chatId: '1@g.us', type: 'chat', body: 'x', fromMe: false });
    const shown = document.querySelector('.wa-plus-toast')!.textContent;
    expect(shown).toContain('Rule 7');
    expect(shown).toContain('Rule 8');
    document.querySelector('.wa-plus-toast')!.remove();
  });

  it('tells the user when a rule fails, but not with every message', async () => {
    vi.useFakeTimers();
    try {
      const rule = (id: string) => ({ id, name: `Rule ${id}`, enabled: true, sourceChatId: '1@g.us', targetChatId: `${id}@g.us`, matchers: [{ messageTypes: ['chat'] }] });
      vi.spyOn(ApiProxyService.getInstance() as ApiProxyService, 'sendToIframe').mockResolvedValue({ payload: { rules: [rule('7'), rule('8')] } } as any);
      const error = vi.spyOn(toast, 'error').mockImplementation(() => {});
      const service = MessageForwardingService.getInstance() as MessageForwardingService;
      const forwardMessages = vi.fn(async (target: string) => { if (target === '7@g.us') throw new Error('not a member'); return []; });
      service.initialize({ forwardMessages });
      const receive = (id: string) => service.handleNewMessage({ id, serialized: id, chatId: '1@g.us', type: 'chat', body: 'x', fromMe: false });

      await receive('m1');
      await receive('m2');
      expect(forwardMessages).toHaveBeenCalledTimes(4);
      expect(error).toHaveBeenCalledOnce();
      expect(error.mock.calls[0][0]).toContain('Rule 7');
      vi.advanceTimersByTime(10 * 60_000);
      await receive('m3');
      expect(error).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
