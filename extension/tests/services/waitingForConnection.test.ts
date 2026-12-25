import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, apiClient } from '../../src/services/apiClient';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { setOpenNumber } from '../../src/services/auth/sessionStore';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { integrationErrorText } from '../../src/services/integrationService';
import { assertMayUpload, mayUploadFiles } from '../../src/services/mediaService';
import { isCloudSyncEnabled } from '../../src/services/syncTimeManager';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { todoSyncManager } from '../../src/services/sync/todoSyncManager';
import { websocketService } from '../../src/services/websocketService';
import { closeAllDatabases, db, getCurrentDatabase, initializeDatabase } from '../../src/utils/database';
import { uploadRefusalText } from '../../src/utils/uploadErrors';

const seat = { id: '15550000007@c.us', name: 'One' } as any;
const answer = {
  token: 'fixture', user: { id: 4, externalId: seat.id }, tenant: { id: 7 }, permissions: {},
  subscription: { tenantId: 7, planCode: 'business', status: 'active', features: { cloud_sync: true } },
};
/** The requests that change something in the cloud. */
let sent: string[];

const signIn = () => authService.login({ email: 'ana@example.com', password: 'fixture' });
const connect = () => authService.bindWhatsApp(seat);
const addPlugin = () => hybridDataProvider.plugins.create({ id: 'x1', name: 'One', actionId: 'act-1', scope: 'all', position: 'below-name' } as any);

beforeEach(async () => {
  sent = [];
  setOpenNumber(seat.id);
  await initializeDatabase(seat.id, { skipDefaults: true });
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
  hybridDataProvider.setOnlineStatus(true);
  hybridDataProvider.setSyncEnabled(true);
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any);
  vi.stubGlobal('fetch', async (url: string, { method = 'GET' }: RequestInit = {}) => {
    const { pathname } = new URL(url);
    if (pathname.includes('/auth/')) return Response.json({ code: 0, data: answer });
    if (method !== 'GET') sent.push(`${method} ${pathname}`);
    else if (/\/user\/plugins\//.test(pathname)) return Response.json({ code: 404 }, { status: 404 });
    return Response.json({ code: 0, data: {} });
  });
});
afterEach(async () => {
  authService.logout();
  setOpenNumber(null);
  authService.cleanup();
  todoSyncManager.cancelRetry();
  cacheSubscriptionSnapshot(null);
  await syncQueue.clearQueue();
  await Promise.all([db.plugins.clear(), db.settings.clear(), db.todos.clear()]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => closeAllDatabases());

describe('while the account is not connected to the number', () => {
  it('waits with changes and sends them once afterwards', async () => {
    await signIn();
    await addPlugin();
    await syncQueue.processQueue();
    expect(sent).toEqual([]);
    // Waiting is no failed try.
    expect((syncQueue as any).queue).toMatchObject([{ retryCount: 0 }]);
    await connect();
    await syncQueue.processQueue();
    expect(sent).toHaveLength(1);
    expect(syncQueue.getQueueSize()).toBe(0);
  });

  it('sends nothing after it was connected before and has to be asked about again', async () => {
    await signIn();
    await connect();
    expect(await isCloudSyncEnabled()).toBe(true);
    authService.keepSessionOffline(seat.id);
    expect(await isCloudSyncEnabled()).toBe(false);
    expect(await mayUploadFiles()).toBe(false);
    await addPlugin();
    await syncQueue.processQueue();
    expect(sent).toEqual([]);
  });

  it('waits after a start until the saved account is connected', async () => {
    await signIn();
    await connect();
    expect(authService.restoreSession(seat.id)).toBe(true);
    expect(await isCloudSyncEnabled()).toBe(false);
    await connect();
    expect(await isCloudSyncEnabled()).toBe(true);
  });

  it('marks a to-do for the next sync', async () => {
    await signIn();
    const later = vi.spyOn(todoSyncManager, 'syncSoon').mockImplementation(() => {});
    const upload = vi.spyOn(todoSyncManager, 'upload').mockResolvedValue(undefined as any);
    await hybridDataProvider.todos.bulkUpsert([{ id: 't1', title: 'One', completed: false }]);
    expect(upload).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalled();
  });

  it.each(['/user/contacts', '/user/sync/chat-messages', '/user/campaigns/c1', '/upload', '/events/msg-ack-change', '/sync/x/upload', '/integrations/connections'])(
    'holds back a request to %s that did not wait', async (path) => {
      await signIn();
      await expect(apiClient.request(path, { method: 'post' as any, body: {} })).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
      expect(sent).toEqual([]);
      await connect();
      await apiClient.request(path, { method: 'POST', body: {} });
      expect(sent).toHaveLength(1);
    });

  it('starts without waiting for a visitor', async () => {
    vi.resetModules();
    const fresh = await import('../../src/services/authService');
    expect(fresh.authService.isNumberConfirmed()).toBe(true);
  });

  it.each(['the live connection', 'a new token'])('waits with a change also with %s', async (way) => {
    await signIn();
    await connect();
    if (way === 'a new token') {
      apiClient.setTokenExpiresAt(1);
      apiClient.setRefreshToken('refresh-fixture');
      vi.spyOn(apiClient as any, 'refreshTokenIfNeeded').mockImplementation(async () => { authService.keepSessionOffline(seat.id); });
    } else {
      vi.spyOn(websocketService, 'isConnected').mockReturnValue(true);
      vi.spyOn(websocketService, 'request').mockImplementation(async () => {
        authService.keepSessionOffline(seat.id);
        throw new Error('WebSocket disconnected');
      });
    }
    await expect(apiClient.request('/user/contacts/c1', { method: 'PUT', body: {} })).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    expect(sent).toEqual([]);
  });

  it('waits with a change when a token and the live connection are there', async () => {
    await signIn();
    await connect();
    apiClient.setTokenExpiresAt(1);
    apiClient.setRefreshToken('refresh-fixture');
    vi.spyOn(apiClient as any, 'refreshTokenIfNeeded').mockImplementation(async () => { authService.keepSessionOffline(seat.id); });
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(true);
    const live = vi.spyOn(websocketService, 'request').mockResolvedValue({ data: { code: 0 } } as any);
    await expect(apiClient.request('/user/contacts/c1', { method: 'PUT', body: {} })).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    expect(live).not.toHaveBeenCalled();
  });

  it('counts no failed try for what is still in the queue', async () => {
    await signIn();
    await connect();
    const operation = vi.fn(async () => { throw new Error('not reached'); });
    const first = vi.fn(async () => { authService.keepSessionOffline(seat.id); throw new Error('stopped'); });
    hybridDataProvider.setOnlineStatus(false);
    for (const [id, run] of [['q1', first], ['q2', operation]] as const) {
      await syncQueue.addToQueue({
        id, database: getCurrentDatabase(), operation: run, operationType: 'create', entityType: 'plugin', entityId: id, timestamp: syncQueue.nextTimestamp(),
      } as any, { id });
    }
    await syncQueue.processQueue();
    expect(first).toHaveBeenCalledOnce();
    expect(operation).not.toHaveBeenCalled();
    expect((syncQueue as any).queue).toMatchObject([{ retryCount: 0 }, { retryCount: 0 }]);
  });

  it('says why a file has to wait', async () => {
    await signIn();
    await expect(assertMayUpload()).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    await connect();
    await expect(assertMayUpload()).resolves.toBeUndefined();
    await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any);
    await expect(assertMayUpload()).rejects.toMatchObject({ code: 'CLOUD_SYNC_OFF' });
    const t = (key: string) => key;
    expect(uploadRefusalText(t, 'NUMBER_NOT_CONFIRMED')).toBe('numberNotConnected');
    expect(integrationErrorText(new APIError('', 0, 'NUMBER_NOT_CONFIRMED'), t)).toBe('numberNotConnected');
  });

  it('asks the cloud neither for a contact nor for a deletion', async () => {
    await signIn();
    const refresh = vi.spyOn(contactSyncManager, 'syncContact').mockResolvedValue(undefined as any);
    const deletion = vi.spyOn(todoSyncManager, 'sendDeletion').mockResolvedValue(undefined as any);
    await db.todos.put({ id: 't1', title: 'One', completed: false } as any);
    await hybridDataProvider.contacts.refresh('c1');
    await hybridDataProvider.todos.delete('t1');
    expect(refresh).not.toHaveBeenCalled();
    expect(deletion).not.toHaveBeenCalled();
    await connect();
    await hybridDataProvider.contacts.refresh('c1');
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('neither asks for the shared content nor applies it', async () => {
    const manager = appStartupManager as any;
    const before = manager.state;
    manager.state = { ...before, authStatus: 'online', networkStatus: 'online' };
    const apply = vi.spyOn(manager, 'applyPublicConfig').mockResolvedValue(undefined);
    try {
      await signIn();
      const request = vi.spyOn(apiClient, 'request');
      expect(await manager.readPublicConfig(true)).toBe(false);
      expect(request).not.toHaveBeenCalled();
      await connect();
      request.mockImplementationOnce(async () => { authService.keepSessionOffline(seat.id); return { code: 0, data: { enabled: true } }; });
      expect(await manager.readPublicConfig(true)).toBe(false);
      expect(apply).not.toHaveBeenCalled();
    } finally {
      manager.state = before;
    }
  });

  it('only manages the account: it neither reads nor uses AI', async () => {
    await signIn();
    sent.length = 0;
    await expect(apiClient.request('/user/storage')).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    await expect(apiClient.request('/user/ai/translator', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
    await apiClient.request('/billing/portal-session', { method: 'POST', body: {} });
    expect(sent.map((request) => request.split('/').at(-1))).toEqual(['portal-session']);
  });

  it('opens no live connection yet', async () => {
    const ended = vi.spyOn(websocketService, 'disconnect');
    await signIn();
    expect(ended).toHaveBeenCalled();
    expect(websocketService.connect).not.toHaveBeenCalled();
    await connect();
    expect(websocketService.connect).toHaveBeenCalledOnce();
  });

  it('works for a visitor as before, also after a sign-out', async () => {
    await signIn();
    authService.logout();
    expect(await mayUploadFiles()).toBe(true);
    await apiClient.request('/upload', { method: 'POST', body: {} });
    expect(sent).toHaveLength(1);
  });
});
