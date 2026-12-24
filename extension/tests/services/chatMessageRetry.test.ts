import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), waRequest: vi.fn() }));

vi.mock('../../src/services/apiClient', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/services/apiClient')>();
  actual.apiClient.request = mocks.apiRequest;
  return actual;
});
vi.mock('../../src/services/whatsapp', () => ({ default: {}, whatsappService: { request: mocks.waRequest } }));
vi.mock('../../src/services/syncTimeManager', async importOriginal => ({
  ...await importOriginal<object>(),
  isCloudSyncEnabled: async () => true,
  isCloudSyncTurnedOn: async () => true,
}));
vi.mock('../../src/services/appStartupManager', () => ({ appStartupManager: { triggerSync: vi.fn() } }));

import { APIError } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { closeAllDatabases, db, switchUserDatabase } from '../../src/utils/database';

const chatId = 'a@c.us';
const message = (n: number) => ({ id: `m${n}`, chatId, timestamp: n });
let newest = 0;
let unreadable = 0; // WhatsApp cannot read what comes before this message
let stored: string[] = [];

/** The contact sync brings the new preview. */
const receive = async (n: number) => {
  newest = n;
  await db.contacts.update(chatId, { contactInfo: { id: chatId, hasChat: true, preview: { t: n } } } as any);
};

beforeEach(async () => {
  switchUserDatabase('chat-message-retry');
  await db.contacts.clear();
  await db.chatUploads.clear();
  await syncQueue.clearQueue();
  stored = [];
  unreadable = 0;
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  mocks.apiRequest.mockReset().mockImplementation(async (path: string, { body }: any = {}) => {
    if (!path.includes('chat-messages')) return { code: 0, data: {} };
    const ids = body.messages.map((item: any) => item.id);
    stored.push(...ids);
    return { code: 0, data: Object.fromEntries(ids.map((id: string) => [id, 'ok'])) };
  });
  mocks.waRequest.mockImplementation(async (_type: string, { options }: any) => {
    const n = Number(options.id?.slice(1));
    if (options.direction === 'before' && n === unreadable) throw new Error('not found');
    const from = options.direction === 'after' ? n + 1 : Math.max(1, (options.direction ? n : newest + 1) - options.count);
    const to = options.direction === 'before' ? n - 1 : Math.min(newest, from + options.count - 1);
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => message(from + i));
  });
  await db.contacts.add({ id: chatId, contactInfo: { id: chatId, hasChat: true, preview: { t: 0 } }, customData: {} } as any);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await closeAllDatabases();
});

describe('a live chat message that could not be uploaded', () => {
  it.each([
    ['', 0, 'succeeded'],
    [', also while the older history of the chat cannot be read', 801, 'failed'],
  ])('is left to the next chat sync%s', async (_name, gap, status) => {
    unreadable = gap;
    await receive(1000);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status });
    stored = [];

    mocks.apiRequest.mockRejectedValueOnce(new APIError('down', 503, 503, undefined, false));
    await receive(1001);
    await chatListSyncManager.noteMessage(chatId, 1001);
    await hybridDataProvider.chatMessages.syncToCloud(message(1001) as any);
    expect(mocks.apiRequest.mock.lastCall?.[1].body.messages).toEqual([message(1001)]);
    expect(stored).toEqual([]);
    await new Promise(resolve => setTimeout(resolve, 20)); // the queue is filled in the background
    // Settings may be queued, chat messages may not.
    expect((await db.syncQueue.toArray()).filter(item => item.entityType === 'chatMessages')).toEqual([]);

    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status });
    expect(stored).toEqual(['m1001']);
  });
});
