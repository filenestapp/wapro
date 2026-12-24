import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
import { hybridDataProvider as data } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { mediaService, storeMediaInLibrary } from '../../src/services/mediaService';
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager';
import { getModuleByKey, resetModuleSyncTime } from '../../src/services/syncTimeManager';
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database';

/** The part of the server that these tests need, with its own clock. */
let entries: Map<string, any>;
let files: Set<string>;
let serverTime: number;
let requests: string[];
let offline: boolean;

const save = (id: string, change: any) => {
  const stored = entries.get(id);
  if (stored?.deleted && !files.has(change.url ?? stored.url)) throw new APIError('Not found', 404, 404, null, false);
  const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
  entries.set(id, { ...stored, ...given, id, deleted: false, version: Math.max((stored?.version ?? 0) + 1, change.version ?? 1), savedAt: serverTime });
};
const remove = (id: string) => {
  const { url } = entries.get(id);
  files.delete(url);
  for (const entry of entries.values()) {
    if (entry.url === url && !entry.deleted) Object.assign(entry, { deleted: true, version: entry.version + 1, savedAt: serverTime });
  }
};
const answer = (path: string, method: string, body: any) => {
  const id = decodeURIComponent(path.split('/')[3] ?? '');
  if (path.startsWith('/user/sync/media-tags')) return { tags: [] };
  if (path.startsWith('/user/sync/media')) {
    if (method === 'GET') {
      const since = new URLSearchParams(path.split('?')[1]).get('since');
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
  if (method === 'PATCH') { save(id, body); return { data: body }; }
  if (method === 'DELETE') { if (!entries.get(id).deleted) remove(id); return {}; }
  return { data: entries.get(id) };
};

/** Each device has its own database. */
const on = async (device: 'A' | 'B') => {
  await vi.waitFor(() => expect((syncQueue as any).processing).toBeFalsy());
  await initializeDatabase(device === 'A' ? '15550000101@c.us' : '15550000102@c.us', { skipDefaults: true });
};
const sync = async () => {
  serverTime += 10 * 60_000;
  expect((await mediaSyncManager.performSync()).status).toBe('succeeded');
};
const names = async () => (await db.media.toArray()).map(({ name }) => name).sort();
/** Uploads a file, as the media library or the sync of a chat does. */
const upload = (content: string, id: string, name = content) => {
  files.add(`https://files/${content}`);
  return storeMediaInLibrary({
    id, name, originalName: name, type: 'image', size: 4, url: `https://files/${content}`, mimeType: 'image/png', localPath: '',
    tags: [], description: '', usedCount: 0, createdAt: new Date(), updatedAt: new Date(), version: 1, checksum: content,
  } as any);
};

beforeEach(async () => {
  entries = new Map(); files = new Set(); requests = []; offline = false;
  serverTime = Date.parse('2026-06-01T00:00:00Z');
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: 1, isOnline: true, userAuth: { tenant: { id: 10 } } }) as any);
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
    await upload('photo', 'm2');
    await syncQueue.processQueue();
    await sync();
    expect(requests.filter(request => request.startsWith('DELETE'))).toEqual([]);
    expect(await names()).toEqual(['photo']);
    expect(files.has('https://files/photo')).toBe(true);
    // Both devices still delete it together with its other entry.
    await mediaService.delete('m2');
    await on('B');
    await sync();
    expect(await names()).toEqual([]);
  });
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
  vi.useFakeTimers({ toFake: ['Date'] });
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
