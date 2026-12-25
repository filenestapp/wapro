import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbCustomTag } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudCustomTagsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncCustomTagItem {
  id: string;
  name: string;
  color: string;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

type SyncPushPayload = {
  tags: Array<{
    id: string;
    name: string;
    color: string;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncPushResponse {
  synced?: SyncCustomTagItem[];
  conflicts?: SyncCustomTagItem[];
}

class CustomTagSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('customTags') || {
      key: 'customTags',
      name: 'Custom Tags',
      storageKey: 'cloudCustomTagsLastSync'
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 5 * 60_000;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = startTimer('cloud', () => void this.syncAll(), this.syncInterval);
  }

  stopInterval() {
    if (this.intervalId !== null) {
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
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;
    try {
      const lastSyncIso = await this.getLastSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;

      await this.pushChanges(lastSync);
      await this.pullChanges(lastSync);

      await this.setLastSync(new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('CustomTag sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const customTags = await db.customTags.toArray();
      const dirty = customTags.filter(customTag => {
        if (!customTag.updatedAt) return true;
        if (!lastSync) return true;
        return customTag.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        tags: dirty.map(customTag => ({
          id: customTag.id || '',
          name: customTag.name,
          color: customTag.color || '',
          updatedAt: (customTag.updatedAt ?? new Date()).toISOString(),
          version: customTag.version ?? 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('customTag');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/custom-tags',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemoteCustomTag(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('CustomTag sync conflicts detected:', conflicts.length);
      }
    } catch (error) {
      debugLogger.warn('Failed to push customTag changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('customTag');
      const response = await apiClient.request<{ tags: SyncCustomTagItem[] }>(`/user/sync/custom-tags${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.tags ?? [];
      for (const item of items) {
        await this.applyRemoteCustomTag(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull customTag changes:', error);
      throw error;
    }
  }

  private async applyRemoteCustomTag(item: SyncCustomTagItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await db.customTags.get(id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (existing && localVersion > remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote customTag:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.customTags.delete(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    if (existing && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const record: DbCustomTag = {
      id: item.id,
      name: item.name,
      color: item.color,
      createdAt: existing?.createdAt ?? remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };
    if (existing) {
      await dbUtils.updateCustomTag(id, record);
    } else {
      await dbUtils.addCustomTag(record);
    }
  }

  private async getLastSync(): Promise<string | null> {
    const setting = await db.settings.get(this.storageKey);
    return setting?.value ?? null;
  }

  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    // await db.settings.put({ key: this.storageKey, value, updatedAt: new Date() });
  }
}

export const customTagSyncManager = new CustomTagSyncManager();
