import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), waRequest: vi.fn() }));

vi.mock('../../src/services/apiClient', async importOriginal => ({
  ...await importOriginal<object>(),
  apiClient: { request: mocks.apiRequest },
}));
vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: () => true,
    getSessionGeneration: () => 1,
    getUserId: () => 7,
    getState: () => ({ userId: 7, userAuth: { tenant: { id: 1 } } }),
  },
}));
vi.mock('../../src/services/syncTimeManager', () => ({ getModuleByKey: () => undefined, isCloudSyncEnabled: async () => true }));
vi.mock('../../src/services/settingService', () => ({ settingService: { setSetting: vi.fn() } }));
vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }));
vi.mock('../../src/services/whatsapp', () => ({ default: {}, whatsappService: { request: mocks.waRequest } }));
vi.mock('../../src/services/dataProvider', () => ({ hybridDataProvider: {}, getDataProvider: () => ({}) }));

import { closeAllDatabases, db, dbUtils, switchUserDatabase } from '../../src/utils/database';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';

// The real database with its hooks, next to the contact sync, which sends and overwrites customData.
const chatId = 'a@c.us';
let cloudContacts: any[] = [];
let pushed: any[] = [];

const addContact = () => db.contacts.add({
  id: chatId,
  contactInfo: { id: chatId, hasChat: true, preview: { t: 2 } },
  customData: {},
} as any);

beforeEach(async () => {
  switchUserDatabase('first');
  await db.contacts.clear();
  await db.chatUploads.clear();
  await db.chatMedia.clear();
  cloudContacts = [];
  pushed = [];
  mocks.waRequest.mockImplementation(async (_type: string, { options }: any) =>
    (options.direction ? [] : [{ id: 'm1', chatId, timestamp: 1 }, { id: 'm2', chatId, timestamp: 2 }]));
  mocks.apiRequest.mockImplementation(async (path: string, { body }: any = {}) => {
    if (path.includes('chat-messages')) return { code: 0, data: Object.fromEntries(body.messages.map((item: any) => [item.id, 'ok'])) };
    if (body) {
      pushed.push(...body.contacts);
      return { code: 0, data: { synced: [], conflicts: [] } };
    }
    return { code: 0, data: { contacts: cloudContacts } };
  });
});

afterEach(closeAllDatabases);

describe('the upload state of a chat', () => {
  it('leaves the contact unchanged, so that the contact sync has nothing to send', async () => {
    await addContact();
    const before = await db.contacts.get(chatId);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    await expect(chatListSyncManager.getUploadInfo(chatId)).resolves.toEqual({ hasUploads: true, refusedCount: 0 });
    expect(await db.contacts.get(chatId)).toEqual(before);
    await contactSyncManager.performSync();
    expect(pushed).toHaveLength(1);
    expect(JSON.stringify(pushed)).not.toContain('m2');
  });

  it('survives a contact from another device and changes of the contact during an upload', async () => {
    await addContact();
    const edits: Array<Promise<unknown>> = [];
    const answer = mocks.apiRequest.getMockImplementation()!;
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      edits.push(dbUtils.updateContactCustomData(chatId, { notes: `edit ${edits.length}` }));
      return answer(path, options);
    });
    await chatListSyncManager.syncAll();
    await Promise.all(edits);
    mocks.apiRequest.mockImplementation(answer);
    cloudContacts = [{
      id: chatId,
      version: 99,
      payload: { contactInfo: { id: chatId, hasChat: true, preview: { t: 2 } }, customData: { notes: 'from another device' } },
    }];
    await contactSyncManager.performSync();
    expect((await db.contacts.get(chatId))?.customData.notes).toBe('from another device');
    expect(await db.chatUploads.get(['1:7', chatId])).toMatchObject({ cursorId: 'm2', cursorTime: 2 });

    mocks.waRequest.mockClear();
    await chatListSyncManager.syncAll();
    expect(mocks.waRequest).not.toHaveBeenCalled();
  });

  it('is separate for each WhatsApp number', async () => {
    await addContact();
    await chatListSyncManager.syncAll();
    switchUserDatabase('second');
    await expect(chatListSyncManager.getUploadInfo(chatId)).resolves.toEqual({ hasUploads: false, refusedCount: 0 });
  });
});
