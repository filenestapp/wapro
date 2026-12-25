import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { mediaService, mediaSession } from '../../src/services/mediaService';
import { whatsappService } from '../../src/services/whatsapp';

const state = vi.hoisted(() => ({ generation: 1, syncOn: true }));
vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: () => true,
    isNumberConfirmed: () => true,
    generateUniqueId: () => 'media-1',
    getSessionGeneration: () => state.generation,
    getState: () => ({ userAuth: { tenant: { id: 3 } }, userId: 7 }),
  },
}));
vi.mock('../../src/services/syncTimeManager', async importOriginal => ({
  ...await importOriginal<object>(),
  isCloudSyncTurnedOn: async () => state.syncOn,
}));
// jsdom cannot read the content of a File.
vi.mock('../../src/utils/common', async importOriginal => ({
  ...await importOriginal<object>(),
  calculateFileChecksum: async () => 'checksum',
}));

describe('a file that WhatsApp Web uploads for the background media sync', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['is uploaded in the session that asked for it', false],
    ['is not uploaded after the account changed, also while the file is checked', true],
  ])('%s', async (_name, changes) => {
    const session = mediaSession();
    vi.spyOn(mediaService, 'findByChecksum').mockImplementation(async () => {
      if (changes) state.generation++;
      return null;
    });
    // The answer after the upload does not matter here.
    const request = vi.spyOn(apiClient, 'request').mockRejectedValue(new Error('offline'));
    const send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    const body = new FormData();
    body.append('file', new File(['photo'], 'photo.jpg', { type: 'image/jpeg' }));
    body.append('metadata', JSON.stringify({ messageId: '1', session }));
    await (whatsappService as any).handleApiRequest({ requestId: 'r', payload: { endpoint: '/upload', method: 'POST', body } });
    expect(mediaService.findByChecksum).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(changes ? 0 : 1);
    expect(send).toHaveBeenCalledWith('API_RESPONSE',
      expect.objectContaining({ code: -1, message: changes ? 'Media session changed' : 'offline' }), 'r');
  });

  it('is listed in the media library, without a download of what was just uploaded', async () => {
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValue(null);
    vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: { fileUrl: 'https://files/1', fileName: 'note.pdf', fileSize: 4 } } as any);
    const create = vi.spyOn(mediaService, 'create').mockImplementation(async file => file);
    vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    const download = vi.fn();
    vi.stubGlobal('fetch', download);
    const body = new FormData();
    body.append('file', new File(['note'], 'note.pdf', { type: 'application/pdf' }));
    body.append('metadata', JSON.stringify({ messageId: '1', chatId: 'a@c.us' }));
    await (whatsappService as any).handleApiRequest({ requestId: 'r', payload: { endpoint: '/upload', method: 'POST', body } });
    vi.unstubAllGlobals();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://files/1', type: 'document', size: 4, checksum: 'checksum', messageId: '1', chatId: 'a@c.us',
    }));
    expect(download).not.toHaveBeenCalled();
  });

  it('is uploaded although the library has it, because the server may have deleted it', async () => {
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValue({ id: 'known', url: 'https://files/old', checksum: 'checksum' } as any);
    vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: { fileUrl: 'https://files/new' } } as any);
    const update = vi.spyOn(mediaService, 'update').mockImplementation(async (id, changes) => ({ id, ...changes }) as any);
    const create = vi.spyOn(mediaService, 'create');
    const send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    const body = new FormData();
    body.append('file', new File(['note'], 'note.pdf', { type: 'application/pdf' }));
    await (whatsappService as any).handleApiRequest({ requestId: 'r', payload: { endpoint: '/upload', method: 'POST', body } });
    expect(send).toHaveBeenCalledWith('API_RESPONSE', { code: 0, data: { fileUrl: 'https://files/new' } }, 'r');
    expect(update).toHaveBeenCalledWith('known', expect.objectContaining({ url: 'https://files/new' }));
    expect(create).not.toHaveBeenCalled();
  });

  it('is not uploaded while Cloud Sync is turned off', async () => {
    state.syncOn = false;
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValue(null);
    const request = vi.spyOn(apiClient, 'request');
    const send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    const body = new FormData();
    body.append('file', new File(['note'], 'note.pdf', { type: 'application/pdf' }));
    await (whatsappService as any).handleApiRequest({ requestId: 'r', payload: { endpoint: '/upload', method: 'POST', body } });
    state.syncOn = true;
    expect(request).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('API_RESPONSE', expect.objectContaining({ code: 403, message: 'Cloud Sync is turned off' }), 'r');
  });
});
