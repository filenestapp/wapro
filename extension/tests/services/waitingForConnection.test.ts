import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { mayUploadFiles } from '../../src/services/mediaService';
import { isCloudSyncEnabled } from '../../src/services/syncTimeManager';
import { todoSyncManager } from '../../src/services/sync/todoSyncManager';
import { websocketService } from '../../src/services/websocketService';
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database';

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

  it.each(['/user/contacts', '/user/sync/chat-messages', '/user/campaigns/c1', '/upload', '/events/msg-ack-change', '/sync/x/upload'])(
    'holds back a request to %s that did not wait', async (path) => {
      await signIn();
      await expect(apiClient.request(path, { method: 'post' as any, body: {} })).rejects.toMatchObject({ code: 'NUMBER_NOT_CONFIRMED' });
      expect(sent).toEqual([]);
      await connect();
      await apiClient.request(path, { method: 'POST', body: {} });
      expect(sent).toHaveLength(1);
    });

  it('still reads, uses AI and manages the account', async () => {
    await signIn();
    await apiClient.request('/user/storage');
    await apiClient.request('/user/ai/translator', { method: 'POST', body: {} });
    await apiClient.request('/billing/portal-session', { method: 'POST', body: {} });
    expect(sent.map((request) => request.split('/').at(-1))).toEqual(['translator', 'portal-session']);
  });

  it('opens no live connection', async () => {
    await signIn();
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
