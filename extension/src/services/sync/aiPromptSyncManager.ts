import { startTimer } from '../access';
import { db, dbUtils } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbAIPrompt } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

// const LAST_SYNC_KEY = 'cloudAIPromptsLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;

interface SyncAIPromptItem {
  id: string;
  name?: string;
  content?: string;
  type?: 'sentiment' | 'topic' | 'behavior' | 'custom';
  description?: string;
  isBuiltIn?: boolean;
  isActive?: boolean;
  usageCount?: number;
  updatedAt?: string;
  version?: number;
  deleted?: boolean;
}

type SyncPushPayload = {
  prompts: Array<{
    id: string;
    payload: Partial<DbAIPrompt>;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncPushResponse {
  synced?: SyncAIPromptItem[];
  conflicts?: SyncAIPromptItem[];
}

class AIPromptSyncManager {
  private syncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private get module(): SyncModule {
    return getModuleByKey('aiPrompts') || {
      key: 'aiPrompts',
      name: 'AI Prompts',
      storageKey: 'cloudAIPromptsLastSync'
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
      debugLogger.warn('AI Prompt sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const prompts = await db.aiPrompts.toArray();
      const dirty = prompts.filter(prompt => {
        if (!prompt.updatedAt) return true;
        if (!lastSync) return true;
        return prompt.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        prompts: dirty.map(prompt => ({
          id: String(prompt.id ?? ''),
          payload: {
            name: prompt.name,
            content: prompt.content,
            type: prompt.type,
            description: prompt.description,
            isBuiltIn: prompt.isBuiltIn,
            isActive: prompt.isActive,
            usageCount: prompt.usageCount,
          },
          updatedAt: (prompt.updatedAt ?? new Date()).toISOString(),
          version: prompt.version || 1,
          deleted: false,
        })),
      };

      const deletedHere = watchDeletions('aiPrompt');
      const response = await apiClient.request<SyncPushResponse, SyncPushPayload>(
        '/user/sync/ai-prompts',
        {
          method: 'POST',
          body: payload,
          suppressErrorToast: true,
        }
      );

      const synced = response.data?.synced ?? [];
      for (const item of synced) {
        await this.applyRemotePrompt(item, deletedHere);
      }
      const conflicts = response.data?.conflicts ?? [];
      if (conflicts.length > 0) {
        debugLogger.warn('AI Prompt sync conflicts detected:', conflicts.length);
        for (const item of conflicts) {
          await this.applyRemotePrompt(item, deletedHere);
        }
      }
    } catch (error) {
      debugLogger.warn('Failed to push AI Prompt changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const deletedHere = watchDeletions('aiPrompt');
      const response = await apiClient.request<{ prompts: SyncAIPromptItem[] }>(`/user/sync/ai-prompts${sinceParam}`, { suppressErrorToast: true });
      const items = response.data?.prompts ?? [];
      for (const item of items) {
        await this.applyRemotePrompt(item, deletedHere);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull AI Prompt changes:', error);
      throw error;
    }
  }

  private async applyRemotePrompt(item: SyncAIPromptItem, deletedHere: DeletedHere) {
    const id = item.id;

    const existing = await db.aiPrompts.get(id);
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (localVersion > remoteVersion) {
      debugLogger.log('Local version is newer, skipping remote prompt:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.aiPrompts.delete(existing.id);
      }
      return;
    }

    if (!existing && await deletedHere(id)) return;

    if (existing && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;
    const record: DbAIPrompt = {
      id: item.id,
      name: item.name ?? '',
      content: item.content ?? '',
      type: item.type ?? 'custom',
      description: item.description ?? '',
      isBuiltIn: item.isBuiltIn ?? false,
      isActive: item.isActive !== false,
      usageCount: item.usageCount ?? 0,
      createdAt: remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };
    if (existing) {
      await dbUtils.updateAIPrompt(id, record);
    } else {
      await dbUtils.createAIPrompt(record);
    }
  }

  private async getLastSync(): Promise<string | null> {
    const setting = await db.settings.get(this.storageKey);
    return setting?.value ?? null;
  }

  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    //await db.settings.put({ key: this.storageKey, value, updatedAt: new Date() });
  }
}

export const aiPromptSyncManager = new AIPromptSyncManager();
