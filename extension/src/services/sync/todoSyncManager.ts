import { getCurrentDatabase } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbTodo } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { authService } from '../authService';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { settingService } from '../settingService';
import { plannedHere, plannedInCloud } from '../todoDevice';
import type { ModuleSyncResult } from '../appStartupManager';

const UP_TO_DATE_WAIT_MS = 15_000;
const CLOCK_DIFFERENCE_MS = 10 * 60_000;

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
  /** A newer edit of this device got a version above the cloud copy and must be pushed again. */
  private rebased = false;
  private lastSync?: Date;
  /** The workspace this sync started in. */
  private syncDb: ReturnType<typeof getCurrentDatabase> | null = null;

  /** Stops the sync after a workspace switch, so the to-dos of one workspace never reach another. */
  private get db() {
    if (!this.syncDb || getCurrentDatabase() !== this.syncDb) throw new Error('The workspace changed during the to-do sync');
    return this.syncDb;
  }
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

  /** Whether this device has the latest to-dos, so it can send one. It waits a limited time for the answer. */
  async isUpToDate(): Promise<boolean> {
    if (!authService.isAuthenticated() || !(await isCloudSyncEnabled())) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<ModuleSyncResult>(resolve => {
      timer = setTimeout(() => resolve({ status: 'failed' }), UP_TO_DATE_WAIT_MS);
    });
    try {
      return (await Promise.race([this.performSync(), late])).status === 'succeeded';
    } finally {
      clearTimeout(timer);
    }
  }

  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;
    try {
      this.syncDb = getCurrentDatabase();
      const lastSyncIso = await this.getLastSync();
      const lastSync = lastSyncIso ? new Date(lastSyncIso) : undefined;
      this.lastSync = lastSync;
      // Taken before the push, so a change made during the sync belongs to the next one.
      const started = new Date();

      this.rebased = false;
      await this.pushChanges(lastSync);
      await this.pullChanges(lastSync);
      // Each push can meet another change in the cloud. After three, the next sync tries again from the same time.
      for (let push = 0; this.rebased; push++) {
        if (push === 3) throw new Error('To-dos keep changing in the cloud');
        this.rebased = false;
        await this.pushChanges(lastSync);
      }

      await this.setLastSync(started.toISOString());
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
      const todos = await this.db.todos.toArray();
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
            executionConfig: todo.autoExecute && todo.executionConfig ? plannedHere(todo.executionConfig, todo) : todo.executionConfig,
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
      // The clocks of this device and the server can differ. A to-do that comes again changes nothing.
      const since = lastSync && new Date(lastSync.getTime() - CLOCK_DIFFERENCE_MS);
      const sinceParam = since ? `?since=${encodeURIComponent(since.toISOString())}` : '';
      const response = await apiClient.request<{ todos: SyncTodoItem[] }>(`/user/sync/todos${sinceParam}`);
      // A deletion that still waits in the queue must not be undone by the cloud copy.
      const deletedHere = new Set((await this.db.syncQueue.toArray())
        .filter(entry => entry.entityType === 'todo' && entry.operationType === 'delete')
        .map(entry => entry.entityId));
      const items = (response.data?.todos ?? []).filter(item => !deletedHere.has(item.id));
      for (const item of items) {
        await this.applyRemoteTodo(item);
      }
    } catch (error) {
      debugLogger.warn('Failed to pull todo changes:', error);
      throw error;
    }
  }

  private async applyRemoteTodo(item: SyncTodoItem) {
    // One transaction, so a change by the scheduler or the user cannot fall between the read and the write.
    await this.db.transaction('rw', this.db.todos, async () => {
      const { id, version } = item;
      const existing = await this.db.todos.get(id);
      const localVersion = existing?.version ?? 0;
      const updatedAt = new Date(item.updatedAt);
      const localTime = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : 0;

      if (item.deleted) {
        if (!existing) return;
        const notSynced = !this.lastSync || localTime > this.lastSync.getTime();
        if (notSynced && localTime > updatedAt.getTime()) {
          // Edited here after the deletion. The next push brings it back.
          this.rebased = true;
          await this.store({ ...existing, id, version: Math.max(localVersion, version + 1) });
        } else {
          await this.db.todos.delete(id);
        }
        return;
      }

      const fields = item.payload ?? item;
      if (existing && localVersion === version && localTime === updatedAt.getTime()) return;

      // An execution on either side counts, or an executed to-do would become due again.
      const execution = fields.executed ? {
        executed: true,
        executedAt: fields.executedAt ? new Date(fields.executedAt) : undefined,
        executionError: fields.executionError ?? '',
      } : {
        executed: existing?.executed ?? false,
        executedAt: existing?.executedAt,
        executionError: existing?.executionError ?? '',
      };

      if (existing && (localVersion > version || localTime > updatedAt.getTime())) {
        const rebase = localVersion <= version;
        if (rebase) this.rebased = true;
        if (rebase || (fields.executed && !existing.executed)) {
          await this.store({ ...existing, ...execution, id, version: rebase ? version + 1 : localVersion });
        }
        return;
      }

      await this.store({
        ...existing,
        id,
        title: fields.title ?? existing?.title ?? '',
        // The other device may not know that this one executed and completed the to-do.
        completed: existing?.executed && !fields.executed ? existing.completed : fields.completed ?? false,
        contactIds: fields.contactIds ?? [],
        dueDate: fields.dueDate ? new Date(fields.dueDate) : undefined,
        autoExecute: fields.autoExecute ?? false,
        executionConfig: plannedInCloud(fields.executionConfig, existing),
        messageId: fields.messageId ?? '',
        ...execution,
        createdAt: existing?.createdAt ?? updatedAt,
        updatedAt,
        version,
      });
    });
  }

  /** The table hooks set the times of a new row and raise a version that does not change. The first write takes that. */
  private async store(todo: DbTodo) {
    await this.db.todos.put({ ...todo, version: -1, updatedAt: new Date(0) });
    await this.db.todos.put(todo);
  }

  private async getLastSync(): Promise<string | null> {
    const setting = await this.db.settings.get(this.storageKey);
    return setting?.value ?? null;
  }

  private async setLastSync(value: string) {
    if (this.db) await settingService.setSetting(this.storageKey, value);
  }
}

export const todoSyncManager = new TodoSyncManager();
