import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbKnowledgeEntry } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudKnowledgeLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncKnowledgeItem {
  id: string;
  payload?: Record<string, any>;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

type SyncPushPayload = {
  entries: Array<{
    id: string;
    payload: Record<string, any>;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

class KnowledgeSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('knowledge') || {
      key: 'knowledge',
      name: 'Knowledge Base',
      storageKey: 'cloudKnowledgeLastSync'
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
      debugLogger.warn('Knowledge sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const entries = await db.knowledgeEntries.toArray();
      const dirty = entries.filter(entry => {
        if (!entry.updatedAt) return true;
        if (!lastSync) return true;
        return entry.updatedAt > lastSync;
      });

      if (dirty.length === 0) {
        return;
      }

      const payload: SyncPushPayload = {
        entries: dirty.map(entry => ({
          id: entry.id!,
          payload: this.serializeEntry(entry),
          updatedAt: (entry.updatedAt ?? new Date()).toISOString(),
          version: entry.version ?? 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('knowledge');
      const response = await apiClient.request<{ synced?: SyncKnowledgeItem[]; conflicts?: SyncKnowledgeItem[] }, SyncPushPayload>(
        '/user/sync/knowledge',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemoteEntry(item, deletedHere);
      }

      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('Knowledge sync conflicts detected:', conflicts.length);
      }
    } catch (error) {
      debugLogger.warn('Failed to push knowledge changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('knowledge');
      const response = await apiClient.request<{ entries: SyncKnowledgeItem[] }>(`/user/sync/knowledge${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.entries ?? [];
      for (const item of items) {
        await this.applyRemoteEntry(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull knowledge changes:', error);
      throw error;
    }
  }

  private async applyRemoteEntry(item: SyncKnowledgeItem, deletedHere: DeletedHere) {
    if (!item.id) return;

    if (item.deleted) {
      await db.knowledgeEntries.delete(item.id);
      return;
    }

    const payload = item.payload ?? {};
    const existing = await db.knowledgeEntries.get(item.id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (existing && localVersion > remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote entry:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing) {
        await db.knowledgeEntries.delete(item.id);
      }
      return;
    }

    if (!existing && await deletedHere(item.id)) return;

    if (existing && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : new Date();
    let answerType = 'text';
    if (typeof payload.answerType === 'string') {
      answerType = payload.answerType;
      if (!['text', 'workflow'].includes(answerType)) {
        answerType = 'text';
      }
    }
    const record: DbKnowledgeEntry = {
      id: item.id,
      title: typeof payload.title === 'string' ? payload.title : existing?.title ?? '',
      answer: typeof payload.answer === 'string' ? payload.answer : existing?.answer ?? '',
      answerType: answerType as 'text' | 'workflow',
      workflowId: typeof payload.workflowId === 'string' ? payload.workflowId : existing?.workflowId ?? '',
      tags: this.normalizeTags(payload.tags ?? existing?.tags ?? []),
      createdAt: this.parseDate(payload.createdAt) ?? existing?.createdAt ?? remoteUpdatedAt,
      updatedAt: remoteUpdatedAt,
      version: remoteVersion,
    };

    if (existing) {
      await dbUtils.updateKnowledgeEntry(item.id, record);
    } else {
      await dbUtils.addKnowledgeEntry(record);
    }
  }

  private serializeEntry(entry: DbKnowledgeEntry): Record<string, any> {
    return {
      title: entry.title,
      answer: entry.answer,
      answerType: entry.answerType,
      workflowId: entry.workflowId,
      tags: Array.isArray(entry.tags) ? [...entry.tags] : [],
      createdAt: entry.createdAt ? entry.createdAt.toISOString() : undefined,
      updatedAt: entry.updatedAt ? entry.updatedAt.toISOString() : undefined,
    };
  }

  private parseDate(value: unknown): Date | undefined {
    if (!value) return undefined;
    if (value instanceof Date) return value;
    if (typeof value === 'string') {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
    return undefined;
  }

  private normalizeTags(tags: unknown): string[] {
    if (tags == null) {
      return [];
    }
    if (Array.isArray(tags)) {
      return tags
        .map(tag => String(tag).trim())
        .filter(tag => tag.length > 0);
    }
    const single = String(tags).trim();
    return single ? [single] : [];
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

export const knowledgeSyncManager = new KnowledgeSyncManager();
