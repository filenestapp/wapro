import { db, dbUtils } from '../../utils/database';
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
    payload: Partial<DbTodo>;
    updatedAt: string;
    version: number;
    deleted: boolean;
  }>;
};

interface SyncResponseData {
  synced: Array<SyncTodoItem> | null;
  conflicts: Array<SyncTodoItem> | null;
}

interface SyncTodoItem {
  id: string;
  deleted: boolean;
  payload: {
    title?: string;
    completed?: boolean;
    dueDate?: Date | string | null;
    contactIds?: string[];
    autoExecute?: boolean;
    executed?: boolean;
    executedAt?: Date | string | null;
    executionConfig?: any;
    executionError?: string;
    messageId?: string;
  };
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
            // Keep as Date to satisfy Partial<DbTodo>
            dueDate: todo.dueDate ? (todo.dueDate instanceof Date ? todo.dueDate : new Date(todo.dueDate as any)) : undefined,
            contactIds: todo.contactIds ?? [],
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
    const id = item.id;

    const existing = await db.todos.get(id);

    // 使用version字段来判断，而不是updatedAt时间戳
    const localVersion = existing?.version ?? 0;
    const remoteVersion = item.version ?? 0;

    if (localVersion > remoteVersion) {
      // 本地版本更新，不覆盖
      debugLogger.log('Local version is newer, skipping remote todo:', item.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
      return;
    }

    if (item.deleted) {
      if (existing?.id != null) {
        await db.todos.delete(existing.id);
      }
      return;
    }

    if (existing && localVersion === remoteVersion) return;

    const remoteUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : undefined;

    // Extract data from payload
    const payload = item.payload;

    // Handle dueDate - can be Date, string, null, or undefined
    let processedDueDate: Date | undefined = undefined;
    if (payload.dueDate) {
      if (payload.dueDate instanceof Date) {
        processedDueDate = payload.dueDate;
      } else if (typeof payload.dueDate === 'string') {
        processedDueDate = new Date(payload.dueDate);
      }
    }

    // Handle executedAt - can be Date, string, null, or undefined
    let processedExecutedAt: Date | undefined = undefined;
    if (payload.executedAt) {
      if (payload.executedAt instanceof Date) {
        processedExecutedAt = payload.executedAt;
      } else if (typeof payload.executedAt === 'string') {
        processedExecutedAt = new Date(payload.executedAt);
      }
    }

    const record: DbTodo = {
      id: item.id,
      title: payload.title ?? '',
      completed: payload.completed ?? false,
      contactIds: payload.contactIds ?? [],
      dueDate: processedDueDate,
      autoExecute: payload.autoExecute ?? false,
      executed: payload.executed ?? false,
      executedAt: processedExecutedAt,
      executionConfig: payload.executionConfig ?? null,
      executionError: payload.executionError ?? '',
      messageId: payload.messageId ?? '',
      createdAt: remoteUpdatedAt ?? new Date(),
      updatedAt: remoteUpdatedAt ?? new Date(),
      version: remoteVersion,
    };
    if (existing) {
      await dbUtils.updateTodo(id, record);
    } else {
      await dbUtils.addTodo(record);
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

export const todoSyncManager = new TodoSyncManager();
