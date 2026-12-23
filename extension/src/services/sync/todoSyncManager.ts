import { db } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbTodo } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';

// const LAST_SYNC_KEY = 'cloudTodosLastSync';
// const SYNC_INTERVAL_MS = 5 * 60_000;



type SyncPushPayload = {
  todos: Array<{
    id: string;
    payload: Omit<Partial<DbTodo>, 'dueDate'> & { dueDate: Date | null };
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncResponseData {
  synced: Array<SyncTodoItem> | null;
  conflicts: Array<SyncTodoItem> | null;
}

interface SyncTodoFields {
  title?: string;
  completed?: boolean;
  dueDate?: string | null;
  contactIds?: string[];
  autoExecute?: boolean;
  executed?: boolean;
  executedAt?: string | null;
  executionConfig?: any;
  executionError?: string;
  messageId?: string;
}

// The answer to a push holds the fields in `payload`, the answer to a pull holds them in the item itself.
interface SyncTodoItem extends SyncTodoFields {
  id: string;
  deleted?: boolean;
  payload?: SyncTodoFields;
  source: string;
  updatedAt: string;
  version: number;
}

class TodoSyncManager {
  private syncing = false;
  private intervalId: number | null = null;

  private get module(): SyncModule {
    return getModuleByKey('todos') || {
      key: 'todos',
      name: 'Todos',
      storageKey: 'cloudTodosLastSync'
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
    this.intervalId = window.setInterval(() => void this.syncAll(), this.syncInterval);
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
      debugLogger.warn('Todo sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  private async pushChanges(lastSync?: Date) {
    try {
      const todos = await db.todos.toArray();
      const dirty = todos.filter(todo => {
        if (!todo.updatedAt) return true;
        if (!lastSync) return true;
        return todo.updatedAt > lastSync;
      });

      if (dirty.length === 0) return;

      const payload: SyncPushPayload = {
        todos: dirty.map(todo => ({
          id: String(todo.id ?? ''),
          payload: {
            title: todo.title,
            completed: todo.completed ?? false,
            // Null clears the date in the cloud.
            dueDate: todo.dueDate ? new Date(todo.dueDate) : null,
            contactIds: todo.contactIds ?? [],
            // A field this device does not know is left out, and the cloud keeps its value.
            autoExecute: todo.autoExecute,
            executionConfig: todo.executionConfig,
            executed: todo.executed,
            executedAt: todo.executedAt,
            executionError: todo.executionError,
            messageId: todo.messageId,
          },
          updatedAt: (todo.updatedAt ?? new Date()).toISOString(),
          version: todo.version || 1,
          deleted: false,
        })),
      };

      const response = await apiClient.request<SyncResponseData, SyncPushPayload>(
        '/user/sync/todos',
        {
          method: 'POST',
          body: payload,
        }
      );

      // Handle response structure: data.synced and data.conflicts
      const synced = response.data?.synced ?? [];
      const conflicts = response.data?.conflicts ?? [];

      // Process synced items
      for (const item of synced) {
        await this.applyRemoteTodo(item);
      }

      // Process conflict items
      if (conflicts.length > 0) {
        debugLogger.warn('Todo sync conflicts detected:', conflicts.length);
        for (const item of conflicts) {
          await this.applyRemoteTodo(item);
        }
      }
    } catch (error) {
      debugLogger.warn('Failed to push todo changes:', error);
      throw error;
    }
  }

  private async pullChanges(lastSync?: Date) {
    try {
      const sinceParam = lastSync ? `?since=${encodeURIComponent(lastSync.toISOString())}` : '';
      const response = await apiClient.request<{ todos: SyncTodoItem[] }>(`/user/sync/todos${sinceParam}`);
      const items = response.data?.todos ?? [];
      for (const item of items) {
        await this.applyRemoteTodo(item);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull todo changes:', error);
      throw error;
    }
  }

  private async applyRemoteTodo(item: SyncTodoItem) {
    const { id } = item;
    const existing = await db.todos.get(id);

    if (item.deleted) {
      if (existing && (existing.version ?? 0) <= item.version) await db.todos.delete(id);
      return;
    }

    const fields = item.payload ?? item;
    const updatedAt = new Date(item.updatedAt);
    // An execution on either side counts, or an executed to-do would become due again.
    const executed = fields.executed === true || existing?.executed === true;
    const execution = fields.executed ? {
      executed,
      executedAt: fields.executedAt ? new Date(fields.executedAt) : undefined,
      executionError: fields.executionError ?? '',
    } : {
      executed,
      executedAt: existing?.executedAt,
      executionError: existing?.executionError ?? '',
    };

    if (existing) {
      const localVersion = existing.version ?? 0;
      const changedHere = existing.updatedAt != null && new Date(existing.updatedAt) > updatedAt;
      if (localVersion >= item.version || changedHere) {
        if (fields.executed && !existing.executed) await db.todos.update(id, execution);
        return;
      }
    }

    // Written directly, because dbUtils.updateTodo keeps the old version and an old due date.
    await db.todos.put({
      ...existing,
      id,
      title: fields.title ?? existing?.title ?? '',
      completed: fields.completed ?? false,
      contactIds: fields.contactIds ?? [],
      dueDate: fields.dueDate ? new Date(fields.dueDate) : undefined,
      autoExecute: fields.autoExecute ?? false,
      executionConfig: fields.executionConfig ?? undefined,
      messageId: fields.messageId ?? '',
      ...execution,
      createdAt: existing?.createdAt ?? updatedAt,
      updatedAt,
      version: item.version,
    });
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

export const todoSyncManager = new TodoSyncManager();
