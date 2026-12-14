import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageForwardingService } from '../../content/services/messageForwarding/MessageForwardingService';
import { ApiProxyService } from '../../content/services/ApiProxyService';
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
});
