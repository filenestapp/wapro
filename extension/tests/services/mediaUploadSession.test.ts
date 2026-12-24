import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { mediaService, mediaSession } from '../../src/services/mediaService';
import { whatsappService } from '../../src/services/whatsapp';

const state = vi.hoisted(() => ({ generation: 1 }));
vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: () => true,
    getSessionGeneration: () => state.generation,
    getState: () => ({ userAuth: { tenant: { id: 3 } }, userId: 7 }),
  },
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
});
