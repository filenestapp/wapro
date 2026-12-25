import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_CHANGED_EVENT } from '../../src/config/uploadLimits';
import { apiClient } from '../../src/services/apiClient';
import { billingService, cacheSubscriptionSnapshot, getCachedSubscriptionSnapshot } from '../../src/services/billingService';
import { mediaService } from '../../src/services/mediaService';
import { takeRefusedSize } from '../../src/services/storageQuota';
import { whatsappService } from '../../src/services/whatsapp';

const MB = 1024 * 1024;
const state = vi.hoisted(() => ({ tenant: 3 }));
vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: () => true,
    isNumberConfirmed: () => true,
    getSessionGeneration: () => 1,
    getState: () => ({ userAuth: { tenant: { id: state.tenant } }, userId: 7 }),
  },
}));
vi.mock('../../src/services/syncTimeManager', async importOriginal => ({
  ...await importOriginal<object>(),
  isCloudSyncTurnedOn: async () => true,
}));
vi.mock('../../src/utils/common', async importOriginal => ({
  ...await importOriginal<object>(),
  calculateFileChecksum: async () => 'checksum',
}));

const store = (usedMb: number, limitMb = 100, tenantId = 3) =>
  cacheSubscriptionSnapshot({ tenantId, storageUsedBytes: usedMb * MB, storageLimitMb: limitMb } as any);
const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const full = (usedMb: number) => answer(402, {
  code: 'STORAGE_LIMIT_REACHED', usedBytes: usedMb * MB, limitBytes: 100 * MB, message: 'full',
});

describe('the upload of a file of a chat', () => {
  const reminders: any[] = [];
  const toasts = vi.fn();
  const onReminder = (event: Event) => reminders.push((event as CustomEvent).detail);
  let server: ReturnType<typeof vi.fn<(...args: any[]) => Promise<Response>>>;
  let send: any;

  beforeEach(() => {
    localStorage.clear();
    state.tenant = 3;
    reminders.length = 0;
    window.addEventListener('billing:paywall-required', onReminder);
    window.addEventListener('api:error', toasts);
    server = vi.fn();
    vi.stubGlobal('fetch', server);
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValue(null);
    send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
    apiClient.setAuthToken('token');
  });
  afterEach(() => {
    window.removeEventListener('billing:paywall-required', onReminder);
    window.removeEventListener('api:error', toasts);
    expect(toasts).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const upload = async (mb = 1, messageId?: string) => {
    const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    Object.defineProperty(file, 'size', { value: mb * MB });
    const body = new FormData();
    body.append('file', file);
    vi.spyOn(body, 'get').mockImplementation(key => (key === 'file' ? file : messageId ? JSON.stringify({ messageId }) : null));
    await (whatsappService as any).handleApiRequest({ requestId: 'r', payload: { endpoint: '/upload', method: 'POST', body } });
    return send.mock.lastCall[1].code;
  };

  it('is refused without a request when it is over 20 MB, without a message to the user', async () => {
    expect(await upload(20.1)).toBe(413);
    expect(server).not.toHaveBeenCalled();
    expect(reminders).toEqual([]);
  });

  it('is refused without a request when the storage has no room, and the user is told once', async () => {
    store(95);
    expect(await upload(6)).toBe(402);
    expect(await upload(7)).toBe(402);
    expect(server).not.toHaveBeenCalled();
    expect(reminders).toEqual([expect.objectContaining({
      code: 'STORAGE_LIMIT_REACHED', data: { usedBytes: 95 * MB, limitBytes: 100 * MB },
    })]);
  });

  it('tells the size of the refused file once, because WhatsApp may not know it', async () => {
    store(95);
    await upload(21, 'large');
    await upload(6, 'waits');
    server.mockImplementation(async () => full(99));
    await upload(2, 'refused');
    server.mockImplementation(async () => answer(500, {}));
    store(10);
    await upload(3, 'failed');
    expect(['large', 'waits', 'refused', 'failed', 'large'].map(takeRefusedSize))
      .toEqual([21 * MB, 6 * MB, 2 * MB, undefined, undefined]);
  });

  it('is left to the server when the library has it, because the same content takes no more room', async () => {
    store(100);
    vi.mocked(mediaService.findByChecksum).mockResolvedValue({ id: 'known' } as any);
    server.mockImplementation(async () => full(100));
    expect(await upload()).toBe(402);
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('takes the storage use from the refusal of the server', async () => {
    store(10);
    server.mockImplementation(async () => full(99.5));
    expect(await upload()).toBe(402);
    expect(await upload()).toBe(402);
    expect(server).toHaveBeenCalledTimes(1);
    expect(getCachedSubscriptionSnapshot()).toMatchObject({ storageUsedBytes: 99.5 * MB, storageLimitMb: 100 });
    expect(reminders).toHaveLength(1);
  });

  it('is announced as full again after there was room, or with another plan', async () => {
    store(100);
    await upload();
    store(99); // hardly any room: no news
    store(100);
    await upload();
    expect(reminders).toHaveLength(1);
    store(50);
    store(100);
    await upload();
    expect(reminders).toHaveLength(2);
    store(200, 200);
    await upload();
    expect(reminders).toHaveLength(3);
  });

  it('is left to the server when the use of this workspace is not known', async () => {
    server.mockImplementation(async () => full(100));
    store(100, 100, 4);
    await upload();
    expect(server).toHaveBeenCalledTimes(1);
    expect(getCachedSubscriptionSnapshot()).toMatchObject({ tenantId: 4 });
    expect(reminders).toEqual([]);
  });

  it('is no reason to speak of storage when the plan has none', async () => {
    server.mockImplementation(async () => answer(402, { code: 'UPGRADE_REQUIRED', feature: 'cloud_media', message: 'upgrade' }));
    cacheSubscriptionSnapshot({ tenantId: 3, storageUsedBytes: 500 * MB, storageLimitMb: 100, features: { cloud_media: false } } as any);
    expect(await upload()).toBe(402);
    expect(reminders).toEqual([]);
  });

  it('is followed by one reading of the storage use for several changes', async () => {
    vi.useFakeTimers();
    const read = vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event(STORAGE_CHANGED_EVENT));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event(STORAGE_CHANGED_EVENT));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
