import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { currentAccount } from '../../src/services/currentAccount';
import { billingService } from '../../src/services/billingService';
import { hybridDataProvider as data } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { mediaService, storeMediaInLibrary, uploadAndStoreMedia } from '../../src/services/mediaService';
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager';
import { getModuleByKey, resetModuleSyncTime } from '../../src/services/syncTimeManager';
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database';

/** The part of the server that these tests need, with its own clock. */
let entries: Map<string, any>;
/** When the user uploaded each file last. */
let files: Map<string, number>;
let serverTime: number;
let requests: string[];
let offline: boolean;
let userId: number;

const save = (id: string, change: any) => {
  const stored = entries.get(id);
  if (stored?.deleted && !(files.get(change.url ?? stored.url)! > stored.removedAt)) throw new APIError('Not found', 404, 404, null, false);
  const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
  entries.set(id, { ...stored, ...given, id, deleted: false, version: Math.max((stored?.version ?? 0) + 1, change.version ?? 1), savedAt: serverTime });
};
const remove = (id: string, ago: string | null) => {
  const { url } = entries.get(id);
  if (ago !== null && files.get(url)! > serverTime - Number(ago)) { entries.get(id).savedAt = serverTime; return; }
  const listed = [...entries.values()].filter(entry => entry.url === url && !entry.deleted);
  // Deleted before: only what the user uploaded since then goes.
  if (!listed.length && !(files.get(url)! > entries.get(id).removedAt)) return;
  files.delete(url);
  for (const entry of listed) Object.assign(entry, { deleted: true, version: entry.version + 1, savedAt: serverTime });
  for (const entry of entries.values()) if (entry.url === url) entry.removedAt = serverTime;
};
const answer = (path: string, method: string, body: any) => {
  const [route, query] = path.split('?');
  const id = decodeURIComponent(route.split('/')[3] ?? '');
  if (path.startsWith('/user/sync/media-tags')) return { tags: [] };
  if (path.startsWith('/user/sync/media')) {
    if (method === 'GET') {
      const since = new URLSearchParams(query).get('since');
      return structuredClone({
        media: [...entries.values()].filter(({ savedAt }) => !since || savedAt >= Date.parse(since)),
        syncedAt: new Date(serverTime - 60_000).toISOString(),
      });
    }
    for (const item of body.media) {
      const stored = entries.get(item.id);
      if (stored && !stored.deleted && (item.version < stored.version ||
        (item.version === stored.version && Date.parse(item.updatedAt) - Date.parse(stored.updatedAt) < 1000))) continue;
      try { save(item.id, item); } catch { /* the device deletes it with the pull */ }
    }
    return {};
  }
  if (method === 'POST') { save(body.id, body); return { data: body }; }
  if (!entries.has(id)) throw new APIError('Not found', 404, 404, null, false);
  if (method === 'PATCH') {
    // As the server: null means unchanged, and so does empty text, except in these two. A change without a time is made now.
    const given = Object.fromEntries(Object.entries(body).filter(([field, value]) => value !== null && (value !== '' || ['description', 'thumbnailUrl'].includes(field))));
    save(id, { updatedAt: new Date(serverTime), ...(body.version && { usedCount: 0 }), ...given });
    return { data: body };
  }
  if (method === 'DELETE') { remove(id, new URLSearchParams(query).get('deletedAgoMs')); return {}; }
  if (entries.get(id).deleted) throw new APIError('Not found', 404, 404, null, false);
  return { data: entries.get(id) };
};

/** Each device has its own database. */
const on = async (device: 'A' | 'B') => {
  await vi.waitFor(() => expect((syncQueue as any).processing).toBeFalsy());
  await initializeDatabase(device === 'A' ? '15550000101@c.us' : '15550000102@c.us', { skipDefaults: true });
};
/** For the server and the devices. */
const pass = (ms: number) => { serverTime += ms; vi.setSystemTime(Date.now() + ms); };
const sync = async () => {
  pass(10 * 60_000);
  expect((await mediaSyncManager.performSync()).status).toBe('succeeded');
};
/** The changes of files that wait. */
const waiting = () => db.syncQueue.filter(({ entityType }) => entityType === 'media').toArray();
const names = async () => (await db.media.toArray()).map(({ name }) => name).sort();
/** Uploads a file, as the media library or the sync of a chat does. */
const upload = (content: string, id: string, name = content) => {
  pass(1); // never at the time of a deletion
  files.set(`https://files/${content}`, serverTime);
  pass(1000);
  return storeMediaInLibrary({
    id, name, originalName: name, type: 'image', size: 4, url: `https://files/${content}`, mimeType: 'image/png', localPath: '',
    tags: [], description: '', usedCount: 0, createdAt: new Date(), updatedAt: new Date(), version: 1, checksum: content,
  } as any);
};

beforeEach(async () => {
  entries = new Map(); files = new Map(); userId = 1; requests = []; offline = false;
  serverTime = Date.parse('2026-06-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: serverTime });
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId, isOnline: true, userAuth: { tenant: { id: 10 } } }) as any);
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    if (!path.startsWith('/user/') || !path.includes('/media')) return { code: 0, data: {} };
    if (offline) throw new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false);
    requests.push(`${method} ${path}`);
    return { code: 0, data: answer(path, method, body && JSON.parse(JSON.stringify(body))) };
  }) as any);
  data.setOnlineStatus(true);
  data.setSyncEnabled(true);
  for (const device of ['B', 'A'] as const) {
    await on(device);
    await Promise.all(db.tables.map(table => table.clear()));
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  }
  await syncQueue.clearQueue();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
afterAll(() => closeAllDatabases());

describe('a file that is deleted on one device', () => {
  beforeEach(async () => {
    await upload('photo', 'm1');
    await sync();
    await on('B');
    await sync();
    expect(await names()).toEqual(['photo']);
  });

  it('disappears on the other one, also when that one changed the entry meanwhile, and does not come back', async () => {
    offline = true;
    await mediaService.update('m1', { name: 'renamed' });
    await mediaService.update('m1', { name: 'renamed again' });
    offline = false;
    await on('A');
    await mediaService.delete('m1');
    await sync();
    await on('B');
    await sync();
    await syncQueue.processQueue();
    await sync();
    expect(await names()).toEqual([]);
    expect(entries.get('m1').deleted).toBe(true);
    await on('A');
    await sync();
    expect(await names()).toEqual([]);
  });

  it('is listed on both again after the other one uploaded it again', async () => {
    await on('A');
    await mediaService.delete('m1');
    await on('B');
    await upload('photo', 'new'); // B still lists it, with the same link
    await sync();
    expect(await names()).toEqual(['photo']);
    await on('A');
    await sync();
    expect(await names()).toEqual(['photo']);
  });

  it('is listed again although only the sync could tell the server', async () => {
    await on('A');
    await mediaService.delete('m1');
    entries.clear(); // the server does not know the entry at all
    await on('B');
    await upload('photo', 'new');
    await sync();
    expect(entries.get('m1')).toMatchObject({ url: 'https://files/photo', deleted: false });
  });

  it('stays when it is added again while the deletion still waits', async () => {
    await on('A');
    offline = true;
    await mediaService.delete('m1');
    offline = false;
    expect((await upload('photo', 'm2')).id).toBe('m1'); // the other device has it under this ID
    await syncQueue.processQueue();
    await sync();
    expect(requests.filter(request => request.startsWith('DELETE'))).toEqual([]);
    expect(await names()).toEqual(['photo']);
    expect(files.has('https://files/photo')).toBe(true);
    expect([...entries.keys()]).toEqual(['m1']);
    await mediaService.delete('m1');
    await on('B');
    await sync();
    expect(await names()).toEqual([]);
  });
});

it('a new name is kept when the file is deleted and added again before anything was sent', async () => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed', tags: ['t'], description: 'text' });
  await mediaService.delete('m1');
  offline = false;
  Object.assign(syncQueue as any, { queue: [], loaded: new WeakSet() }); // the browser was closed in between
  await upload('photo', 'again');
  await syncQueue.processQueue();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', tags: ['t'], description: 'text' });
  expect(await names()).toEqual(['renamed']);
});

it('a file that is added again before its deletion was sent keeps what the other device changed', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await on('A');
  offline = true;
  await mediaService.update('m1', { description: 'mine' });
  await mediaService.delete('m1');
  await on('B');
  offline = false;
  pass(60_000);
  await mediaService.update('m1', { name: 'better name', tags: ['t'], description: 'theirs' });
  await on('A');
  pass(60_000);
  await upload('photo', 'again');
  await syncQueue.processQueue();
  await sync();
  const both = { name: 'better name', tags: ['t'], description: 'mine' };
  expect(entries.get('m1')).toMatchObject(both);
  expect(await db.media.get('m1')).toMatchObject(both);
  await on('B');
  await sync();
  expect(await db.media.get('m1')).toMatchObject(both);
});

it('a late deletion does not remove what the other device uploaded after it', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await on('A');
  offline = true;
  await mediaService.delete('m1');
  offline = false;
  await on('B');
  pass(5 * 60_000);
  await upload('photo', 'again');
  await on('A');
  pass(5 * 60_000);
  await syncQueue.processQueue();
  expect(requests.filter(request => request.startsWith('DELETE'))).toHaveLength(1);
  await sync();
  expect(await names()).toEqual(['photo']);
  expect(entries.get('m1').deleted).toBe(false);
});

it('a change that waits does not replace what the other device changed meanwhile', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await on('A');
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  await mediaService.update('m1', { usedCount: 3 });
  await on('B');
  offline = false;
  await mediaService.update('m1', { tags: ['t'] });
  await mediaService.update('m1', { description: 'text' });
  await on('A');
  pass(1000);
  await mediaSyncManager.performSync(); // before the queue
  expect(entries.get('m1')).toMatchObject({ name: 'photo', tags: ['t'] });
  expect(await names()).toEqual(['renamed']);
  await syncQueue.processQueue();
  await sync();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', tags: ['t'], description: 'text' });
  expect(await db.media.get('m1')).toMatchObject({ name: 'renamed', tags: ['t'], description: 'text' });
});

it('both devices show the changes of both, also when they counted to the same version', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await mediaService.update('m1', { tags: ['t'] }); // version 2
  await on('A');
  await db.media.update('m1', { localPath: '/tmp/photo' }); // only here, but it counts
  pass(60_000);
  await mediaService.update('m1', { name: 'final' }); // version 3 here and in the cloud
  await sync();
  expect(await db.media.get('m1')).toMatchObject({ version: 3, name: 'final', tags: ['t'] });
});

it('the sync still sends a change that left the queue without arriving', async () => {
  await upload('photo', 'm1');
  await sync();
  entries.clear();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  offline = false;
  await sync();
  await syncQueue.processQueue(); // the cloud has no such entry
  expect(entries.size).toBe(0);
  await sync();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed' });
});

it('another account with the same number gets its earlier files', async () => {
  await upload('photo', 'm1');
  await on('B');
  userId = 2;
  await sync();
  await db.media.clear();
  await sync();
  expect(await names()).toEqual([]);
  userId = 1;
  await sync();
  expect(await names()).toEqual(['photo']);
});

it('a new upload does not replace the name that another device gave the file', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await mediaService.update('m1', { name: 'better name', tags: ['t'] });
  await on('A');
  await upload('photo', 'again');
  await sync();
  expect(entries.get('m1')).toMatchObject({ name: 'better name', tags: ['t'] });
  expect(await names()).toEqual(['better name']);
});

it('entries arrive whatever the clocks of the devices say', async () => {
  await on('B');
  vi.setSystemTime('2026-06-03T00:00:00Z'); // two days fast
  await sync();
  await on('A');
  vi.setSystemTime('2026-05-30T00:00:00Z'); // two days slow
  await upload('photo', 'm1');
  await on('B');
  vi.setSystemTime('2026-06-03T00:20:00Z');
  await sync();
  expect(await names()).toEqual(['photo']);
});

it('an entry from the cloud is not sent back, and a reset asks for all of them', async () => {
  await upload('photo', 'm1');
  await on('B');
  await sync();
  requests = [];
  await sync();
  await sync();
  expect(requests.filter(request => request.startsWith('POST /user/sync/media'))).toEqual([]);
  expect(entries.get('m1').version).toBe(1);
  await db.media.clear();
  await sync();
  expect(await names()).toEqual([]);
  await resetModuleSyncTime(getModuleByKey('media')!);
  await sync();
  expect(await names()).toEqual(['photo']);
});

it('a new name is kept when the file is deleted while the name is sent in vain, and added again', async () => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  offline = false;
  let fail: (() => void) | undefined;
  const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
  vi.mocked(apiClient.request).mockImplementation(((path: string, options: any) => options?.method !== 'PATCH' ? cloud(path, options)
    : new Promise((_resolve, reject) => { fail = () => reject(new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false)); })) as any);
  const sending = syncQueue.processQueue();
  await vi.waitFor(() => expect(fail).toBeDefined());
  data.setOnlineStatus(false);
  await mediaService.delete('m1');
  fail!();
  await sending;
  vi.mocked(apiClient.request).mockImplementation(cloud);
  expect((await waiting()).map(({ operationType, payload }) => [operationType, payload.unsent])).toEqual([['delete', ['name']]]);
  await upload('photo', 'again');
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
  expect(await names()).toEqual(['renamed']);
});

it.each(['waits', 'is being sent'] as const)('a new name that is sent at once in vain is kept when the file is deleted, which %s, and added again', async deletion => {
  await upload('photo', 'm1');
  await sync();
  const failing: Array<() => void> = [];
  const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
  vi.mocked(apiClient.request).mockImplementation((() => new Promise((_resolve, reject) => {
    failing.push(() => reject(new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false)));
  })) as any);
  const renaming = mediaService.update('m1', { name: 'renamed' });
  await vi.waitFor(() => expect(failing).toHaveLength(1));
  if (deletion === 'waits') {
    data.setOnlineStatus(false);
    await mediaService.delete('m1');
    failing[0]();
    await renaming;
  } else {
    const deleting = mediaService.delete('m1');
    await vi.waitFor(() => expect(failing).toHaveLength(2));
    data.setOnlineStatus(false);
    failing[0]();
    await renaming;
    failing[1]();
    await deleting;
  }
  vi.mocked(apiClient.request).mockImplementation(cloud);
  expect((await waiting()).map(({ operationType, payload }) => [operationType, payload.unsent])).toEqual([['delete', ['name']]]);
  await upload('photo', 'again');
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  await sync();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
  expect(await names()).toEqual(['renamed']);
});

it('while Cloud Sync is off, the deletion of a file waits and its earlier change does not', async () => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  offline = false;
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
  await mediaService.delete('m1');
  expect((await waiting()).map(({ operationType, payload }) => [operationType, payload.unsent])).toEqual([['delete', ['name']]]);
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  await syncQueue.processQueue();
  expect(entries.get('m1').deleted).toBe(true);
  expect(await waiting()).toEqual([]);
});

/** Requests with this method are not answered until one of the returned functions is called. */
const holdBack = (held: string) => {
  const failing: Array<() => void> = [];
  const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
  vi.mocked(apiClient.request).mockImplementation(((path: string, options: any) => options?.method !== held ? cloud(path, options)
    : new Promise((_resolve, reject) => { failing.push(() => reject(new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false))); })) as any);
  return { failing, release: () => { vi.mocked(apiClient.request).mockImplementation(cloud); } };
};

it('a new name is kept when the file is deleted and added again while the name is still being sent in vain', async () => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  offline = false;
  const { failing, release } = holdBack('PATCH');
  const sending = syncQueue.processQueue();
  await vi.waitFor(() => expect(failing).toHaveLength(1));
  data.setOnlineStatus(false);
  await mediaService.delete('m1');
  await upload('photo', 'again');
  failing[0]();
  await sending;
  release();
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  await sync();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
  expect(await names()).toEqual(['renamed']);
});

it.each([
  ['first', [0, 1]],
  ['last', [1, 0]],
] as const)('a new name is kept when the file is deleted twice, the first request fails %s, and it is added again', async (_order, order) => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  offline = false;
  const { failing, release } = holdBack('DELETE');
  const deletedAt = Date.now();
  const deleting = [mediaService.delete('m1')];
  await vi.waitFor(() => expect(failing).toHaveLength(1));
  pass(1000);
  deleting.push(mediaService.delete('m1'));
  await vi.waitFor(() => expect(failing).toHaveLength(2));
  for (const index of order) { failing[index](); await deleting[index]; }
  release();
  expect((await waiting()).map(({ operationType, payload }) => [operationType, payload.entry?.name, payload.unsent])).toEqual([['delete', 'renamed', ['name']]]);
  expect((await waiting())[0].payload.deletedAt).toBeLessThan(deletedAt + 1000); // the time of the first one
  await upload('photo', 'again');
  await syncQueue.processQueue();
  await sync();
  expect([...entries.keys()]).toEqual(['m1']);
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
  expect(await names()).toEqual(['renamed']);
});

it('a new name is kept when the file is deleted again while its waiting deletion is sent in vain, and added again', async () => {
  await upload('photo', 'm1');
  await sync();
  offline = true;
  await mediaService.update('m1', { name: 'renamed' });
  await mediaService.delete('m1');
  offline = false;
  const { failing, release } = holdBack('DELETE');
  const sending = syncQueue.processQueue();
  await vi.waitFor(() => expect(failing).toHaveLength(1));
  data.setOnlineStatus(false);
  await mediaService.delete('m1');
  failing[0]();
  await sending;
  release();
  await upload('photo', 'again');
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  await sync();
  expect(requests.filter(request => request.startsWith('DELETE'))).toEqual([]);
  expect([...entries.keys()]).toEqual(['m1']);
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
});

it('a deletion that waited is sent although the cloud does not list the entry', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await on('A');
  await mediaService.delete('m1');
  pass(60_000);
  files.set('https://files/photo', serverTime); // the browser was closed before the entry was saved
  await on('B'); // still lists the file
  pass(60_000);
  offline = true;
  await mediaService.delete('m1');
  offline = false;
  await syncQueue.processQueue();
  expect(files.has('https://files/photo')).toBe(false);
  expect(await waiting()).toEqual([]);
});

it('a second deletion that waits does not delete what the other device uploaded after the first one', async () => {
  await upload('photo', 'm1');
  await sync();
  await on('B');
  await sync();
  await on('A');
  let answerFirst: (() => void) | undefined;
  const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
  vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => {
    const result = await cloud(path, options);
    await new Promise<void>(resolve => { answerFirst = resolve; });
    return result;
  }) as any);
  const deleting = mediaService.delete('m1');
  await vi.waitFor(() => expect(answerFirst).toBeDefined());
  await on('B');
  pass(1000);
  await upload('photo', 'again');
  await on('A');
  data.setOnlineStatus(false);
  pass(1000);
  await mediaService.delete('m1');
  answerFirst!();
  await deleting;
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  expect(await waiting()).toEqual([]);
  expect(entries.get('m1').deleted).toBe(false);
  await sync();
  expect(await names()).toEqual(['photo']);
});

it('the changes that all waiting deletions of a file replaced are kept when it is added again', async () => {
  await upload('photo', 'm1');
  await sync();
  const entry = { ...(await db.media.get('m1'))!, name: 'renamed', description: 'text' };
  await db.media.delete('m1');
  for (const [index, field] of ['name', 'description'].entries()) {
    await db.syncQueue.add({
      id: field, operationType: 'delete', entityType: 'media', entityId: 'm1', timestamp: index + 1, retryCount: 0, account: currentAccount(),
      payload: { id: 'm1', deletedAt: index + 1, entry, unsent: [field] },
    } as any);
  }
  Object.assign(syncQueue as any, { queue: [], loaded: new WeakSet() });
  await upload('photo', 'again');
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', description: 'text' });
  expect(await waiting()).toEqual([]);
});

it('a new name that is still being sent at once is kept when the file is deleted and added again before that fails', async () => {
  await upload('photo', 'm1');
  await sync();
  const { failing, release } = holdBack('PATCH');
  const renaming = mediaService.update('m1', { name: 'renamed' });
  await vi.waitFor(() => expect(failing).toHaveLength(1));
  data.setOnlineStatus(false);
  await mediaService.delete('m1');
  await upload('photo', 'again');
  failing[0]();
  await renaming;
  release();
  data.setOnlineStatus(true);
  await syncQueue.processQueue();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', deleted: false });
});

it.each(['at once', 'from the queue'])('a file that only this device lists is in the cloud library as soon as it is uploaded again, sent %s', async way => {
  await upload('photo', 'm1');
  await mediaService.update('m1', { name: 'renamed', tags: ['t'] });
  entries.clear(); // the cloud has never had it
  offline = way === 'from the queue';
  await upload('photo', 'again');
  offline = false;
  await syncQueue.processQueue();
  expect(entries.get('m1')).toMatchObject({ name: 'renamed', tags: ['t'], url: 'https://files/photo', type: 'image', deleted: false });
  expect([...entries.keys()]).toEqual(['m1']);
  expect(await waiting()).toEqual([]);
});

it.each(['at once', 'from the queue'])('a file that the other device deletes right after the upload stays deleted, sent %s', async way => {
  await upload('photo', 'm1');
  await sync();
  const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
  const deleteElsewhere = () => { pass(1000); remove('m1', null); };
  if (way === 'at once') {
    vi.mocked(apiClient.request).mockImplementationOnce((async (...args: [string, any]) => { deleteElsewhere(); return cloud(...args); }) as any);
    await upload('photo', 'again');
  } else {
    offline = true;
    await upload('photo', 'again');
    offline = false;
    deleteElsewhere();
    await syncQueue.processQueue();
  }
  expect(entries.get('m1').deleted).toBe(true);
  expect(await waiting()).toEqual([]);
  await sync();
  expect(await names()).toEqual([]);
});

describe('a change of an uploaded file that the cloud does not take', () => {
  /** Uploads a listed file again, and answers the change with `status`. */
  const uploadAgain = async (status: number, meanwhile = () => {}) => {
    await upload('photo', 'm1');
    entries.clear();
    requests = [];
    const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (options?.method !== 'PATCH') return cloud(path, options);
      meanwhile();
      throw new APIError('Refused', status, status, null, false);
    }) as any);
    await upload('photo', 'again').catch(() => undefined);
    return requests.filter(request => request.startsWith('POST'));
  };

  it('is sent as a new entry only if the cloud does not list it', async () => {
    expect(await uploadAgain(404)).toEqual(['POST /user/media']);
  });

  it.each([400, 402, 409, 500])('is not sent as a new entry after an answer %i', async status => {
    expect(await uploadAgain(status)).toEqual([]);
  });

  it('is not sent as a new entry after another sign-in', async () => {
    expect(await uploadAgain(404, () => { userId = 2; })).toEqual([]);
  });
});

describe('two uploads of one file at the same time', () => {
  const isListedOnce = async () => {
    expect(await names()).toEqual(['photo']);
    expect([...entries.keys()]).toEqual([(await db.media.toArray())[0].id]);
    await sync();
    expect(await names()).toEqual(['photo']);
  };

  it('make one entry', async () => {
    const [first, second] = await Promise.all([upload('photo', 'm1'), upload('photo', 'm2')]);
    expect(second.id).toBe(first.id);
    await isListedOnce();
  });

  it('tell the second window that the file is listed already', async () => {
    const cloud = vi.mocked(apiClient.request).getMockImplementation()!;
    vi.mocked(apiClient.request).mockImplementation((async (path: string, options: any) => {
      if (path.includes('/media')) return cloud(path, options);
      files.set('https://files/photo', serverTime);
      return { code: 0, data: { id: 27, fileUrl: 'https://files/photo' } };
    }) as any);
    const photo = { name: 'photo', type: 'image/png', data: btoa('photo'), checksum: 'photo' };
    const [first] = await uploadAndStoreMedia([photo]);
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValueOnce(null); // the second window looked before
    const [second] = await uploadAndStoreMedia([photo]);
    expect([first.isDuplicate, second.isDuplicate]).toEqual([false, true]);
    expect(second.file.id).toBe(first.file.id);
    await isListedOnce();
  });

  it.each([
    ['content', { url: 'https://files/older' }],
    ['link', { checksum: undefined }],
  ])('make one entry when another window saves it in between, with the same %s', async (_same, first) => {
    await upload('photo', 'm1');
    await db.media.update('m1', first as any);
    vi.spyOn(mediaService, 'findByChecksum').mockResolvedValueOnce(null); // this window looked before
    expect((await upload('photo', 'm2')).id).toBe('m1');
    expect(requests.filter(request => request.startsWith('POST'))).toEqual(['POST /user/media']); // the second one only changes it
    expect((await db.media.get('m1'))!.url).toBe('https://files/photo');
    await isListedOnce();
  });
});
