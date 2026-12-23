import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  waRequest: vi.fn(),
  cloudSyncOn: true,
  signedIn: true,
  session: 1,
  rereadPlan: vi.fn(),
  contacts: [] as any[],
  setSetting: vi.fn(),
}));

vi.mock('../../src/services/apiClient', async importOriginal => ({
  ...await importOriginal<object>(),
  apiClient: { request: mocks.apiRequest },
}));
vi.mock('../../src/services/billingService', () => ({
  isCloudSyncRefusal: async (error: any) => error.code === 'UPGRADE_REQUIRED',
  rereadPlan: mocks.rereadPlan,
}));
vi.mock('../../src/services/authService', () => ({ authService: { isAuthenticated: () => mocks.signedIn, getSessionGeneration: () => mocks.session } }));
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
  return { code: 0, data: Object.fromEntries(ids.map((id: string) => [id, 'ok'])) };
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contacts.length = 0;
  mocks.cloudSyncOn = true;
  mocks.signedIn = true;
  mocks.session = 1;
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
    mocks.apiRequest.mockResolvedValueOnce({ code: 0, data: { 'a@c.us#6': 'ok', 'a@c.us#7': 'upsert failed: x' } });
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

describe('answers that do not confirm a message', () => {
  // Over WebSocket, request() returns an error answer instead of throwing.
  it.each([
    ['an error answer', { code: 400, data: null }],
    ['no results', { code: 0, data: null }],
    ['a missing result', { code: 0, data: { 'a@c.us#1': 'ok' } }],
  ])('keeps the cursor after %s', async (_name, answer) => {
    addChat('a@c.us', 2);
    mocks.apiRequest.mockResolvedValueOnce(answer);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toHaveLength(2);
  });

  it.each([
    ['an error', () => Promise.reject(Object.assign(new Error('x'), { code: 'UPGRADE_REQUIRED' }))],
    ['an answer', () => Promise.resolve({ code: 402, data: null })],
  ])('stops the run quietly when the plan refuses with %s', async (_name, refuse) => {
    addChat('a@c.us', 1);
    addChat('b@c.us', 1);
    mocks.apiRequest.mockImplementation(refuse);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest.mock.calls[0][1]).toMatchObject({ suppressErrorToast: true, timeout: 120_000 });
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });
});

describe('unfinished uploads', () => {
  it('goes on with older messages after a failed page, then with new ones', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(takeUploaded()).toHaveLength(400);
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();

    receive('a@c.us', 3);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    const rest = takeUploaded();
    expect(rest).toHaveLength(603);
    expect(new Set(rest)).toContain('a@c.us#1');
    expect(customData('a@c.us')).toMatchObject({
      lastSyncedCloudMessageId: 'a@c.us#1003', lastSyncedCloudMessageTimestamp: 1003, cloudHistoryComplete: true, cloudBackfill: null,
    });
  });

  it('does not count a cancelled full sync as complete', async () => {
    addChat('a@c.us', 1000);
    const cancel = new AbortController();
    const result = await chatListSyncManager.syncContactMessagesPaginated(structuredClone(mocks.contacts[0]), {
      mode: 'full',
      signal: cancel.signal,
      onProgress: ({ batchCount }) => { if (batchCount === 2) cancel.abort(); },
    });
    expect(result).toMatchObject({ success: false, messageCount: 400 });
    expect(customData('a@c.us').cloudHistoryComplete).toBeUndefined();
    await chatListSyncManager.syncAll();
    expect(new Set(uploaded).size).toBe(1000);
  });

  it('uploads the history once more when the cursor comes from an older version', async () => {
    addChat('a@c.us', 5);
    Object.assign(customData('a@c.us'), { lastSyncedCloudMessageId: 'a@c.us#5', lastSyncedCloudMessageTimestamp: 5 });
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(5);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(0);
  });

  it('comes back for the second half of a second that a page border cut in two', async () => {
    addChat('a@c.us', 1);
    await chatListSyncManager.syncAll();
    receive('a@c.us', 201);
    // The last two messages arrived within one second.
    mocks.contacts[0].contactInfo.preview.t = 201;
    takeUploaded();
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(200);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#202']);
  });

  it('runs one upload per chat at a time', async () => {
    addChat('a@c.us', 3);
    const contact = structuredClone(mocks.contacts[0]);
    const runs = ['incremental', 'incremental', 'full'].map(mode =>
      chatListSyncManager.syncContactMessagesPaginated(contact, { mode: mode as 'full' | 'incremental' }));
    expect((await Promise.all(runs)).every(result => result.success)).toBe(true);
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
  });
});

describe('another account during a run', () => {
  it('uploads nothing more and saves nothing', async () => {
    addChat('a@c.us', 1000);
    addChat('b@c.us', 1);
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      mocks.session++;
      return storeAll(path, options);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(customData('a@c.us').cloudBackfill).toBeUndefined();
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it('aborts a batch on its way, so that it is not sent again for the next account', async () => {
    addChat('a@c.us', 1);
    mocks.apiRequest.mockImplementation((_path: string, { signal }: any) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      window.dispatchEvent(new Event('auth:session-changed')); // the same session: not aborted
      expect(signal.aborted).toBe(false);
      mocks.session++;
      window.dispatchEvent(new Event('auth:session-changed'));
    }));
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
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
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(customData('a@c.us').lastSyncedCloudMessageId).toBeUndefined();
  });

  it('stops an incremental run in the middle, and completes it once it is on again', async () => {
    addChat('a@c.us', 1);
    await chatListSyncManager.syncAll();
    receive('a@c.us', 250);
    takeUploaded();
    mocks.apiRequest.mockImplementationOnce(async (path: string, options: any) => {
      mocks.cloudSyncOn = false;
      return storeAll(path, options);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(takeUploaded()).toHaveLength(200);
    mocks.cloudSyncOn = true;
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toHaveLength(50);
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
