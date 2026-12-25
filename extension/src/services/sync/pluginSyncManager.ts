import { startTimer } from '../access';
import { dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbPlugin } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

type SyncPushPayload = {
  plugins: Array<DbPlugin>;
};

interface SyncPushResponse {
  synced?: DbPlugin[];
  conflicts?: DbPlugin[];
  /** IDs of the records that the server cannot store. */
  rejected?: string[];
}

/**
 * Plugin Sync Manager - 双向同步
 *
 * 设计原则:
 * 1. 双向同步：推送本地修改到云端，拉取云端修改到本地
 * 2. 使用 version 版本号判断哪个版本更新
 * 3. 本地版本更新时不覆盖，云端版本更新时更新本地
 */
class PluginSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('plugins') || {
      key: 'plugins',
      name: 'Plugin',
      storageKey: 'cloudPluginsLastSync',
      useDbUtils: true,
      syncInterval: 5 * 60_000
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
      debugLogger.log('Cloud sync is disabled, skipping plugin sync');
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
      debugLogger.warn('Plugin sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const plugins = await dbUtils.getPlugins();
      const dirty = plugins.filter((plugin: DbPlugin) => {
        if (!plugin.updatedAt) return true;
        if (!lastSync) return true;
        return plugin.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        plugins: plugins.map((plugin: DbPlugin) => ({
          id: plugin.id,
          name: plugin.name,
          icon: plugin.icon,
          actionId: plugin.actionId,
          syncActionId: plugin.syncActionId,
          scope: plugin.scope,
          position: plugin.position,
          enabled: plugin.enabled ?? true,
          createdAt: plugin.createdAt ?? new Date(),
          updatedAt: plugin.updatedAt ?? new Date(),
          version: plugin.version ?? 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('plugin');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/plugins',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemotePlugin(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Plugin sync conflicts detected:', conflicts.length);
      }
      const rejected = response.data?.rejected ?? [];
      if (rejected.length > 0) {
        throw new Error(`The server cannot store these plugins: ${rejected.join(', ')}`);
      }
    } catch (error) {
      debugLogger.warn('Failed to push plugin changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('plugin');
      const response = await apiClient.request<{ plugins: DbPlugin[] }>(`/user/sync/plugins${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.plugins ?? [];
      for (const item of items) {
        await this.applyRemotePlugin(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull plugin changes:', error);
      throw error;
    }
  }

  private async applyRemotePlugin(item: DbPlugin, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await dbUtils.getPlugin(id);

    // 使用 version 版本号来判断
    const localVersion = existing?.version;
    const remoteVersion = item.version;

    if (localVersion && remoteVersion) {
      if (localVersion >= remoteVersion) {
        // 本地版本更新，不覆盖
        debugLogger.log('Local version is newer, skipping remote plugin:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
        return;
      }
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await dbUtils.deletePlugin(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    const record: DbPlugin = {
      id: existing?.id ?? id,
      name: item.name ?? existing?.name ?? '',
      icon: item.icon ?? existing?.icon ?? '🔌',
      actionId: item.actionId ?? existing?.actionId ?? '',
      syncActionId: item.syncActionId ?? existing?.syncActionId,
      scope: item.scope ?? existing?.scope ?? 'all',
      position: item.position ?? existing?.position ?? 'right-of-name',
      enabled: item.enabled ?? existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? item.createdAt ?? new Date(),
      updatedAt: item.updatedAt ?? new Date(),
      version: item.version ?? existing?.version ?? 1,
    };

    if (!existing) {
      return await dbUtils.addPlugin(record);
    }
    await dbUtils.updatePlugin(id, record);
  }

  /**
   * 手动触发一次完整同步
   */
  async forceSync(): Promise<ModuleSyncResult> {
    await dbUtils.setSetting(this.storageKey, null);
    return this.syncAll();
  }
}

export const pluginSyncManager = new PluginSyncManager();
