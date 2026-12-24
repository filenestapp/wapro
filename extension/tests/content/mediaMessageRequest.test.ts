import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventListener } from '../../content/listener/EventListener';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { MediaCacheService } from '../../content/services/mediaCacheService';
import { MessageService } from '../../content/services/message/MessageService';

describe('a new message', () => {
  afterEach(() => vi.restoreAllMocks());

  const handle = async (blocked?: boolean, saved?: boolean | Error) => {
    const download = vi.spyOn(MediaCacheService.getInstance(), 'downloadMedia').mockResolvedValue({ url: 'https://files/1' } as any);
    const askPanel = vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockImplementation(async () => {
      if (saved instanceof Error) throw saved;
      return { payload: { contactInfo: { isContactBlocked: saved } } } as any;
    });
    const service = MessageService.getInstance();
    const sendToIframe = vi.fn();
    const mainUI = (service as any).mainUI;
    (service as any).mainUI = { sendToIframe, currentUser: { id: 'me@c.us' }, getAutoReplyEnabled: () => false };
    const message = { id: '1', type: 'image', isMedia: true, body: 'thumbnail', caption: 'hi', from: 'a@c.us', chatId: 'a@c.us' };
    await service.handleNewMessage({ type: 'NEW_MESSAGE_EVENT', payload: { message, blocked } } as any);
    (service as any).mainUI = mainUI;
    const { payload } = sendToIframe.mock.calls[0][0];
    return { blocked: payload.blocked, body: payload.message.body, uploads: download.mock.calls.length, panelRequests: askPanel.mock.calls.length };
  };

  it('goes to the panel with its uploaded file, then to the flows and replies', async () => {
    expect(await handle(false)).toEqual({ blocked: false, body: 'https://files/1', uploads: 1, panelRequests: 1 });
  });

  it('of a blocked contact goes to the panel only, without an upload of its file', async () => {
    expect(await handle(true)).toEqual({ blocked: true, body: 'hi', uploads: 0, panelRequests: 0 });
  });

  it('is treated as the panel has saved while WhatsApp does not say whether the contact is blocked', async () => {
    expect(await handle(undefined, true)).toEqual({ blocked: true, body: 'hi', uploads: 0, panelRequests: 1 });
    vi.restoreAllMocks();
    expect(await handle(undefined, false)).toEqual({ blocked: false, body: 'https://files/1', uploads: 1, panelRequests: 2 });
  });

  it('has no upload of its file while nobody knows whether the contact is blocked', async () => {
    expect(await handle()).toMatchObject({ blocked: undefined, body: 'hi', uploads: 0 });
    vi.restoreAllMocks();
    expect(await handle(undefined, new Error('Iframe not available'))).toMatchObject({ blocked: undefined, body: 'hi', uploads: 0 });
  });
});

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
      const payload = { apiType: 'GET_MESSAGE_WITH_MEDIA', messageId, session: 'first' };
      await handler(new MessageEvent('message', { data: { type: 'WA_REQUEST', requestId: messageId, payload } }));
    }
    await vi.waitFor(() => expect(host.sendToIframe).toHaveBeenCalledTimes(2));
    window.removeEventListener('message', handler);

    expect(parse).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'known' }), false, true, 'first');
    expect(host.sendToIframe.mock.calls.map(([reply]) => reply.payload)).toEqual([
      { id: 'known', isMedia: true, body: 'https://files/1' }, null,
    ]);
  });

  it('does not fetch a file over the limit, and returns its size', async () => {
    const host = { sendToIframe: vi.fn() };
    const parse = vi.spyOn(MessageService.getInstance(), 'parseMessage').mockImplementation(async message => message);
    const spy = vi.spyOn(window, 'addEventListener');
    new EventListener(host as any, { getMessageById: async (id: string) => ({ id, isMedia: true, body: '', filesize: 11 }) } as any, {}).init();
    const handler = spy.mock.calls.find(row => row[0] === 'message')![1] as any;
    for (const maxBytes of [10, 11]) {
      await handler(new MessageEvent('message', { data: { type: 'WA_REQUEST', requestId: `${maxBytes}`, payload: { apiType: 'GET_MESSAGE_WITH_MEDIA', messageId: 'a', maxBytes } } }));
    }
    await vi.waitFor(() => expect(host.sendToIframe).toHaveBeenCalledTimes(2));
    window.removeEventListener('message', handler);
    expect(parse).toHaveBeenCalledOnce();
    expect(host.sendToIframe.mock.calls[0][0].payload).toEqual({ id: 'a', filesize: 11 });
  });

  it('sends the session that asked for the file along with the upload', async () => {
    const media = MediaCacheService.getInstance() as any;
    const updateToR2 = vi.fn(async (_metadata: any, _file: any) => 'https://files/1');
    vi.spyOn(media, 'ensureServices').mockResolvedValue(undefined);
    vi.spyOn(media, 'setWAProService').mockReturnValue(media);
    media.waProService = { downloadMedia: async () => 'data' };
    media.translationCacheService = { getCachedMediaUrl: async () => null, cacheMediaUrl: async () => {} };
    media.apiProxyService = { updateToR2 };
    const message = { id: '1', serialized: '1', type: 'image', isMedia: true } as any;
    await expect(MessageService.getInstance().parseMessage(message, false, true, 'first')).resolves.toMatchObject({ body: 'https://files/1' });
    expect(updateToR2.mock.calls[0][0]).toMatchObject({ messageId: '1', session: 'first' });

    // A new message with a file that the server does not take.
    await expect(MessageService.getInstance().parseMessage({ ...message, filesize: 20 * 1024 * 1024 + 1 })).resolves.toMatchObject({ body: '' });
    expect(updateToR2).toHaveBeenCalledOnce();
  });
});
