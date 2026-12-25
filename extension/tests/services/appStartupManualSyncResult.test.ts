import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isCloudSyncEnabled: vi.fn(),
  isCloudSyncTurnedOn: vi.fn(),
  syncUserSettings: vi.fn(),
}));

vi.mock('../../src/services/syncTimeManager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/syncTimeManager')>();
  return {
    ...actual,
    isCloudSyncEnabled: mocks.isCloudSyncEnabled,
    isCloudSyncTurnedOn: mocks.isCloudSyncTurnedOn,
  };
});

vi.mock('../../src/services/sync/settingsSyncManager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/sync/settingsSyncManager')>();
  return {
    ...actual,
    syncUserSettings: mocks.syncUserSettings,
  };
});

import { apiClient } from '../../src/services/apiClient';
import { SHARED_CONTENT_EVENT, appStartupManager, type SyncModuleKey } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { PLAN_READ_WAIT_MS, billingService } from '../../src/services/billingService';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { contactSyncManager } from '../../src/services/sync/contactSyncManager';
import { messageSyncManager } from '../../src/services/sync/messageSyncManager';
import { todoSyncManager } from '../../src/services/sync/todoSyncManager';
import { knowledgeSyncManager } from '../../src/services/sync/knowledgeSyncManager';
import { campaignSyncManager } from '../../src/services/sync/campaignSyncManager';
import { timeBasedReplySyncManager } from '../../src/services/sync/timeBasedReplySyncManager';
import { actionSyncManager } from '../../src/services/sync/actionSyncManager';
import { customTagSyncManager } from '../../src/services/sync/customTagSyncManager';
import { aiPromptSyncManager } from '../../src/services/sync/aiPromptSyncManager';
import { aiAnalysisReportSyncManager } from '../../src/services/sync/aiAnalysisReportSyncManager';
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager';
import { pluginSyncManager } from '../../src/services/sync/pluginSyncManager';
import { setConnection } from '../../src/services/access';
import { tagLinks } from '../../src/services/tagLinks';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { closeAllDatabases, initializeDatabase } from '../../src/utils/database';

const manager = appStartupManager as any;

const ALL_MODULES: SyncModuleKey[] = [
  'contacts',
  'messages',
  'todos',
  'knowledge',
  'campaigns',
  'timeBasedReplies',
  'actions',
  'customTags',
  'aiPrompts',
  'aiAnalysisReports',
  'media',
  'chatList',
  'callLogs',
  'plugins',
  'settings',
];

function stubAllModuleSyncs(status: 'succeeded' | 'failed' | 'skipped' = 'succeeded') {
  const result = { status };
  const spies = {
    contacts: vi.spyOn(contactSyncManager, 'syncAll').mockResolvedValue(result),
    messages: vi.spyOn(messageSyncManager, 'syncAll').mockResolvedValue(result),
    todos: vi.spyOn(todoSyncManager, 'syncAll').mockResolvedValue(result),
    knowledge: vi.spyOn(knowledgeSyncManager, 'syncAll').mockResolvedValue(result),
    campaigns: vi.spyOn(campaignSyncManager, 'syncAll').mockResolvedValue({
      status,
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      errors: status === 'failed' ? ['campaign error'] : [],
    }),
    timeBasedReplies: vi.spyOn(timeBasedReplySyncManager, 'syncAll').mockResolvedValue({
      status,
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      errors: status === 'failed' ? ['reply error'] : [],
    }),
    actions: vi.spyOn(actionSyncManager, 'syncAll').mockResolvedValue(result),
    customTags: vi.spyOn(customTagSyncManager, 'syncAll').mockResolvedValue(result),
    aiPrompts: vi.spyOn(aiPromptSyncManager, 'syncAll').mockResolvedValue(result),
    aiAnalysisReports: vi.spyOn(aiAnalysisReportSyncManager, 'syncAll').mockResolvedValue(result),
    media: vi.spyOn(mediaSyncManager, 'syncAll').mockResolvedValue(result),
    chatList: vi.spyOn(chatListSyncManager, 'syncAll').mockResolvedValue(result),
    callLogs: vi.spyOn(callLogSyncManager, 'syncRecentFromDevice').mockResolvedValue(result),
    plugins: vi.spyOn(pluginSyncManager, 'syncAll').mockResolvedValue(result),
    settings: mocks.syncUserSettings.mockImplementation(async () => {
      if (status === 'failed') {
        throw new Error('settings failed');
      }
      return { status, uploaded: 0, downloaded: 0, conflicts: 0 };
    }),
  };
  return spies;
}

describe('appStartupManager manual and automatic sync results', () => {
  let authenticated = true;
  let sessionGeneration = 1;

  beforeEach(() => {
    authenticated = true;
    sessionGeneration = 1;
    vi.clearAllMocks();
    manager.cleanupStartupListeners();
    manager.state = {
      isInitialized: true,
      authStatus: 'online',
      syncStatus: 'idle',
      permissionsStatus: 'active',
      networkStatus: 'online',
    };
    mocks.isCloudSyncEnabled.mockResolvedValue(true);
    mocks.isCloudSyncTurnedOn.mockResolvedValue(true);
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => authenticated);
    vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => sessionGeneration);
    vi.spyOn(chatListSyncManager, 'startInterval').mockImplementation(() => {});
    vi.spyOn(chatListSyncManager, 'stopInterval').mockImplementation(() => {});
    vi.spyOn(callLogSyncManager, 'startInterval').mockImplementation(() => {});
    vi.spyOn(callLogSyncManager, 'stopInterval').mockImplementation(() => {});
    vi.spyOn(callLogSyncManager, 'setDeviceLogFetcher').mockImplementation(() => {});
  });

  afterEach(() => {
    manager.cleanupStartupListeners();
    vi.restoreAllMocks();
  });

  it('reports all succeeded when every module succeeds and keeps triggerSync returning true', async () => {
    const spies = stubAllModuleSyncs('succeeded');

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('succeeded');
    expect(result.failedModules).toEqual([]);
    expect(result.skippedModules).toEqual([]);
    expect(result.succeededModules).toEqual(ALL_MODULES);
    expect(ALL_MODULES).toHaveLength(15);
    for (const moduleKey of ALL_MODULES) {
      expect(spies[moduleKey], `${moduleKey} sync should be called once`).toHaveBeenCalledTimes(1);
    }
    expect(appStartupManager.getState().syncStatus).toBe('completed');
    expect(chatListSyncManager.startInterval).toHaveBeenCalledTimes(1);
    expect(callLogSyncManager.startInterval).toHaveBeenCalledTimes(1);

    await expect(appStartupManager.triggerSync()).resolves.toBe(true);
  });

  describe('before tags are compared with WhatsApp', () => {
    beforeEach(async () => { await initializeDatabase('tags-cloud', { skipDefaults: true }); });
    // Not after each: the queue can still be reading.
    afterAll(() => closeAllDatabases());
    const start = async () => {
      const spy = vi.spyOn(tagLinks, 'start').mockImplementation(() => {});
      await manager.handleOnlineInitialization();
      return spy.mock.calls.at(-1)![0];
    };
    const order = (spies: ReturnType<typeof stubAllModuleSyncs>) =>
      (['customTags', 'settings', 'contacts'] as const).map(key => spies[key].mock.invocationCallOrder.at(-1)!);

    it('tags, settings and contacts were read, the contacts first', async () => {
      const spies = stubAllModuleSyncs('succeeded');
      const cloud = await start();
      vi.clearAllMocks();
      expect(await cloud.isRead()).toBe(true);
      expect(spies.contacts).not.toHaveBeenCalled();
      expect(await cloud.read()).toBe(true);
      const [tags, settings, contacts] = order(spies);
      expect(contacts).toBeLessThan(Math.min(tags, settings));
    });

    it.each(['contacts', 'customTags', 'settings'] as const)('nothing is compared while the %s cannot be read', async key => {
      const spies = stubAllModuleSyncs('succeeded');
      (spies[key] as any).mockResolvedValue({ status: 'skipped' });
      const cloud = await start();
      expect(await cloud.isRead()).toBe(false);
      expect(await cloud.read()).toBe(false);
      (spies[key] as any).mockResolvedValue({ status: 'succeeded' });
      expect(await cloud.isRead()).toBe(true);
    });

    it('without the cloud it waits until the sign-in is decided', async () => {
      stubAllModuleSyncs('succeeded');
      const spy = vi.spyOn(tagLinks, 'start').mockImplementation(() => {});
      manager.startTagLinks();
      const cloud = spy.mock.calls.at(-1)![0];
      expect(await cloud.isRead()).toBe(true);
      mocks.isCloudSyncEnabled.mockResolvedValue(false);
      setConnection('waiting');
      expect([await cloud.isRead(), await cloud.read()]).toEqual([false, false]);
      setConnection('connected');
      expect([await cloud.isRead(), await cloud.read()]).toEqual([true, true]);
      setConnection('none');
    });

    it('what was read does not count if the session changed while it was read', async () => {
      const spies = stubAllModuleSyncs('succeeded');
      const cloud = await start();
      const state = authService.getState();
      spies.contacts.mockImplementation(async () => {
        vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userAuth: { tenant: { id: 99 }, user: { id: 98 } } } as any);
        return { status: 'succeeded' };
      });
      expect(await cloud.read()).toBe(false);
    });

    it('what was read counts only for the session that read it, and not while a new sync runs', async () => {
      const spies = stubAllModuleSyncs('succeeded');
      const cloud = await start();
      spies.customTags.mockResolvedValue({ status: 'skipped' });
      expect(await cloud.isRead()).toBe(true);
      vi.spyOn(authService, 'getState').mockReturnValue({ ...authService.getState(), userAuth: { tenant: { id: 99 }, user: { id: 98 } } } as any);
      expect(await cloud.isRead()).toBe(false);
      vi.mocked(authService.getState).mockRestore();
      expect(await cloud.isRead()).toBe(true);
      let during: boolean | undefined;
      spies.messages.mockImplementation(async () => { during = await cloud.isRead(); return { status: 'succeeded' }; });
      await appStartupManager.triggerSyncWithResult();
      expect(during).toBe(false);
    });
  });

  it('treats an unrecognised or undefined module sync result as failed', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.messages.mockResolvedValue(undefined as any);
    spies.plugins.mockResolvedValue({ status: 'unknown' } as any);

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('partial');
    expect(result.failedModules).toEqual(['messages', 'plugins']);
    expect(result.skippedModules).toEqual([]);
    expect(result.succeededModules).not.toContain('messages');
    expect(result.succeededModules).not.toContain('plugins');
    expect(appStartupManager.getState().syncStatus).toBe('failed');
  });

  it('reports partial outcome when one module fails while finishing all other modules', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.campaigns.mockResolvedValue({
      status: 'failed',
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      errors: ['remote failed'],
    });

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('partial');
    expect(result.failedModules).toEqual(['campaigns']);
    expect(result.skippedModules).toEqual([]);
    expect(result.succeededModules).toHaveLength(ALL_MODULES.length - 1);
    expect(appStartupManager.getState().syncStatus).toBe('failed');
    expect(spies.messages).toHaveBeenCalledTimes(1);
    expect(spies.plugins).toHaveBeenCalledTimes(1);
    expect(mocks.syncUserSettings).toHaveBeenCalledTimes(1);

    // Other callers of triggerSync() still see that a sync ran.
    await expect(appStartupManager.triggerSync()).resolves.toBe(true);
  });

  it('reads the settings before contacts and chats', async () => {
    const spies: Record<string, any> = stubAllModuleSyncs('succeeded');
    let isRead = false;
    mocks.syncUserSettings.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      isRead = true;
      return { status: 'succeeded', uploaded: 0, downloaded: 0, conflicts: 0 };
    });
    const early: string[] = [];
    const others = ALL_MODULES.filter(key => key !== 'settings');
    for (const module of others) {
      spies[module].mockImplementation(async () => {
        if (!isRead) early.push(module);
        return { status: 'succeeded' };
      });
    }
    await appStartupManager.triggerSyncWithResult();
    expect(early).toEqual([]);
    for (const module of others) expect(spies[module]).toHaveBeenCalledTimes(1);
  });

  it('waits at most fifteen seconds for the settings before contacts and chats', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    let answer: (result: any) => void = () => {};
    mocks.syncUserSettings.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const run = appStartupManager.triggerSyncWithResult();
      await vi.advanceTimersByTimeAsync(14_900);
      expect(spies.contacts).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(spies.contacts).toHaveBeenCalledTimes(1);
      expect(spies.messages).toHaveBeenCalledTimes(1);
      answer({ status: 'succeeded', uploaded: 0, downloaded: 0, conflicts: 0 });
      await expect(run).resolves.toMatchObject({ outcome: 'succeeded' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('still runs remaining modules when contacts fails', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.contacts.mockResolvedValue({ status: 'failed' });

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('partial');
    expect(result.failedModules).toEqual(['contacts']);
    expect(spies.messages).toHaveBeenCalledTimes(1);
    expect(spies.chatList).toHaveBeenCalledTimes(1);
    expect(spies.callLogs).toHaveBeenCalledTimes(1);
  });

  it('reports failed outcome when every module fails', async () => {
    stubAllModuleSyncs('failed');

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('failed');
    expect(result.succeededModules).toEqual([]);
    expect(result.failedModules).toEqual(ALL_MODULES);
    expect(appStartupManager.getState().syncStatus).toBe('failed');
  });

  it('does not count a skipped module as a success', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.chatList.mockResolvedValue({ status: 'skipped' });

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('partial');
    expect(result.failedModules).toEqual([]);
    expect(result.skippedModules).toEqual(['chatList']);
    expect(result.succeededModules).not.toContain('chatList');
    expect(appStartupManager.getState().syncStatus).toBe('failed');
  });

  it('treats all skipped modules as failed rather than succeeded', async () => {
    stubAllModuleSyncs('skipped');

    const result = await appStartupManager.triggerSyncWithResult();

    expect(result.ran).toBe(true);
    expect(result.outcome).toBe('failed');
    expect(result.succeededModules).toEqual([]);
    expect(result.skippedModules).toEqual(ALL_MODULES);
    expect(appStartupManager.getState().syncStatus).toBe('failed');
  });

  it('stops before parallel modules and reports not_run when session changes during contact sync', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.contacts.mockImplementation(async () => {
      sessionGeneration += 1;
      authenticated = false;
      return { status: 'succeeded' };
    });

    const result = await appStartupManager.triggerSyncWithResult(1);

    expect(result.ran).toBe(false);
    expect(result.outcome).toBe('not_run');
    expect(result.sessionChanged).toBe(true);
    expect(spies.messages).not.toHaveBeenCalled();
    expect(spies.campaigns).not.toHaveBeenCalled();
    expect(chatListSyncManager.startInterval).not.toHaveBeenCalled();
    expect(callLogSyncManager.startInterval).not.toHaveBeenCalled();
    expect(appStartupManager.getState().syncStatus).toBe('idle');
  });

  it('reports not_run and skips restarting intervals when session changes during parallel sync', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.messages.mockImplementation(async () => {
      sessionGeneration += 1;
      return { status: 'succeeded' };
    });

    const result = await appStartupManager.triggerSyncWithResult(1);

    expect(result.ran).toBe(false);
    expect(result.outcome).toBe('not_run');
    expect(result.sessionChanged).toBe(true);
    expect(chatListSyncManager.startInterval).not.toHaveBeenCalled();
    expect(callLogSyncManager.startInterval).not.toHaveBeenCalled();
    expect(appStartupManager.getState().syncStatus).toBe('idle');

    // triggerSync boolean remains false on session change during sync
    sessionGeneration = 2;
    spies.messages.mockImplementationOnce(async () => {
      sessionGeneration += 1;
      return { status: 'succeeded' };
    });
    await expect(appStartupManager.triggerSync(2)).resolves.toBe(false);
  });

  it('reads the shared content and keeps reading it once a sync ran, but not for another session', async () => {
    stubAllModuleSyncs('succeeded');
    const publicConfig = vi.spyOn(manager, 'syncPublicConfig').mockResolvedValue(true);
    const timer = vi.spyOn(manager, 'startPublicConfigSync').mockImplementation(() => {});

    await expect(appStartupManager.triggerSync()).resolves.toBe(true);
    expect(publicConfig).toHaveBeenCalledTimes(1);
    expect(timer).toHaveBeenCalledTimes(1);

    publicConfig.mockImplementationOnce(async () => { sessionGeneration += 1; return false; });
    await appStartupManager.triggerSync();
    expect(timer).toHaveBeenCalledTimes(1);

    mocks.isCloudSyncEnabled.mockResolvedValue(false);
    await expect(appStartupManager.triggerSync()).resolves.toBe(false);
    expect(publicConfig).toHaveBeenCalledTimes(2);
  });

  describe('reading the shared content', () => {
    const answer = { success: true, data: { enabled: true, updatedAt: '2026-12-24' } };
    let request: any;
    let apply: any;
    let tenant: number;
    const arrived = vi.fn();

    beforeEach(async () => {
      localStorage.clear();
      tenant = 7;
      await initializeDatabase('shared-content-result', { skipDefaults: true });
      arrived.mockReset();
      stubAllModuleSyncs('succeeded');
      vi.spyOn(authService, 'getState').mockImplementation(() => ({ userId: '3', userAuth: { token: 't', user: { id: 3 }, tenant: { id: tenant } } }) as any);
      vi.spyOn(manager, 'startPublicConfigSync').mockImplementation(() => {});
      request = vi.spyOn(apiClient, 'request').mockResolvedValue(answer as any);
      apply = vi.spyOn(manager, 'applyPublicConfig').mockResolvedValue(undefined);
      window.addEventListener(SHARED_CONTENT_EVENT, arrived);
    });
    afterEach(() => {
      window.removeEventListener(SHARED_CONTENT_EVENT, arrived);
      closeAllDatabases();
    });

    it('is part of the result of a sync', async () => {
      await expect(appStartupManager.triggerSyncWithResult()).resolves.toMatchObject({ ran: true, sharedContentRead: true });
      expect(apply).toHaveBeenCalledTimes(1);
      expect(arrived).toHaveBeenCalledTimes(1);

      request.mockRejectedValueOnce(new Error('offline'));
      await expect(appStartupManager.triggerSyncWithResult()).resolves.toMatchObject({ ran: true, sharedContentRead: false });
      expect(arrived).toHaveBeenCalledTimes(1);

      request.mockResolvedValueOnce({ success: true, data: { enabled: false } });
      await expect(appStartupManager.triggerSyncWithResult()).resolves.toMatchObject({ sharedContentRead: true });
    });

    it('keeps to the current session', async () => {
      request.mockImplementationOnce(async () => { sessionGeneration += 1; tenant = 8; return answer; });
      await expect(appStartupManager.triggerSyncWithResult()).resolves.toMatchObject({ ran: false, sessionChanged: true });
      expect(apply).not.toHaveBeenCalled();
      expect(arrived).not.toHaveBeenCalled();
      expect(localStorage).toHaveLength(0);
    });

    it('asks once for two readers at the same time', async () => {
      await expect(Promise.all([manager.syncPublicConfig(true), manager.syncPublicConfig()])).resolves.toEqual([true, true]);
      expect(request).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledTimes(1);
    });

    it('is applied by a sync although it did not change, also when the timer is reading it', async () => {
      await manager.syncPublicConfig();
      await manager.syncPublicConfig();
      expect(apply).toHaveBeenCalledTimes(1);
      expect(arrived.mock.calls.map(([event]) => event.detail.changed)).toEqual([true, false]);
      const timer = manager.syncPublicConfig();
      await expect(appStartupManager.triggerSyncWithResult()).resolves.toMatchObject({ sharedContentRead: true });
      await timer;
      expect(apply).toHaveBeenCalledTimes(2);
    });
  });

  it('automatic online initialization finishes remaining modules after one fails', async () => {
    const spies = stubAllModuleSyncs('succeeded');
    spies.todos.mockRejectedValue(new Error('todos unavailable'));
    vi.spyOn(manager, 'syncPublicConfig').mockResolvedValue(true);
    vi.spyOn(manager, 'startPublicConfigSync').mockImplementation(() => {});
    vi.spyOn(manager, 'startPermissionsMonitoring').mockImplementation(() => {});
    vi.spyOn(manager, 'startNetworkMonitoring').mockImplementation(() => {});
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null as any);
    vi.spyOn(workflowSchedulerService, 'start').mockResolvedValue(undefined);

    await expect(manager.handleOnlineInitialization()).resolves.toBeUndefined();

    expect(spies.contacts).toHaveBeenCalledTimes(1);
    expect(spies.todos).toHaveBeenCalledTimes(1);
    expect(spies.knowledge).toHaveBeenCalledTimes(1);
    expect(spies.plugins).toHaveBeenCalledTimes(1);
    expect(mocks.syncUserSettings).toHaveBeenCalledTimes(1);
    expect(chatListSyncManager.startInterval).toHaveBeenCalledTimes(1);
    expect(callLogSyncManager.startInterval).toHaveBeenCalledTimes(1);

    const lastResult = appStartupManager.getLastSyncResult();
    expect(lastResult?.outcome).toBe('partial');
    expect(lastResult?.failedModules).toEqual(['todos']);
  });

  it('sends no data at startup when the plan has no cloud sync, but still reads the public config', async () => {
    mocks.isCloudSyncEnabled.mockResolvedValue(false);
    const spies = stubAllModuleSyncs('succeeded');
    const publicConfig = vi.spyOn(manager, 'syncPublicConfig').mockResolvedValue(true);
    vi.spyOn(manager, 'startPublicConfigSync').mockImplementation(() => {});
    vi.spyOn(manager, 'startPermissionsMonitoring').mockImplementation(() => {});
    vi.spyOn(manager, 'startNetworkMonitoring').mockImplementation(() => {});
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null as any);
    vi.spyOn(workflowSchedulerService, 'start').mockResolvedValue(undefined);

    await manager.handleOnlineInitialization();

    expect(spies.contacts).not.toHaveBeenCalled();
    expect(mocks.syncUserSettings).not.toHaveBeenCalled();
    expect(publicConfig).toHaveBeenCalledTimes(1);
  });

  it('reads the plan before the saved queue is sent', async () => {
    const order: string[] = [];
    vi.spyOn(billingService, 'getSubscription').mockImplementation(async () => { order.push('plan'); return null; });
    vi.spyOn(syncQueue, 'rebuildOperationsFromDatabase').mockImplementation(async () => { order.push('queue'); });

    await manager.rebuildSyncQueue();

    expect(order).toEqual(['plan', 'queue']);
  });

  it('starts although the plan request stalls', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(billingService, 'getSubscription').mockReturnValue(new Promise(() => {}));
      const queue = vi.spyOn(syncQueue, 'rebuildOperationsFromDatabase').mockResolvedValue(undefined);
      const spies = stubAllModuleSyncs('succeeded');
      vi.spyOn(manager, 'syncPublicConfig').mockResolvedValue(true);
      vi.spyOn(manager, 'startPublicConfigSync').mockImplementation(() => {});
      vi.spyOn(manager, 'startPermissionsMonitoring').mockImplementation(() => {});
      vi.spyOn(manager, 'startNetworkMonitoring').mockImplementation(() => {});
      const workflows = vi.spyOn(workflowSchedulerService, 'start').mockResolvedValue(undefined);

      const starting = manager.rebuildSyncQueue().then(() => manager.handleOnlineInitialization());
      await vi.advanceTimersByTimeAsync(PLAN_READ_WAIT_MS - 1);
      expect(queue).not.toHaveBeenCalled();
      expect(spies.contacts).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(PLAN_READ_WAIT_MS + 1);
      await starting;

      expect(queue).toHaveBeenCalledTimes(1);
      expect(spies.contacts).toHaveBeenCalledTimes(1);
      expect(workflows).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
