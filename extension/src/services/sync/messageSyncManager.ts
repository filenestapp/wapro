import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbMessage } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudMessagesLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncMessageItem {
  id: string;
  payload?: Partial<DbMessage>;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
  createdAt?: string;
}

interface SyncPushResponse {
  synced?: SyncMessageItem[];
  conflicts?: SyncMessageItem[];
}

type SyncPushPayload = {
  messages: Array<{
    id: string;
    payload: Partial<DbMessage>;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

class MessageSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('messages') || {
      key: 'messages',
      name: 'Message Templates',
      storageKey: 'cloudMessagesLastSync'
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
      debugLogger.warn('Message sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const messages = await db.messages.toArray();
      const dirty = messages.filter(message => {
        if (!message.updatedAt) return true;
        if (!lastSync) return true;
        return message.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        messages: dirty.map(message => ({
          id: String(message.id ?? ''),
          payload: {
            template: message.template,
            subject: message.subject,
            content: message.content,
            isActive: message.isActive !== false,
            workflowId: message.workflowId,
          },
          updatedAt: (message.updatedAt ?? new Date()).toISOString(),
          version: message.version ?? 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('message');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/messages',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        debugLogger.log('Applying synced message:', item);
        await this.applyRemoteMessage(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Message sync conflicts detected:', conflicts.length);
      }
    } catch (error) {
      debugLogger.warn('Failed to push message changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('message');
      const response = await apiClient.request<{ messages: SyncMessageItem[] }>(`/user/sync/messages${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.messages ?? [];
      for (const item of items) {
        await this.applyRemoteMessage(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull message changes:', error);
      throw error;
    }
  }

  private async applyRemoteMessage(item: SyncMessageItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await dbUtils.getMessage(id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (existing && localVersion >= remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote message:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.messages.delete(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const payload = item.payload ?? {};
    const record: DbMessage = {
      id: item.id,
      template: payload.template ?? existing?.template ?? '',
      subject: payload.subject ?? existing?.subject,
      content: payload.content ?? existing?.content ?? '',
      isActive: payload.isActive ?? existing?.isActive ?? true,
      workflowId: payload.workflowId ?? existing?.workflowId,
      createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };
    debugLogger.log('Applying remote message:', record);
    if (existing) {
      await dbUtils.updateMessage(id, record);
    } else {
      await dbUtils.addMessage(record);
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

export const messageSyncManager = new MessageSyncManager();
