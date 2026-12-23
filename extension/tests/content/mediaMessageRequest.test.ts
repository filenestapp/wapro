import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventListener } from '../../content/listener/EventListener';
import { MessageService } from '../../content/services/message/MessageService';

describe('GET_MESSAGE_WITH_MEDIA', () => {
  afterEach(() => {
    delete (window as any).__waPlusEventListenerInitialized;
    vi.restoreAllMocks();
  });

  it('returns the message with its uploaded file, or null for an unknown message', async () => {
    const host = { sendToIframe: vi.fn() };
    const getMessageById = vi.fn(async (id: string) => (id === 'known' ? { id, isMedia: true, body: '' } : null));
    const parse = vi.spyOn(MessageService.getInstance(), 'parseMessage')
      .mockImplementation(async message => ({ ...message, body: 'https://files/1' }));
    const spy = vi.spyOn(window, 'addEventListener');
    new EventListener(host as any, { getMessageById } as any, {}).init();
    const handler = spy.mock.calls.find(row => row[0] === 'message')![1] as any;

    for (const messageId of ['known', 'unknown']) {
      const payload = { apiType: 'GET_MESSAGE_WITH_MEDIA', messageId };
      await handler(new MessageEvent('message', { data: { type: 'WA_REQUEST', requestId: messageId, payload } }));
    }
    await vi.waitFor(() => expect(host.sendToIframe).toHaveBeenCalledTimes(2));
    window.removeEventListener('message', handler);

    expect(parse).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'known' }), false, true);
    expect(host.sendToIframe.mock.calls.map(([reply]) => reply.payload)).toEqual([
      { id: 'known', isMedia: true, body: 'https://files/1' }, null,
    ]);
  });
});
