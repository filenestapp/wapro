import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  waRequest: vi.fn(),
  cloudSyncOn: true,
  signedIn: true,
  contacts: [] as any[],
  setSetting: vi.fn(),
}));

vi.mock('../../src/services/apiClient', () => ({ apiClient: { request: mocks.apiRequest } }));
vi.mock('../../src/services/authService', () => ({ authService: { isAuthenticated: () => mocks.signedIn } }));
vi.mock('../../src/services/syncTimeManager', () => ({
  getModuleByKey: () => undefined,
  isCloudSyncEnabled: async () => mocks.cloudSyncOn,
}));
vi.mock('../../src/services/settingService', () => ({ settingService: { setSetting: mocks.setSetting } }));
vi.mock('../../src/services/whatsapp', () => ({ default: {}, whatsappService: { request: mocks.waRequest } }));
vi.mock('../../src/services/dataProvider', () => {
  const contacts = {
    get: async (id: string) => structuredClone(mocks.contacts.find(contact => contact.id === id) ?? null),
    list: async () => structuredClone(mocks.contacts),
    update: async (id: string, patch: object) => {
      Object.assign(mocks.contacts.find(contact => contact.id === id).customData, patch);
    },
    syncWhatsAppContacts: async () => ({ syncedCount: 0, addedCount: 0, updatedCount: 0 }),
  };
  return { hybridDataProvider: { contacts }, getDataProvider: () => ({ contacts }) };
});
vi.mock('../../src/services/messageStatsService', () => ({ default: { processContactMessages: vi.fn() } }));
vi.mock('../../src/utils/database', () => ({
  db: { contacts: { toArray: async () => structuredClone(mocks.contacts) }, settings: { delete: vi.fn() } },
  dbUtils: {},
}));

import { contactService } from '../../src/services/contactService';
import messageStatsService from '../../src/services/messageStatsService';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';

// A WhatsApp with numbered messages 1..n per chat, and a server that records what it gets.
const newest: Record<string, number> = {};
let uploaded: string[] = [];

const message = (chatId: string, n: number) => ({ id: `${chatId}#${n}`, chatId, timestamp: n });

const addChat = (id: string, count: number) => {
  newest[id] = count;
  mocks.contacts.push({
    id,
    contactInfo: { id, hasChat: true, preview: { t: count } },
    customData: { lastProfilePictureUpdate: Date.now() },
  });
};

const receive = (id: string, count = 1) => {
  newest[id] += count;
  mocks.contacts.find(contact => contact.id === id).contactInfo.preview.t = newest[id];
};

const takeUploaded = () => {
  const ids = uploaded;
  uploaded = [];
  return ids;
};

const customData = (id: string) => mocks.contacts.find(contact => contact.id === id).customData;

const storeAll = async (_path: string, options: any) => {
  const ids = options.body.messages.map((item: any) => item.id);
  uploaded.push(...ids);
  return { data: Object.fromEntries(ids.map((id: string) => [id, 'ok'])) };
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contacts.length = 0;
  mocks.cloudSyncOn = true;
  mocks.signedIn = true;
  uploaded = [];
  mocks.apiRequest.mockImplementation(storeAll);
  mocks.waRequest.mockImplementation(async (_type: string, { chatId, options }: any) => {
    const n = Number(options.id?.split('#')[1]);
    let to = newest[chatId];
    let from = to - options.count + 1;
    if (options.direction === 'after') [from, to] = [n + 1, Math.min(to, n + options.count)];
    if (options.direction === 'before') [from, to] = [n - options.count, n - 1];
    const page = [];
    for (let i = Math.max(1, from); i <= to; i++) page.push(message(chatId, i));
    return page;
  });
});

describe('incremental chat message sync', () => {
  it('uploads only new messages after the first run and leaves unchanged chats alone', async () => {
    addChat('a@c.us', 1000);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(1000);

    receive('a@c.us');
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#1001']);
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBe('a@c.us#1001');

    mocks.waRequest.mockClear();
    await chatListSyncManager.syncAll();
    expect(mocks.waRequest).not.toHaveBeenCalled();
  });

  it('pages through a long gap', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    takeUploaded();
    receive('a@c.us', 450);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(450);
  });

  it('keeps the cursor and tries again when the server did not store a message', async () => {
    addChat('a@c.us', 5);
    await chatListSyncManager.syncAll();
    takeUploaded();
    receive('a@c.us', 2);
    mocks.apiRequest.mockResolvedValueOnce({ data: { 'a@c.us#6': 'ok', 'a@c.us#7': 'upsert failed: x' } });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBe('a@c.us#5');

    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toEqual(['a@c.us#6', 'a@c.us#7']);
  });

  it('does not let one message without an ID block its batch', async () => {
    addChat('a@c.us', 1);
    mocks.waRequest.mockResolvedValueOnce([{ id: '', timestamp: 1 }, message('a@c.us', 1)]);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toEqual(['a@c.us#1']);
  });
});

describe('full chat message sync', () => {
  it('uploads the whole history again, whatever the cursors say', async () => {
    addChat('a@c.us', 450);
    addChat('empty@c.us', 0);
    addChat('b@c.us', 3);
    await chatListSyncManager.syncAll();
    takeUploaded();
    await expect(chatListSyncManager.performSync()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(453);
  });

  it('goes on after a failed chat and reports the failure', async () => {
    addChat('a@c.us', 1);
    addChat('b@c.us', 1);
    mocks.apiRequest.mockRejectedValueOnce(new Error('503'));
    await expect(chatListSyncManager.performSync()).resolves.toEqual({ status: 'failed' });
    expect(takeUploaded()).toEqual(['b@c.us#1']);
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });
});

describe('Cloud Sync setting', () => {
  const runEverything = async () => {
    const [contact] = mocks.contacts;
    await chatListSyncManager.syncAll();
    await chatListSyncManager.performSync();
    await chatListSyncManager.syncContactMessages(contact, 200, false, false);
    await chatListSyncManager.syncContactMessages(contact, 200, false, false, true);
    await chatListSyncManager.syncContactMessagesPaginated(contact, { mode: 'full' });
    await contactService.syncWhatsAppContacts([contact.contactInfo]);
    await new Promise(resolve => setTimeout(resolve, 20));
  };

  it.each([['cloud sync is off', 'cloudSyncOn'], ['nobody is signed in', 'signedIn']] as const)(
    'uploads nothing on any path while %s',
    async (_name, flag) => {
      addChat('a@c.us', 5);
      mocks.contacts[0].contactInfo.preview.id = 'x';
      mocks[flag] = false;
      await runEverything();
      receive('a@c.us');
      await runEverything();
      expect(mocks.apiRequest).not.toHaveBeenCalled();
      expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();
    },
  );

  it('stops in the middle of a chat when it is switched off, without moving the cursor', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      mocks.cloudSyncOn = false;
      return storeAll(path, options);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();
  });

  it('keeps local statistics working while it is off, and uploads everything once it is on', async () => {
    addChat('a@c.us', 5);
    mocks.contacts[0].contactInfo.preview.id = 'x';
    mocks.cloudSyncOn = false;
    const syncContacts = async () => {
      await contactService.syncWhatsAppContacts([mocks.contacts[0].contactInfo]);
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    await syncContacts();
    receive('a@c.us', 2);
    await syncContacts();
    expect(messageStatsService.processContactMessages).toHaveBeenCalledTimes(1);
    expect(vi.mocked(messageStatsService.processContactMessages).mock.calls[0][1]).toHaveLength(2);

    mocks.cloudSyncOn = true;
    await syncContacts();
    expect(new Set(takeUploaded()).size).toBe(7);
  });
});
