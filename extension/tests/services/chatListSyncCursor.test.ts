import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  waRequest: vi.fn(),
  cloudSyncOn: true,
  signedIn: true,
  session: 1,
  account: 7,
  tenant: 1,
  contacts: [] as any[],
  settings: {} as Record<string, any>,
  setSetting: vi.fn(),
  refreshBlocked: vi.fn(),
  syncContacts: vi.fn(),
  syncSettings: vi.fn(),
}));

vi.mock('../../src/services/apiClient', async importOriginal => ({
  ...await importOriginal<object>(),
  apiClient: { request: mocks.apiRequest },
}));
vi.mock('../../src/services/authService', () => ({ authService: { isAuthenticated: () => mocks.signedIn, getSessionGeneration: () => mocks.session, getUserId: () => mocks.account, getState: () => ({ userId: mocks.account, userAuth: { tenant: { id: mocks.tenant } } }) } }));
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
vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: mocks.refreshBlocked }));
vi.mock('../../src/services/sync/contactSyncManager', () => ({ contactSyncManager: { syncAll: mocks.syncContacts } }));
vi.mock('../../src/services/sync/settingsSyncManager', () => ({ readGroupChoices: mocks.syncSettings }));
vi.mock('../../src/services/messageStatsService', () => ({ default: { processContactMessages: vi.fn() } }));
vi.mock('../../src/utils/database', async () => {
  const { createDatabase } = await vi.importActual<typeof import('../../src/utils/database/schema')>('../../src/utils/database/schema');
  const real = createDatabase('chat-list-sync-cursor');
  const db = {
    contacts: {
      toArray: async () => structuredClone(mocks.contacts),
      get: async (id: string) => structuredClone(mocks.contacts.find(contact => contact.id === id)),
    },
    chatUploads: real.chatUploads,
    chatMedia: real.chatMedia,
    transaction: real.transaction.bind(real),
    settings: { delete: vi.fn() },
  };
  return { db, dbUtils: {
    getSetting: async (key: string) => mocks.settings[key] ?? null,
    getSettings: async () => Object.entries(mocks.settings).map(([key, value]) => ({ key, value })),
  }, getCurrentDatabase: () => db };
});

import { hybridDataProvider } from '../../src/services/dataProvider';
import { contactService } from '../../src/services/contactService';
import messageStatsService from '../../src/services/messageStatsService';
import { APIError } from '../../src/services/apiClient';
import { noteStorageRefusal } from '../../src/services/storageQuota';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { db, getCurrentDatabase } from '../../src/utils/database';
import { forgetChoices, noteChoicesFailed, noteChoicesRead } from '../../src/utils/groupSync';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';

// A WhatsApp with numbered messages 1..n per chat, and a server that records what it gets.
const newest: Record<string, number> = {};
let uploaded: string[] = [];

const message = (chatId: string, n: number): any => ({ id: `${chatId}#${n}`, chatId, timestamp: n });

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

const cloud = async (id: string): Promise<any> => await db.chatUploads.get([`${mocks.tenant}:${mocks.account}`, id]) ?? {};

const storeAll = async (_path: string, options: any) => {
  const ids = options.body.messages.map((item: any) => item.id);
  uploaded.push(...ids);
  return { code: 0, data: Object.fromEntries(ids.map((id: string) => [id, 'ok'])) };
};

beforeEach(async () => {
  await db.chatUploads.clear();
  await db.chatMedia.clear();
  vi.clearAllMocks();
  mocks.contacts.length = 0;
  mocks.settings = {};
  mocks.cloudSyncOn = true;
  mocks.signedIn = true;
  mocks.session = 1;
  mocks.account = 7;
  mocks.tenant = 1;
  vi.useRealTimers();
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null as any);
  uploaded = [];
  forgetChoices();
  mocks.syncSettings.mockReset().mockImplementation(async () => noteChoicesRead(getCurrentDatabase()));
  mocks.refreshBlocked.mockReset().mockResolvedValue(true);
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
    expect((await cloud('a@c.us')).cursorId).toBe('a@c.us#1001');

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
    expect((await cloud('a@c.us')).cursorId).toBe('a@c.us#5');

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
    ['an error answer', { code: 500, data: null }],
    ['no results', { code: 0, data: null }],
    ['a missing result', { code: 0, data: { 'a@c.us#1': 'ok' } }],
  ])('keeps the cursor after %s', async (_name, answer) => {
    addChat('a@c.us', 2);
    mocks.apiRequest.mockResolvedValueOnce(answer);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect((await cloud('a@c.us')).cursorId).toBeUndefined();
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toHaveLength(2);
  });

  const refusal = { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' };
  it.each([
    ['HTTP', () => Promise.reject(new APIError('Upgrade', 402, 'UPGRADE_REQUIRED', refusal, false))],
    ['WebSocket', () => Promise.resolve(refusal)],
  ])('stops the run quietly when the plan refuses over %s', async (_name, refuse) => {
    for (let i = 0; i < 12; i++) addChat(`${i}@c.us`, 1);
    mocks.apiRequest.mockImplementation(refuse);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.apiRequest.mock.calls.length).toBeLessThanOrEqual(3); // those already on their way
    expect(billingService.getSubscription).toHaveBeenCalled();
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
    expect((await cloud('a@c.us')).backfill.oldestId).toBe('a@c.us#601');

    receive('a@c.us', 3);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    const rest = takeUploaded();
    expect(rest).toHaveLength(603);
    expect(new Set(rest)).toContain('a@c.us#1');
    expect((await cloud('a@c.us'))).toMatchObject({ cursorId: 'a@c.us#1003', cursorTime: 1003 });
    expect((await cloud('a@c.us')).backfill).toBeUndefined();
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
    await chatListSyncManager.syncAll();
    expect(new Set(uploaded).size).toBe(1000);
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
    expect((await cloud('a@c.us')).cursorId).toBeUndefined();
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

describe('the next account', () => {
  it.each(['over all chats', 'of one contact'])('waits for an upload of the last one and then does its own, in a run %s', async (kind) => {
    addChat('a@c.us', 3);
    mocks.account = 8;
    await chatListSyncManager.syncAll();
    mocks.account = 7;
    receive('a@c.us');
    takeUploaded();
    let release = () => {};
    const blocked = new Promise<void>(resolve => { release = resolve; });
    mocks.apiRequest.mockImplementationOnce(async (path: string, options: any) => {
      await blocked;
      return storeAll(path, options);
    });
    const contact = structuredClone(mocks.contacts[0]);
    const last = chatListSyncManager.syncContactMessagesPaginated(contact, { mode: 'incremental' });
    await vi.waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledTimes(2));
    mocks.account = 8;
    mocks.session++;
    const next = kind === 'over all chats'
      ? chatListSyncManager.syncAll()
      : chatListSyncManager.syncContactMessages(contact, 200, false, false, true);
    await new Promise(resolve => setTimeout(resolve, 20));
    release();
    await last;
    const result = await next;
    expect(result).toMatchObject(kind === 'over all chats' ? { status: 'succeeded' } : { success: true, messageCount: 1 });
    expect(await cloud('a@c.us')).toMatchObject({ cursorId: 'a@c.us#4' });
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
    expect((await cloud('a@c.us')).cursorId).toBeUndefined();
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
      expect((await cloud('a@c.us')).cursorId).toBeUndefined();
    },
  );

  it('stops in the middle of a chat when it is switched off', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      mocks.cloudSyncOn = false;
      return storeAll(path, options);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    mocks.cloudSyncOn = true;
    mocks.apiRequest.mockImplementation(storeAll);
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded()).size).toBe(1000);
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
    await vi.waitFor(() => expect(messageStatsService.processContactMessages).toHaveBeenCalledTimes(1));
    expect(vi.mocked(messageStatsService.processContactMessages).mock.calls[0][1]).toHaveLength(2);

    mocks.cloudSyncOn = true;
    await syncContacts();
    expect(takeUploaded()).toHaveLength(0); // the first upload is left to the runs over all chats
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded()).size).toBe(7);
    receive('a@c.us');
    await syncContacts();
    await vi.waitFor(() => expect(uploaded).toEqual(['a@c.us#8']));
  });
});

describe('messages that the server can never store', () => {
  const bad = ['a@c.us#3', 'a@c.us#150'];
  const answerPerMessage = (text: string) => async (_path: string, { body }: any) => {
    const ids: string[] = body.messages.map((item: any) => item.id);
    uploaded.push(...ids.filter(id => !bad.includes(id)));
    return { code: 0, data: Object.fromEntries(ids.map(id => [id, bad.includes(id) ? text : 'ok'])) };
  };

  it('are skipped and counted', async () => {
    addChat('a@c.us', 250);
    mocks.apiRequest.mockImplementation(answerPerMessage('invalid payload: a value is too long'));
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(248);
    expect((await cloud('a@c.us')).refused.sort()).toEqual([...bad].sort());

    mocks.apiRequest.mockClear();
    await chatListSyncManager.syncAll();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    receive('a@c.us');
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#251']);

    const result = await chatListSyncManager.syncContactMessagesPaginated(mocks.contacts[0], { mode: 'full' });
    expect(result).toMatchObject({ success: true, messageCount: 249, refusedCount: 2 });
    await expect(chatListSyncManager.getUploadInfo('a@c.us')).resolves.toEqual({ hasUploads: true, refusedCount: 2 });
    mocks.account = 8;
    await expect(chatListSyncManager.getUploadInfo('a@c.us')).resolves.toEqual({ hasUploads: false, refusedCount: 0 });
  });

  it.each([
    ['a refused request over HTTP', () => Promise.reject(new APIError('Bad Request', 400, 400, null, false))],
    ['a refused request over WebSocket', () => Promise.resolve({ code: 400, message: 'Bad Request' })],
  ])('are not assumed after %s, however few messages it has', async (_name, refuse) => {
    addChat('a@c.us', 5);
    mocks.apiRequest.mockImplementationOnce(refuse);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toHaveLength(5);
    expect((await cloud('a@c.us')).refused).toBeUndefined();
  });

  it('do not include those with an error that can pass, and the chat does not wait for them', async () => {
    addChat('a@c.us', 5);
    mocks.apiRequest.mockImplementation(async (_path: string, { body }: any) =>
      ({ code: 0, data: Object.fromEntries(body.messages.map((item: any) => [item.id, 'upsert failed: database busy'])) }));
    for (let run = 0; run < 4; run++) await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    mocks.apiRequest.mockImplementation(storeAll);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toHaveLength(5);
  });
});

describe('a chat that keeps failing', () => {
  const failBefore = (n: number) => {
    const read = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockImplementation(async (type: string, payload: any) => {
      if (payload.options.direction === 'before' && Number(payload.options.id.split('#')[1]) <= n) throw new Error('gone');
      return read(type, payload);
    });
    return () => mocks.waRequest.mockImplementation(read);
  };

  it('still uploads new messages, and tries its history less and less often', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    addChat('a@c.us', 1000);
    const repair = failBefore(601);
    const counts = [];
    for (let run = 0; run < 3; run++) {
      await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
      counts.push(takeUploaded().length);
      receive('a@c.us');
    }
    // The third time, it looks for another way through the history, from the newest message on.
    expect(counts[0]).toBe(400);
    expect(counts[1]).toBe(1);
    expect(counts[2]).toBeGreaterThan(400);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toEqual(['a@c.us#1003']);
    expect((await cloud('a@c.us')).backfill.failures).toBe(3);

    // It does not start again each time.
    vi.setSystemTime(Date.now() + 61 * 60_000);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect(takeUploaded()).toHaveLength(0);

    repair();
    vi.setSystemTime(Date.now() + 121 * 60_000);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded())).toContain('a@c.us#1');
    expect((await cloud('a@c.us')).backfill).toBeUndefined();
  });

  it('waits when WhatsApp no longer has it, but not after a failed connection', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    addChat('a@c.us', 1);
    mocks.apiRequest.mockRejectedValue(new Error('503'));
    for (let run = 0; run < 5; run++) await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });

    mocks.waRequest.mockRejectedValue(new Error('chat not found'));
    for (let run = 0; run < 3; run++) await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    mocks.waRequest.mockClear();
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(mocks.waRequest).not.toHaveBeenCalled();
  });
});

describe('history pages', () => {
  it('go on after a short page', async () => {
    addChat('a@c.us', 500);
    const read = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockImplementation(async (type: string, payload: any) => (await read(type, payload)).slice(-150));
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded()).size).toBe(500);
  });

  const deleteMessage = (n: number, answer: () => any = () => []) => {
    const read = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockImplementation(async (type: string, payload: any) =>
      (payload.options.id?.endsWith(`#${n}`) ? answer() : (await read(type, payload)).filter((item: any) => item.timestamp !== n)));
  };

  it('start over when the message to resume from was deleted', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    deleteMessage(801);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(1000);
  });

  it('start over when WhatsApp fails for the deleted message', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    deleteMessage(801, () => { throw new Error('message not found'); });
    for (let run = 0; run < 2; run++) await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(1000);
    expect((await cloud('a@c.us')).backfill).toBeUndefined();
  });

  it.each([
    ['finds nothing after it', () => []],
    ['fails for it', () => { throw new Error('message not found'); }],
  ])('bring a new message from the second of the deleted cursor when WhatsApp %s', async (_name, answer) => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    takeUploaded();
    deleteMessage(10, answer);
    const read = mocks.waRequest.getMockImplementation()!;
    const next = { id: 'a@c.us#next', chatId: 'a@c.us', timestamp: 10 };
    mocks.waRequest.mockImplementation(async (type: string, payload: any) => {
      const page = await read(type, payload);
      return payload.options.direction ? page : [...page, next];
    });
    mocks.contacts[0].contactInfo.preview = { t: 10, id: next.id };
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toContain(next.id);
  });

  it('are not taken for unchanged when the first one cannot be read', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    takeUploaded();
    mocks.contacts[0].contactInfo.preview.id = 'a@c.us#11';
    newest['a@c.us'] = 11;
    mocks.waRequest.mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('busy'));
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(takeUploaded()).toEqual(['a@c.us#11']);
  });

  it('close the gap when the message of the cursor was deleted', async () => {
    addChat('a@c.us', 1000);
    await chatListSyncManager.syncAll();
    takeUploaded();
    deleteMessage(1000);
    receive('a@c.us', 300);
    await chatListSyncManager.syncAll();
    const ids = new Set(takeUploaded());
    for (let n = 1001; n <= 1300; n++) expect(ids).toContain(`a@c.us#${n}`);
    expect(ids.size).toBeLessThanOrEqual(400);
  });
});

describe('messages outside the order', () => {
  it('are uploaded when they share the second of the cursor', async () => {
    addChat('a@c.us', 1);
    mocks.contacts[0].contactInfo.preview.id = 'a@c.us#1';
    await chatListSyncManager.syncAll();
    takeUploaded();
    newest['a@c.us'] = 2;
    mocks.contacts[0].contactInfo.preview.id = 'a@c.us#2'; // t stays 1
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#2']);
  });

  it('are uploaded when they arrive late, also while an old page keeps failing', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValue(new Error('503'));
    await chatListSyncManager.syncAll();
    takeUploaded();
    // The live upload of a message from second 990 failed.
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 990));
    mocks.apiRequest.mockReset().mockImplementationOnce(storeAll).mockRejectedValue(new Error('503'));
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toContain('a@c.us#990');
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
    expect((await cloud('a@c.us')).backfill.oldestId).toBe('a@c.us#801');
  });

  it('change nothing when they are new, or when the chat was never uploaded', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 5));
    expect(await cloud('a@c.us')).toEqual({});
    await chatListSyncManager.syncAll();
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 11));
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
  });

  it('are noted when they share the second of the cursor', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 10));
    expect((await cloud('a@c.us')).missedSince).toBe(10);
  });

  it('stay noted when a second one arrives while the first is uploaded', async () => {
    addChat('a@c.us', 1000);
    await chatListSyncManager.syncAll();
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 500));
    mocks.apiRequest.mockImplementationOnce(async (path: string, options: any) => {
      await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 900));
      return storeAll(path, options);
    });
    await chatListSyncManager.syncAll();
    expect((await cloud('a@c.us')).missedSince).toBe(500);
    await chatListSyncManager.syncAll();
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
  });

  it('do not hide those before them when they arrive during an upload that fails', async () => {
    addChat('a@c.us', 1000);
    await chatListSyncManager.syncAll();
    takeUploaded();
    receive('a@c.us', 250);
    mocks.apiRequest.mockImplementationOnce(async () => {
      receive('a@c.us');
      await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 1251));
      throw new Error('503');
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    await chatListSyncManager.syncAll();
    await chatListSyncManager.syncAll();
    const ids = new Set(takeUploaded());
    for (let n = 1001; n <= 1251; n++) expect(ids).toContain(`a@c.us#${n}`);
  });

  it('do not hide those before them for another account of the same number', async () => {
    addChat('a@c.us', 1000);
    await chatListSyncManager.syncAll();
    mocks.account = 8;
    await chatListSyncManager.syncAll();
    receive('a@c.us', 250);
    // Account 8 uploads while the next message arrives. It is noted for account 7 too.
    mocks.apiRequest.mockImplementationOnce(async (path: string, options: any) => {
      receive('a@c.us');
      await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 1251));
      return storeAll(path, options);
    });
    await chatListSyncManager.syncAll();
    takeUploaded();
    mocks.account = 7;
    await chatListSyncManager.syncAll();
    const ids = new Set(takeUploaded());
    for (let n = 1001; n <= 1251; n++) expect(ids).toContain(`a@c.us#${n}`);
  });

  it('are noted for the account that is signed out at the time', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    mocks.account = 0;
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 5));
    mocks.account = 7;
    expect(await cloud('a@c.us')).toMatchObject({ cursorTime: 10, missedSince: 5 });
  });
});

describe('a run over all chats', () => {
  it('uploads the history too when an upload of new messages is running', async () => {
    addChat('a@c.us', 1000);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    receive('a@c.us');
    mocks.contacts[0].contactInfo.preview.id = 'x';
    const newOnly = chatListSyncManager.syncContactMessages(structuredClone(mocks.contacts[0]), 200, false, false, true);
    await vi.waitFor(() => expect((chatListSyncManager as any).uploads.size).toBe(1), { interval: 1 });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    await newOnly;
    expect(new Set(takeUploaded()).size).toBe(1001);
  });
});

describe('a cancelled upload', () => {
  const start = (index: number, signal?: AbortSignal, onProgress?: (progress: { phase: string }) => void) =>
    chatListSyncManager.syncContactMessagesPaginated(structuredClone(mocks.contacts[index]), { mode: 'full', signal, onProgress });

  it('stops a request on its way and is never reported as completed', async () => {
    addChat('a@c.us', 1);
    const cancel = new AbortController();
    const phases: string[] = [];
    mocks.apiRequest.mockImplementation((_path: string, { signal }: any) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      cancel.abort();
    }));
    await expect(start(0, cancel.signal, ({ phase }) => phases.push(phase))).resolves.toMatchObject({ success: false });
    expect(phases).not.toContain('completed');
  });

  it('is not completed when the last page was already stored', async () => {
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 5));
    const cancel = new AbortController();
    const phases: string[] = [];
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      cancel.abort();
      return storeAll(path, options);
    });
    const result = await chatListSyncManager.syncContactMessagesPaginated(structuredClone(mocks.contacts[0]), {
      mode: 'incremental', force: true, signal: cancel.signal, onProgress: ({ phase }) => phases.push(phase),
    });
    expect(result.success).toBe(false);
    expect(phases).not.toContain('completed');
  });

  it('does not wait for its place, nor for another upload of the chat', async () => {
    for (let i = 0; i < 5; i++) addChat(`${i}@c.us`, 1);
    let release = () => {};
    const blocked = new Promise<void>(resolve => { release = resolve; });
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      await blocked;
      return storeAll(path, options);
    });
    const running = [0, 1, 2, 3].map(index => start(index));
    const cancel = new AbortController();
    const waiting = [start(4, cancel.signal), start(0, cancel.signal)];
    cancel.abort();
    for (const result of await Promise.all(waiting)) expect(result.success).toBe(false);
    release();
    expect((await Promise.all(running)).every(result => result.success)).toBe(true);
    await expect(start(4)).resolves.toMatchObject({ success: true });
  });
});

describe('the upload state', () => {
  it('does not count for another account', async () => {
    addChat('a@c.us', 5);
    await chatListSyncManager.syncAll();
    takeUploaded();
    mocks.account = 8;
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(5);
    mocks.tenant = 2;
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(5);
  });

  it('stays on this device', async () => {
    addChat('a@c.us', 500);
    const update = vi.spyOn(hybridDataProvider.contacts, 'update');
    await chatListSyncManager.syncAll();
    expect(update).not.toHaveBeenCalled();
    expect(Object.keys(mocks.contacts[0].customData)).toEqual(['lastProfilePictureUpdate']);
  });
});

describe('many chats', () => {
  it('are uploaded a few at a time when all contacts are updated at once', async () => {
    for (let i = 0; i < 30; i++) {
      addChat(`${i}@c.us`, 3);
      mocks.contacts[i].contactInfo.preview.id = 'x';
    }
    const syncContacts = async () => {
      await contactService.syncWhatsAppContacts(mocks.contacts.map(contact => contact.contactInfo));
      await new Promise(resolve => setTimeout(resolve, 100));
    };
    await syncContacts();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    await chatListSyncManager.syncAll();

    let running = 0;
    let most = 0;
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 2));
      running--;
      return storeAll(path, options);
    });
    takeUploaded();
    mocks.contacts.forEach(contact => receive(contact.id));
    await syncContacts();
    await vi.waitFor(() => expect(uploaded).toHaveLength(30), { timeout: 5000 });
    expect(most).toBe(4);
  });

  it('look again for new messages when WhatsApp showed none', async () => {
    addChat('a@c.us', 3);
    await chatListSyncManager.syncAll();
    receive('a@c.us');
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockResolvedValue([]);
    await chatListSyncManager.syncAll();
    mocks.waRequest.mockImplementation(readHistory);
    takeUploaded();
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#4']);
  });

  it('do not wait after empty answers when another message arrives', async () => {
    addChat('a@c.us', 3);
    await chatListSyncManager.syncAll();
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockResolvedValue([]);
    receive('a@c.us');
    for (let i = 0; i < 4; i++) await chatListSyncManager.syncAll();
    expect((await cloud('a@c.us')).retryAt).toBeGreaterThan(Date.now());
    mocks.waRequest.mockImplementation(readHistory);
    takeUploaded();
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([]);
    receive('a@c.us');
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#4', 'a@c.us#5']);
  });

  it('keep the rest of the history while WhatsApp shows none', async () => {
    addChat('a@c.us', 700);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded()).size).toBe(200);
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockResolvedValue([]);
    await chatListSyncManager.syncAll();
    expect((await cloud('a@c.us')).backfill).toMatchObject({ oldestId: 'a@c.us#501', failures: 1 });
    mocks.waRequest.mockImplementation(readHistory);
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded()).size).toBe(500);
    expect((await cloud('a@c.us')).backfill).toBeUndefined();
  });

  it('need no browser function newer than the extension supports', async () => {
    vi.stubGlobal('AbortSignal', { ...AbortSignal, any: undefined, timeout: undefined });
    addChat('a@c.us', 1);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    vi.unstubAllGlobals();
  });
});

describe('media files', () => {
  // Every message is a photo. fetchMedia answers the request for one file.
  const photos = (fetchMedia: (id: string) => any) => {
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockImplementation(async (type: string, payload: any) => {
      if (type === 'GET_MESSAGE_WITH_MEDIA') return fetchMedia(payload.messageId);
      expect(payload.download).toBe(false);
      return (await readHistory(type, payload)).map((item: any) => ({ ...item, isMedia: true, body: 'thumbnail', caption: 'hi' }));
    });
  };
  const photo = (id: string) => ({ id, isMedia: true, body: `https://files/${id}` });
  const bodies = () => mocks.apiRequest.mock.calls.map(([, options]) => options.body.messages.map((item: any) => item.body));
  const pending = async () => (await db.chatMedia.toArray()).filter(row => !row.link).map(({ messageId, failures = 0 }) => ({ messageId, failures }));
  const isIdle = () => vi.waitFor(() => expect((chatListSyncManager as any).uploadingMedia).toBe(false));

  it('follow after the text of all chats, three at a time, and are fetched once', async () => {
    addChat('a@c.us', 4);
    addChat('b@c.us', 3);
    let active = 0;
    let most = 0;
    const fetchMedia = vi.fn(async (id: string) => {
      most = Math.max(most, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return photo(id);
    });
    photos(fetchMedia);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    await isIdle();
    expect(most).toBe(3);
    expect(bodies().slice(0, 2).flat()).toEqual(Array(7).fill('hi'));
    expect(bodies().slice(2).flat().filter((body: string) => body.startsWith('https://files/'))).toHaveLength(7);

    // The text goes up again with the links that are known.
    mocks.apiRequest.mockClear();
    await chatListSyncManager.performSync();
    await isIdle();
    expect(bodies().flat().every((body: string) => body.startsWith('https://files/'))).toBe(true);
    expect(fetchMedia).toHaveBeenCalledTimes(7);
  });

  it('keep the link of the live upload', async () => {
    addChat('a@c.us', 1);
    const fetchMedia = vi.fn();
    photos(fetchMedia);
    await chatListSyncManager.noteMessage('a@c.us', { ...message('a@c.us', 1), ...photo('a@c.us#1') });
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(bodies()).toEqual([['https://files/a@c.us#1']]);
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it('are tried again without the text, and wait longer the more often that fails', async () => {
    addChat('a@c.us', 2);
    // Without the file, WhatsApp's answer has the caption as body.
    const fetchMedia = vi.fn((id: string) => (id.endsWith('#2') ? photo(id) : { id, isMedia: true, body: 'hi' }));
    photos(fetchMedia);
    const now = vi.spyOn(Date, 'now');
    let time = 1_800_000_000_000;
    const runAfter = async (hours: number) => {
      now.mockReturnValue(time += hours * 3_600_000 + 1);
      await chatListSyncManager.syncAll();
      await isIdle();
    };
    for (const failures of [1, 2, 3]) {
      await runAfter(0);
      expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures }]);
    }
    expect(fetchMedia).toHaveBeenCalledTimes(4);
    expect(bodies()).toEqual([['hi', 'hi'], ['https://files/a@c.us#2']]);

    fetchMedia.mockClear();
    await runAfter(0.9);
    expect(fetchMedia).not.toHaveBeenCalled();
    await runAfter(0.1);
    expect(fetchMedia).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) await runAfter(7 * 24); // never more than a week
    expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 14 }]);

    fetchMedia.mockImplementation(photo);
    await runAfter(7 * 24);
    expect(await pending()).toEqual([]);
    expect(bodies().at(-1)).toEqual(['https://files/a@c.us#1']);
    now.mockRestore();
  });

  it('are not mistaken for uploaded when the caption is a link', async () => {
    addChat('a@c.us', 1);
    const caption = 'https://example.com';
    photos(id => ({ id, isMedia: true, body: caption, caption }));
    await chatListSyncManager.noteMessage('a@c.us', { ...message('a@c.us', 1), isMedia: true, body: caption, caption });
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 1 }]);
  });

  it('stay noted, for their account only, when the server or the user stops the upload', async () => {
    addChat('a@c.us', 1);
    photos(photo);
    mocks.apiRequest.mockImplementationOnce(storeAll).mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 0 }]);

    mocks.cloudSyncOn = false;
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);

    mocks.cloudSyncOn = true;
    mocks.account = 8;
    await (chatListSyncManager as any).uploadPendingMedia();
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);

    mocks.account = 7;
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(await pending()).toEqual([]);
    expect(bodies()[2]).toEqual(['https://files/a@c.us#1']);
  });

  describe('and the storage of the workspace', () => {
    const MB = 1024 * 1024;
    const store = (usedMb: number) =>
      cacheSubscriptionSnapshot({ tenantId: 1, storageUsedBytes: usedMb * MB, storageLimitMb: 100 } as any);
    const reminded = vi.fn();
    // The content script only returns the size of a file over maxBytes.
    const fetchFile = (sizes: Record<string, number>) => {
      const asked: string[] = [];
      photos(id => { throw new Error(id); });
      const readHistory = mocks.waRequest.getMockImplementation()!;
      mocks.waRequest.mockImplementation(async (type: string, payload: any) => {
        if (type !== 'GET_MESSAGE_WITH_MEDIA') return readHistory(type, payload);
        asked.push(payload.messageId);
        const filesize = sizes[payload.messageId] * MB;
        return filesize > payload.maxBytes ? { id: payload.messageId, filesize } : { ...photo(payload.messageId), filesize };
      });
      return () => asked.splice(0).sort();
    };
    const run = async () => {
      await chatListSyncManager.syncAll();
      await isIdle();
    };
    beforeEach(() => {
      localStorage.clear();
      reminded.mockClear();
      window.addEventListener('billing:paywall-required', reminded);
    });
    afterEach(() => {
      window.removeEventListener('billing:paywall-required', reminded);
      localStorage.clear();
    });

    it('a file over 20 MB is never asked for again', async () => {
      addChat('a@c.us', 2);
      const asked = fetchFile({ 'a@c.us#1': 21, 'a@c.us#2': 20 });
      await run();
      expect(asked()).toEqual(['a@c.us#1', 'a@c.us#2']);
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 400 * 24 * 3_600_000);
      await chatListSyncManager.performSync();
      await isIdle();
      now.mockRestore();
      expect(asked()).toEqual([]);
      expect(reminded).not.toHaveBeenCalled();
    });

    it('files without room wait, uncounted, and follow as soon as there is room', async () => {
      const now = vi.spyOn(Date, 'now');
      let time = 1_900_000_000_000;
      now.mockImplementation(() => time);
      const readPlan = vi.mocked(billingService.getSubscription);
      addChat('a@c.us', 3);
      store(95);
      const asked = fetchFile({ 'a@c.us#1': 6, 'a@c.us#2': 1, 'a@c.us#3': 7 });
      await run();
      expect(asked()).toHaveLength(3);
      expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 0 }, { messageId: 'a@c.us#3', failures: 0 }]);
      expect(bodies()[0]).toEqual(['hi', 'hi', 'hi']); // the text is not held back
      expect(reminded).toHaveBeenCalledTimes(1);

      // Runs ask for the plan from time to time, not for the files.
      await run();
      await run();
      expect(asked()).toEqual([]);
      expect(readPlan).toHaveBeenCalledTimes(1);
      expect(reminded).toHaveBeenCalledTimes(1);

      time += 10 * 60_000;
      readPlan.mockImplementation(async () => { store(50); return null; });
      await run();
      expect(asked()).toEqual(['a@c.us#1', 'a@c.us#3']);
      expect(await pending()).toEqual([]);
      now.mockRestore();
    });

    it('the size of a file that WhatsApp does not know is learned from the refusal', async () => {
      const now = vi.spyOn(Date, 'now');
      let time = 1_900_050_000_000;
      now.mockImplementation(() => time);
      addChat('a@c.us', 2);
      store(50);
      const sizes: Record<string, number> = { 'a@c.us#1': 21, 'a@c.us#2': 19 };
      const asked: string[] = [];
      photos((id => {
        asked.push(id);
        noteStorageRefusal(id === 'a@c.us#1'
          ? new APIError('large', 413, 'FILE_TOO_LARGE', {}, false)
          : new APIError('full', 402, 'STORAGE_LIMIT_REACHED', { usedBytes: 50 * MB, limitBytes: 60 * MB }, false), id, sizes[id] * MB);
        return { id };
      }) as any);
      await run();
      expect(asked.splice(0).sort()).toEqual(['a@c.us#1', 'a@c.us#2']);

      // More room than now, but not enough. Later there is enough, and only the smaller one follows.
      const readPlan = vi.mocked(billingService.getSubscription);
      time += 20 * 60_000;
      readPlan.mockImplementation(async () => { store(85); return null; });
      await run();
      expect(asked).toEqual([]);
      time += 20 * 60_000;
      readPlan.mockImplementation(async () => { store(10); return null; });
      photos((id => { asked.push(id); return photo(id); }) as any);
      await run();
      expect(asked).toEqual(['a@c.us#2']);
      time += 400 * 24 * 3_600_000;
      await run();
      expect(asked).toEqual(['a@c.us#2']);
      now.mockRestore();
    });

    it('a file of unknown size that is refused waits uncounted for more room', async () => {
      const now = vi.spyOn(Date, 'now');
      let time = 1_900_100_000_000;
      now.mockImplementation(() => time);
      addChat('a@c.us', 1);
      store(95);
      const fetched = vi.fn(() => {
        noteStorageRefusal(new APIError('full', 402, 'STORAGE_LIMIT_REACHED', { usedBytes: 95 * MB, limitBytes: 100 * MB }, false), 'a@c.us#1', 6 * MB);
        return { id: 'a@c.us#1', filesize: 0 };
      });
      photos(fetched as any);
      await run();
      await run();
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 0 }]);

      time += 10 * 60_000;
      vi.mocked(billingService.getSubscription).mockImplementation(async () => { store(50); return null; });
      photos(photo);
      await run();
      expect(await pending()).toEqual([]);
      now.mockRestore();
    });

    it('nothing is fetched while it is full', async () => {
      addChat('a@c.us', 2);
      store(101); // after a change to a smaller plan
      const asked = fetchFile({ 'a@c.us#1': 1, 'a@c.us#2': 1 });
      await run();
      expect(asked()).toEqual([]);
      expect(await pending()).toHaveLength(2);
      expect(reminded).toHaveBeenCalledTimes(1);
    });
  });

  it('of a live message without its file follow with the next run', async () => {
    addChat('a@c.us', 1);
    photos(photo);
    await expect(chatListSyncManager.uploadMessage('a@c.us', { ...message('a@c.us', 1), isMedia: true, body: 'hi', caption: 'hi' })).resolves.toBe(true);
    expect(await pending()).toEqual([{ messageId: 'a@c.us#1', failures: 0 }]);
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(await pending()).toEqual([]);
  });

  it('of a blocked contact wait without counting as failed, and follow as soon as the user unblocks it', async () => {
    addChat('a@c.us', 5);
    addChat('b@c.us', 1);
    const fetchMedia = vi.fn((id: string): any => (id.startsWith('b') ? photo(id) : null));
    photos(fetchMedia);
    // The user blocks the contact after the text is uploaded, before its files are.
    const setBlocked = (isBlocked: boolean) => { mocks.contacts[0].contactInfo.isContactBlocked = isBlocked; };
    mocks.refreshBlocked.mockResolvedValueOnce(true).mockImplementationOnce(async () => { setBlocked(true); return true; });
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(fetchMedia.mock.calls).toEqual([['b@c.us#1']]);
    const waiting = [1, 2, 3, 4, 5].map(n => ({ messageId: `a@c.us#${n}`, failures: 0 }));
    expect(await pending()).toEqual(waiting);

    fetchMedia.mockClear();
    fetchMedia.mockImplementation(photo);
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(fetchMedia).not.toHaveBeenCalled();
    setBlocked(false);
    await chatListSyncManager.syncAll();
    await isIdle();
    expect(await pending()).toEqual([]);
    expect(fetchMedia).toHaveBeenCalledTimes(5);
  });
});

describe('reads of the chat history', () => {
  it('run at most four at a time, for statistics and uploads together', async () => {
    for (let i = 0; i < 12; i++) {
      addChat(`${i}@c.us`, 1);
      mocks.contacts[i].contactInfo.preview.id = 'x';
    }
    const readHistory = mocks.waRequest.getMockImplementation()!;
    let active = 0;
    let most = 0;
    mocks.waRequest.mockImplementation(async (...args: any[]) => {
      most = Math.max(most, ++active);
      await new Promise(resolve => setTimeout(resolve, 3));
      active--;
      return readHistory(...args);
    });
    await contactService.syncWhatsAppContacts(mocks.contacts.map(contact => contact.contactInfo));
    await chatListSyncManager.performSync();
    await vi.waitFor(() => expect(active).toBe(0));
    expect(new Set(uploaded).size).toBe(12);
    expect(most).toBe(4);
  });
});

describe('a blocked contact', () => {
  const setBlocked = (isBlocked: boolean) => { mocks.contacts[0].contactInfo.isContactBlocked = isBlocked; };

  it('has its whole history uploaded only after the user unblocks it', async () => {
    addChat('a@c.us', 3);
    mocks.contacts[0].contactInfo.spam = true; // a stranger: that alone keeps nothing back
    setBlocked(true);
    await chatListSyncManager.syncAll();
    await chatListSyncManager.performSync();
    await expect(chatListSyncManager.syncContactMessagesPaginated(mocks.contacts[0], { mode: 'full' })).resolves.toMatchObject({ success: true, messageCount: 0 });
    expect(mocks.waRequest).not.toHaveBeenCalled();
    expect(takeUploaded()).toEqual([]);
    setBlocked(false);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(3);
  });

  it('is known before a run uploads anything', async () => {
    addChat('a@c.us', 3);
    mocks.refreshBlocked.mockImplementationOnce(async () => { setBlocked(true); return true; });
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([]);
  });

  it('holds back a run, which is tried again soon, while nothing is known', async () => {
    addChat('a@c.us', 3);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mocks.refreshBlocked.mockResolvedValue(false);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'skipped' });
    expect(mocks.waRequest).not.toHaveBeenCalled();
    mocks.refreshBlocked.mockResolvedValue(true);
    mocks.syncContacts.mockImplementationOnce(async () => expect(uploaded).toEqual([])); // the contacts go first
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(uploaded).toHaveLength(3));
    expect(mocks.syncContacts).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect((chatListSyncManager as any).syncing).toBe(false));

    // Nothing runs any more after sync has stopped.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mocks.refreshBlocked.mockResolvedValue(false);
    await chatListSyncManager.syncAll();
    chatListSyncManager.stopInterval();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it.each([
    ['cloud sync is switched off', () => { mocks.cloudSyncOn = false; }],
    ['the user signs out', () => { mocks.signedIn = false; }],
    ['the account changes', () => { mocks.session++; }],
  ])('the run that was held back sends nothing when %s meanwhile', async (_name, change) => {
    addChat('a@c.us', 3);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mocks.refreshBlocked.mockResolvedValue(false);
    await chatListSyncManager.syncAll();
    mocks.refreshBlocked.mockResolvedValue(true);
    change();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    vi.useRealTimers();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mocks.syncContacts).not.toHaveBeenCalled();
    expect(uploaded).toEqual([]);
  });

  it('gets what it missed after the user unblocks it, late messages too', async () => {
    addChat('a@c.us', 5);
    await chatListSyncManager.syncAll();
    takeUploaded();
    setBlocked(true);
    receive('a@c.us', 2);
    await chatListSyncManager.noteMessage('a@c.us', message('a@c.us', 4));
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([]);
    setBlocked(false);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(expect.arrayContaining([4, 5, 6, 7].map(n => `a@c.us#${n}`)));
  });
});

describe('a group', () => {
  const group = '1@g.us';
  const setSync = (value: object) => { mocks.settings[`groupSync:${group}`] = value; };
  const run = (mode: 'full' | 'incremental' = 'full') =>
    chatListSyncManager.syncContactMessagesPaginated(structuredClone(mocks.contacts[0]), { mode, force: true });
  const live = (n: number) => chatListSyncManager.uploadMessage(group, message(group, n));

  it.each([['never chosen', undefined], ['switched off', { on: false, since: 1 }]])(
    'uploads nothing on any way if it was %s, also if it was uploaded before', async (_name, value) => {
      addChat(group, 5);
      if (value) setSync(value);
      await db.chatUploads.put({ account: `${mocks.tenant}:${mocks.account}`, chatId: group, cursorId: `${group}#2`, cursorTime: 2, backfill: { oldestId: `${group}#2`, until: 0 } } as any);
      await db.chatMedia.put({ account: `${mocks.tenant}:${mocks.account}`, chatId: group, messageId: `${group}#1`, retryAt: 0 } as any);
      await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
      await expect(run()).resolves.toMatchObject({ success: true, messageCount: 0 });
      await chatListSyncManager.syncContactMessages(structuredClone(mocks.contacts[0]), 200, false, false, true);
      await expect(live(6)).resolves.toBe(false);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(uploaded).toEqual([]);
      expect(mocks.waRequest).not.toHaveBeenCalled();
    });

  it('uploads what came in since it was switched on, and nothing older', async () => {
    addChat(group, 500);
    setSync({ on: true, since: 250 });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded())).toEqual(new Set(Array.from({ length: 251 }, (_, i) => `${group}#${i + 250}`)));
    expect((await cloud(group)).backfill).toBeUndefined();
    receive(group);
    await expect(live(501)).resolves.toBe(true);
    await expect(live(249)).resolves.toBe(false);
    expect(takeUploaded()).toEqual([`${group}#501`]);
  });

  it('leaves out what came in while it was switched off', async () => {
    addChat(group, 3);
    setSync({ on: true, since: 1 });
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toHaveLength(3);
    setSync({ on: false });
    receive(group, 400);
    await chatListSyncManager.noteMessage(group, message(group, 3));
    await chatListSyncManager.syncAll();
    setSync({ on: true, since: 402 });
    receive(group, 2);
    await chatListSyncManager.syncAll();
    expect(new Set(takeUploaded())).toEqual(new Set([402, 403, 404, 405].map(n => `${group}#${n}`)));
    receive(group);
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([`${group}#406`]);
  });

  it('does the same with a full sync', async () => {
    addChat(group, 450);
    setSync({ on: true, since: 440 });
    noteChoicesRead(getCurrentDatabase());
    await expect(run()).resolves.toMatchObject({ success: true, messageCount: 11 });
    await expect(chatListSyncManager.performSync()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded())).toEqual(new Set(Array.from({ length: 11 }, (_, i) => `${group}#${440 + i}`)));
  });

  it('follows the newest choices, and waits until they are read', async () => {
    addChat(group, 3);
    addChat('a@c.us', 1);
    setSync({ on: true, since: 2 });
    mocks.syncSettings.mockRejectedValueOnce(new Error('503'));
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual(['a@c.us#1']);

    forgetChoices();
    mocks.syncSettings.mockImplementationOnce(async () => { setSync({ on: false }); noteChoicesRead(getCurrentDatabase()); });
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([]);

    setSync({ on: true, since: 2 });
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toEqual([`${group}#2`, `${group}#3`]);
    expect(mocks.syncSettings).toHaveBeenCalledTimes(2); // the last answer is still fresh
  });

  it('reads the choices again after five minutes, once for all messages', async () => {
    addChat(group, 10);
    setSync({ on: true, since: 5 });
    vi.useFakeTimers({ toFake: ['Date'] });
    await expect(live(6)).resolves.toBe(true);
    vi.setSystemTime(Date.now() + 4 * 60_000);
    await expect(live(7)).resolves.toBe(true);
    expect(mocks.syncSettings).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 2 * 60_000);
    await expect(Promise.all([live(8), chatListSyncManager.uploadMessage('a@c.us', message('a@c.us', 1))])).resolves.toEqual([true, true]);
    expect(mocks.syncSettings).toHaveBeenCalledTimes(2);

    // Switched off on another device.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    mocks.syncSettings.mockImplementationOnce(async () => { setSync({ on: false }); noteChoicesRead(getCurrentDatabase()); });
    takeUploaded();
    await expect(live(9)).resolves.toBe(false);
    await expect(live(10)).resolves.toBe(false);
    expect(takeUploaded()).toEqual([]);
    expect(mocks.syncSettings).toHaveBeenCalledTimes(3);
  });

  it('uploads a message later if the choices could not be read', async () => {
    const manager = chatListSyncManager as any;
    addChat(group, 5);
    setSync({ on: true, since: 1 });
    await chatListSyncManager.syncAll();
    takeUploaded();
    noteChoicesFailed();
    receive(group);
    await expect(live(6)).resolves.toBe(false);
    expect(mocks.syncSettings).toHaveBeenCalledTimes(1); // not asked again at once
    expect((await cloud(group)).missedSince).toBe(6);
    await manager.retryMissedChats();
    expect(takeUploaded()).toEqual([]);
    expect(manager.missedChats.has(group)).toBe(true);
    // The contact went to the cloud without the text of this message.
    const last = { lastMessage: { id: `${group}#6`, body: 'six' }, lastMessageTimestamp: 6 };
    Object.assign(mocks.contacts.find(({ id }) => id === group).customData, last);
    const update = vi.spyOn(hybridDataProvider.contacts, 'update');
    noteChoicesRead(getCurrentDatabase());
    await manager.retryMissedChats();
    expect(update).toHaveBeenCalledWith(group, last, expect.objectContaining({ id: group }));
    update.mockRestore();
    expect(takeUploaded()).toContain(`${group}#6`);
    expect(manager.missedChats.has(group)).toBe(false);
  });

  it('asks nothing and notes nothing while the cloud sync is off', async () => {
    addChat(group, 5);
    setSync({ on: true, since: 1 });
    mocks.cloudSyncOn = false;
    await expect(live(5)).resolves.toBe(false);
    mocks.cloudSyncOn = true;
    expect(mocks.syncSettings).not.toHaveBeenCalled();
    expect((await cloud(group)).missedSince).toBeUndefined();
    expect((chatListSyncManager as any).missedChats.has(group)).toBe(false);
  });

  it('sends the text of the last message with the chat', async () => {
    addChat(group, 5);
    setSync({ on: true, since: 1 });
    const last = { lastMessage: { id: `${group}#5`, body: 'five' }, lastMessageTimestamp: 5 };
    Object.assign(mocks.contacts.find(({ id }) => id === group).customData, last);
    const update = vi.spyOn(hybridDataProvider.contacts, 'update');
    await chatListSyncManager.syncAll();
    expect(update).toHaveBeenCalledWith(group, last, expect.objectContaining({ id: group }));
    update.mockRestore();
  });

  it('stops at once when it is switched off during an upload, without a failed run', async () => {
    addChat(group, 900);
    addChat('a@c.us', 1);
    setSync({ on: true, since: 1 });
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      if (options.body.messages[0].chatId === group) setSync({ on: false });
      return storeAll(path, options);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(uploaded.filter(id => id.startsWith(group))).toHaveLength(200);
    expect(uploaded).toContain('a@c.us#1');
  });
});

describe('a message whose live upload failed', () => {
  const upload = (n: number) => chatListSyncManager.uploadMessage('a@c.us', message('a@c.us', n));
  const fail = () => mocks.apiRequest.mockRejectedValueOnce(new Error('503'));
  const requests = () => mocks.apiRequest.mock.calls.length;

  beforeEach(async () => {
    (chatListSyncManager as any).missedChats.clear();
    addChat('a@c.us', 10);
    await chatListSyncManager.syncAll();
    takeUploaded();
    newest['a@c.us'] = 11; // the preview stays old, or an older one was put over the new one
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mocks.apiRequest.mockClear();
  });
  afterEach(async () => {
    // Lets a retry that is still waiting find nothing to do.
    (chatListSyncManager as any).missedChats.clear();
    if (vi.isFakeTimers()) await vi.runAllTimersAsync();
    vi.useRealTimers();
  });
  const wait = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    while ((chatListSyncManager as any).isRetrying) await new Promise(resolve => setImmediate(resolve));
  };

  it.each([
    ['the request fails', () => { throw new Error('503'); }],
    ['WebSocket brings an error answer', () => ({ code: 500, message: 'down' })],
    ['the server could not store it', () => ({ code: 0, data: { 'a@c.us#11': 'database error' } })],
  ])('is uploaded soon when %s', async (_name, answer) => {
    mocks.apiRequest.mockImplementationOnce(async () => answer());
    await expect(upload(11)).resolves.toBe(false);
    expect((await cloud('a@c.us')).missedSince).toBe(11);
    await wait(29_999);
    expect(requests()).toBe(1);
    await wait(1);
    expect(takeUploaded()).toContain('a@c.us#11');
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is tried less and less often, and at once when the network is back', async () => {
    fail(); fail(); fail();
    await upload(11);
    await wait(30_000);
    expect(requests()).toBe(2);
    await wait(59_999);
    expect(requests()).toBe(2);
    await wait(1);
    expect(requests()).toBe(3);
    window.dispatchEvent(new Event('online'));
    await wait(0);
    expect(takeUploaded()).toContain('a@c.us#11');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is not sent for another account or after sync was turned off, and stays noted', async () => {
    fail();
    await upload(11);
    mocks.session = 2;
    mocks.account = 8;
    await wait(30_000);
    mocks.account = 7;
    fail();
    await upload(11);
    mocks.cloudSyncOn = false;
    await wait(30_000);
    expect(requests()).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    mocks.cloudSyncOn = true;
    vi.useRealTimers();
    mocks.contacts[0].contactInfo.preview = null;
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toContain('a@c.us#11');
  });

  it('is noted by the next try when that failed at first', async () => {
    fail();
    const change = vi.spyOn(chatListSyncManager as any, 'changeUploadState')
      .mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'));
    await upload(11);
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
    await wait(30_000);
    expect(takeUploaded()).toEqual([]);
    await wait(60_000);
    expect(takeUploaded()).toContain('a@c.us#11');
    expect(vi.getTimerCount()).toBe(0);
    change.mockRestore();
  });

  it('stays noted while WhatsApp shows no messages, and is tried less and less often', async () => {
    fail();
    await upload(11);
    (chatListSyncManager as any).missedChats.clear(); // this is about the runs over all chats
    await wait(30_000);
    vi.useRealTimers();
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockResolvedValue([]);
    const now = vi.spyOn(Date, 'now');
    const time = 1_900_000_000_000;
    now.mockReturnValue(time);
    for (let i = 0; i < 3; i++) await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(await cloud('a@c.us')).toMatchObject({ missedSince: 11, cursorId: 'a@c.us#10', failures: 3 });
    mocks.waRequest.mockClear();
    await chatListSyncManager.syncAll();
    expect(mocks.waRequest).not.toHaveBeenCalled();

    mocks.waRequest.mockImplementation(readHistory);
    now.mockReturnValue(time + 3_600_000);
    await chatListSyncManager.syncAll();
    now.mockRestore();
    expect(takeUploaded()).toContain('a@c.us#11');
    expect((await cloud('a@c.us')).missedSince).toBeUndefined();
    expect((await cloud('a@c.us')).failures).toBeUndefined();
  });

  it('is left to the runs over all chats when nothing of the chat is uploaded yet', async () => {
    addChat('b@c.us', 5);
    fail();
    await chatListSyncManager.uploadMessage('b@c.us', message('b@c.us', 5));
    await wait(30_000);
    expect(requests()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    await chatListSyncManager.syncAll();
    expect(takeUploaded()).toContain('b@c.us#5');
  });

  it('does not wait for a running upload of its chat', async () => {
    fail();
    await upload(11);
    const uploads = (chatListSyncManager as any).uploads;
    uploads.set('a@c.us', { result: new Promise(() => {}), newOnly: false, sameAccount: () => true });
    await wait(30_000);
    expect(requests()).toBe(1);
    uploads.delete('a@c.us');
    await wait(60_000);
    expect(takeUploaded()).toContain('a@c.us#11');
  });

  it('needs no other try when the server has it, can never store it, or may not get it', async () => {
    await expect(upload(11)).resolves.toBe(true);
    mocks.apiRequest.mockResolvedValueOnce({ code: 0, data: { 'a@c.us#11': 'invalid payload' } });
    await expect(upload(11)).resolves.toBe(false);
    mocks.cloudSyncOn = false;
    await expect(upload(11)).resolves.toBe(false);
    expect(requests()).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('pages with much text', () => {
  const long = '长'.repeat(65_536); // about 200 KB
  const limit = 8 * 1024 * 1024; // of the server, for one WebSocket message
  const sizes: number[] = [];

  beforeEach(() => {
    sizes.length = 0;
    const readHistory = mocks.waRequest.getMockImplementation()!;
    mocks.waRequest.mockImplementation(async (type: string, payload: any) =>
      (await readHistory(type, payload)).map((item: any) => (item.timestamp > 200 && item.timestamp <= 260 ? { ...item, body: long } : item)));
    mocks.apiRequest.mockImplementation(async (path: string, options: any) => {
      sizes.push(new TextEncoder().encode(JSON.stringify(options.body)).length);
      if (sizes[sizes.length - 1] > limit) throw new Error('request too large');
      return storeAll(path, options);
    });
  });

  it('are uploaded in parts, and the older history follows', async () => {
    addChat('a@c.us', 500);
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'succeeded' });
    expect(new Set(takeUploaded()).size).toBe(500);
    expect((await cloud('a@c.us')).backfill).toBeUndefined();
    expect(Math.max(...sizes)).toBeLessThanOrEqual(limit / 2);
    expect(sizes.length).toBeLessThan(10);
  });

  it('are uploaded again as a whole when one part fails', async () => {
    addChat('a@c.us', 260);
    const store = mocks.apiRequest.getMockImplementation()!;
    let calls = 0;
    mocks.apiRequest.mockImplementation(async (...args: any[]) => {
      if (++calls === 2) throw new Error('503');
      return store(...args);
    });
    await expect(chatListSyncManager.syncAll()).resolves.toEqual({ status: 'failed' });
    expect((await cloud('a@c.us')).cursorId).toBeUndefined();
    await chatListSyncManager.syncAll();
    expect(new Set(uploaded).size).toBe(260);
  });
});
