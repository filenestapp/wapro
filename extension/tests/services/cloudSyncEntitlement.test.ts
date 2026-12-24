import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ turnedOn: true as boolean | null }));

vi.mock('../../src/utils/database', () => {
  const db = {
    syncQueue: { add: vi.fn(async () => 'id'), delete: vi.fn(), update: vi.fn(), clear: vi.fn() },
  };
  return {
  db,
  getCurrentDatabase: () => db,
  dbUtils: { getSetting: vi.fn(async () => mocks.turnedOn) },
  };
});
vi.mock('../../src/services/currentAccount', () => ({ currentUser: () => '3', currentAccount: () => '7:3' }));
vi.mock('../../src/services/appStartupManager', () => ({ appStartupManager: { triggerSync: vi.fn() } }));
vi.mock('../../src/services/dataProviders/localProvider', () => ({
  localDataProvider: {
    todos: { create: vi.fn(async (todo) => todo), delete: vi.fn() },
    plugins: { delete: vi.fn() },
  },
}));
vi.mock('../../src/services/sync/todoSyncManager', () => ({
  todoSyncManager: { upload: vi.fn(async () => undefined), sendDeletion: vi.fn(async () => undefined), syncSoon: vi.fn(), retryNow: vi.fn(), cancelRetry: vi.fn() },
}));
vi.mock('../../src/services/dataProviders/remoteProvider', () => ({
  remoteDataProvider: {
    plugins: { delete: vi.fn(async () => undefined) },
    chatMessages: { syncToCloud: vi.fn(async () => undefined) },
  },
}));

import { authService } from '../../src/services/authService';
import { APIError } from '../../src/services/apiClient';
import { PLAN_READ_WAIT_MS, SUBSCRIPTION_STORAGE_KEY, billingService, planAllowsCloudSync, rereadPlan } from '../../src/services/billingService';
import { isCloudSyncEnabled, isCloudSyncTurnedOn } from '../../src/services/syncTimeManager';
import { HybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { localDataProvider } from '../../src/services/dataProviders/localProvider';
import { remoteDataProvider } from '../../src/services/dataProviders/remoteProvider';
import { todoSyncManager } from '../../src/services/sync/todoSyncManager';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';

const plan = (cloudSync: boolean, tenantId = 7) =>
  localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ tenantId, features: { cloud_sync: cloudSync } }));

describe('cloud sync follows the plan', () => {
  const provider = new HybridDataProvider();

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user: { id: 3 }, tenant: { id: 7 } }));
    mocks.turnedOn = true;
    await syncQueue.clearQueue();
    vi.clearAllMocks();
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  });

  it('runs only when it is turned on and the plan includes it', async () => {
    plan(true);
    expect(await isCloudSyncEnabled()).toBe(true);
    plan(false);
    expect(await isCloudSyncEnabled()).toBe(false);
    expect(await isCloudSyncTurnedOn()).toBe(true);
    plan(true);
    mocks.turnedOn = null;
    expect(await isCloudSyncEnabled()).toBe(false);
  });

  it('leaves the decision to the server without a snapshot of this workspace', () => {
    expect(planAllowsCloudSync()).toBe(true);
    plan(false, 8);
    expect(planAllowsCloudSync()).toBe(true);
  });

  it('keeps a change local when the plan has no cloud sync', async () => {
    plan(false);
    await provider.todos.create({ id: 't1' } as any);
    expect(localDataProvider.todos.create).toHaveBeenCalledTimes(1);
    expect(todoSyncManager.upload).not.toHaveBeenCalled();
    expect(syncQueue.getQueueSize()).toBe(0);

    plan(true);
    await provider.todos.create({ id: 't2' } as any);
    expect(todoSyncManager.upload).toHaveBeenCalledTimes(1);
  });

  it('still removes cloud copies, except on the plugin routes', async () => {
    plan(false);
    await provider.todos.delete('t1' as any);
    await provider.plugins.delete('p1' as any);
    expect(todoSyncManager.sendDeletion).toHaveBeenCalledTimes(1);
    expect(localDataProvider.plugins.delete).toHaveBeenCalledTimes(1);
    expect(remoteDataProvider.plugins.delete).not.toHaveBeenCalled();
  });

  it('drops queued uploads and sends queued deletions once the plan has ended', async () => {
    const upload = vi.fn(async () => undefined);
    const removal = vi.fn(async () => undefined);
    const item = { entityType: 'todo', timestamp: 1 };
    await syncQueue.addToQueue({ ...item, id: 'q1', operation: upload, operationType: 'update' });
    await syncQueue.addToQueue({ ...item, id: 'q2', operation: removal, operationType: 'delete' });

    plan(false);
    await syncQueue.processQueue();

    expect(upload).not.toHaveBeenCalled();
    expect(removal).toHaveBeenCalledTimes(1);
    expect(syncQueue.getQueueSize()).toBe(0);
  });

  it('rereads the plan after a refusal and does not try again', async () => {
    // The trial ended a moment ago, so the snapshot still includes cloud sync.
    plan(true);
    const reread = vi.spyOn(billingService, 'getSubscription').mockImplementation(async () => { plan(false); return null; });
    const refusal = () => new APIError('upgrade', 402, 'UPGRADE_REQUIRED', { feature: 'cloud_sync' }, false);
    vi.mocked(todoSyncManager.upload).mockRejectedValueOnce(refusal());

    await provider.todos.create({ id: 't1' } as any);
    await provider.todos.create({ id: 't2' } as any);

    expect(localDataProvider.todos.create).toHaveBeenCalledTimes(2);
    expect(todoSyncManager.upload).toHaveBeenCalledTimes(1);
    expect(reread).toHaveBeenCalledTimes(1);
    expect(syncQueue.getQueueSize()).toBe(0);

    plan(true);
    const first = vi.fn().mockRejectedValue(refusal());
    const second = vi.fn();
    const item = { entityType: 'todo', operationType: 'update', timestamp: 1 };
    await syncQueue.addToQueue({ ...item, id: 'q1', operation: first });
    await syncQueue.addToQueue({ ...item, id: 'q2', operation: second });
    await syncQueue.processQueue();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(syncQueue.getQueueSize()).toBe(0);
  });

  it('syncs a to-do later after any other failure, without a queue entry', async () => {
    plan(true);
    vi.mocked(todoSyncManager.upload).mockRejectedValueOnce(new APIError('down', 503, 503, undefined, false));
    await provider.todos.create({ id: 't1' } as any);
    expect(todoSyncManager.syncSoon).toHaveBeenCalledTimes(1);
    expect(syncQueue.getQueueSize()).toBe(0);
  });

  it('leaves missed chat messages to the chat sync', async () => {
    plan(true);
    const send = vi.mocked(remoteDataProvider.chatMessages.syncToCloud);
    send.mockRejectedValueOnce(new APIError('down', 503, 503, undefined, false));
    await provider.chatMessages.syncToCloud({ id: 'm1' } as any);
    provider.setOnlineStatus(false);
    await provider.chatMessages.syncToCloud({ id: 'm2' } as any);
    provider.setOnlineStatus(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(1);
    expect(syncQueue.getQueueSize()).toBe(0);
  });

  it('keeps queued uploads while the account email is unverified', async () => {
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ tenantId: 7, features: {}, emailVerificationRequired: true }));
    const upload = vi.fn();
    await syncQueue.addToQueue({ id: 'q1', operation: upload, operationType: 'update', entityType: 'todo', timestamp: 1 });
    await syncQueue.processQueue();
    expect(upload).not.toHaveBeenCalled();
    expect(syncQueue.getQueueSize()).toBe(1);
  });

  describe('reading the plan again', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.mocked(billingService.getSubscription).mockRestore();
    });

    it('stops waiting for a stalled answer, which still counts when it arrives', async () => {
      vi.useFakeTimers();
      plan(true);
      let answer = () => {};
      vi.spyOn(billingService, 'getSubscription').mockImplementation(() => new Promise((resolve) => {
        answer = () => { plan(false); resolve(null); };
      }));
      const done = vi.fn();
      const reading = rereadPlan().then(done);

      await vi.advanceTimersByTimeAsync(PLAN_READ_WAIT_MS - 1);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await reading;
      expect(planAllowsCloudSync()).toBe(true);

      answer();
      expect(planAllowsCloudSync()).toBe(false);
    });

    it('goes on at once after an answer or a failure and leaves no timer', async () => {
      vi.useFakeTimers();
      const read = vi.spyOn(billingService, 'getSubscription').mockResolvedValueOnce(null);
      await rereadPlan();
      read.mockRejectedValueOnce(new Error('offline'));
      await rereadPlan();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
