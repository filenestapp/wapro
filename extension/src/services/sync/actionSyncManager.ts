import { startTimer } from '../access';
import { dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbAction } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudActionsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

type SyncPushPayload = {
  actions: Array<DbAction>;
};

interface SyncPushResponse {
  synced?: DbAction[];
  conflicts?: DbAction[];
  /** IDs of the records that the server cannot store. */
  rejected?: string[];
}

/**
 * Action Sync Manager - 双向同步
 *
 * 设计原则:
 * 1. 双向同步：推送本地修改到云端，拉取云端修改到本地
 * 2. 使用 updatedAt 时间戳判断哪个版本更新
 * 3. 本地版本更新时不覆盖，云端版本更新时更新本地
 */
class ActionSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('actions') || {
      key: 'actions',
      name: 'Workflow',
      storageKey: 'cloudActionsLastSync',
      useDbUtils: true
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 5 * 60_000;
  }

  startInterval() {
    if (this.intervalId !== null) {
      return;
    }
    this.intervalId = startTimer('cloud', () => {
      void this.syncAll();
    }, this.syncInterval);
  }

  stopInterval() {
    if (this.intervalId != null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * 执行完整的双向同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(): Promise<ModuleSyncResult> {
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping todo sync');
      return { status: 'skipped' };
    }
    return this.performSync();
  }

  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) {
      return { status: 'skipped' };
    }
    this.syncing = true;
    try {
      const lastSyncIso = (await dbUtils.getSetting(this.storageKey, null)) as string | null;
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      // A refused upload does not stop the download. The position stays, so everything that was
      // not uploaded is sent again.
      let pushError: unknown;
      try {
        await this.pushChanges(lastSync);
      } catch (error) {
        pushError = error;
      }
      await this.pullChanges(lastSync);
      if (pushError) throw pushError;

      await dbUtils.setSetting(this.storageKey, new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Action sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const actions = await dbUtils.getActions();
      const dirty = actions.filter((action: DbAction) => {
        if (!action.updatedAt) return true;
        if (!lastSync) return true;
        return action.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        actions: actions.map((action: DbAction) => ({
          id: action.id,
          name: action.name,
          action: typeof action.action === 'string' ? action.action : JSON.stringify(action.action),
          checked: action.checked,
          icon: action.icon,
          label: action.label,
          description: action.description,
          isDefault: action.isDefault ?? false,
          priority: action.priority ?? 0,
          createdAt: action.createdAt ?? new Date(),
          updatedAt: action.updatedAt ?? new Date(),
          version: action.version ?? 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('action');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/actions',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemoteAction(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Action sync conflicts detected:', conflicts.length);
      }
      const rejected = response.data?.rejected ?? [];
      if (rejected.length > 0) {
        throw new Error(`The server cannot store these Flows: ${rejected.join(', ')}`);
      }
    } catch (error) {
      debugLogger.warn('Failed to push action changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('action');
      const response = await apiClient.request<{ actions: DbAction[] }>(`/user/sync/actions${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.actions ?? [];
      for (const item of items) {
        await this.applyRemoteAction(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull action changes:', error);
      throw error;
    }
  }

  private async applyRemoteAction(item: DbAction, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await dbUtils.getAction(id);



    // 使用 updatedAt 时间戳来判断
    const localVersion = existing?.version;
    const remoteVersion = item.version;

    if (localVersion && remoteVersion) {
      if (localVersion >= remoteVersion) {
        // 本地版本更新，不覆盖
        debugLogger.log('Local version is newer, skipping remote action:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
        return;
      }
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await dbUtils.deleteAction(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    const record: DbAction = {
      id: existing?.id ?? id,
      name: item.name ?? existing?.name ?? '',
      action: item.action ?? existing?.action ?? '',
      checked: item.checked ?? existing?.checked ?? 0,
      icon: item.icon ?? existing?.icon ?? '',
      label: item.label ?? existing?.label ?? '',
      description: item.description ?? existing?.description ?? '',
      isDefault: item.isDefault ?? existing?.isDefault ?? false,
      priority: item.priority ?? existing?.priority ?? 0,
      createdAt: existing?.createdAt ?? item.createdAt ?? new Date(),
      updatedAt: item.updatedAt ?? new Date(),
      version: item.version ?? existing?.version ?? 1,
    };
    if (!existing) {
      return await dbUtils.addAction(record);
    }
    await dbUtils.updateAction(id, record);
  }

  /**
   * 手动触发一次完整同步
   */
  async forceSync(): Promise<ModuleSyncResult> {
    await dbUtils.setSetting(this.storageKey, null);
    return this.syncAll();
  }
}

export const actionSyncManager = new ActionSyncManager();