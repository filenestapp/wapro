import { getCurrentDatabase } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbTodo } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { authService } from '../authService';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { plannedHere, plannedInCloud } from '../todoDevice';
import { deletionTime, isUnsynced, storeExactly, storeSynced } from './todoSyncState';
import type { WAProDatabase } from '../../utils/database/schema';
import type { ModuleSyncResult } from '../appStartupManager';

const UP_TO_DATE_WAIT_MS = 15_000;
const RECENT_ANSWER_MS = 30_000;
const REQUEST_LIMIT_MS = 60_000;
const PULL_OVERLAP_MS = 60_000;

const currentUser = () => String(authService.getState().userId ?? '');

async function within<T>(limit: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The cloud did not answer in time')), limit);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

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
  private active: { database: WAProDatabase; user: string; result: Promise<ModuleSyncResult> } | null = null;
  private lastSuccess: { database: WAProDatabase; user: string; time: number } | null = null;
  /** The workspace database and account this sync started with. */
  private syncDb: WAProDatabase | null = null;
  private user = '';
  /** Server time minus the time of this device. */
  private clockOffset = 0;

  /** Stops the sync after a switch, so the to-dos of one workspace or account never reach another. */
  private get db() {
    if (!this.syncDb || getCurrentDatabase() !== this.syncDb || currentUser() !== this.user) {
      throw new Error('The workspace changed during the to-do sync');
    }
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

  /** When the last successful sync of the current workspace and account started, or 0. */
  succeededAt(): number {
    const last = this.lastSuccess;
    return last && last.database === getCurrentDatabase() && last.user === currentUser() ? last.time : 0;
  }

  /**
   * Whether this device has the latest to-dos, so it can send one. A recent answer of the cloud counts.
   * 'off' means that there is no cloud to ask.
   */
  async isUpToDate(): Promise<'synced' | 'failed' | 'off'> {
    if (!authService.isAuthenticated() || !(await isCloudSyncEnabled())) return 'off';
    const age = Date.now() - this.succeededAt();
    if (age >= 0 && age < RECENT_ANSWER_MS) return 'synced';
    try {
      const { status } = await within(UP_TO_DATE_WAIT_MS, this.performSync());
      return status === 'succeeded' ? 'synced' : 'failed';
    } catch {
      return 'failed';
    }
  }

  /** A second call for the same workspace and account joins the sync that is running. */
  async performSync(): Promise<ModuleSyncResult> {
    let database: WAProDatabase;
    try {
      database = getCurrentDatabase();
    } catch {
      return { status: 'failed' };
    }
    const user = currentUser();
    while (this.active) {
      if (this.active.database === database && this.active.user === user) return this.active.result;
      await this.active.result;
    }
    const result = this.run(database, user).finally(() => { this.active = null; });
    this.active = { database, user, result };
    return result;
  }

  private async run(database: WAProDatabase, user: string): Promise<ModuleSyncResult> {
    try {
      this.syncDb = database;
      this.user = user;
      const time = Date.now();
      const cursor = await this.getCursor();
      const serverTime = await this.pullChanges(cursor);
      // Another device can change the same to-do between two requests. After three more pushes the next sync tries again.
      for (let push = 0; await this.pushChanges(!cursor && push === 0); push++) {
        if (push === 3) throw new Error('To-dos keep changing in the cloud');
      }
      await this.setCursor(serverTime);
      this.lastSuccess = { database, user, time };
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Todo sync failed:', error);
      return { status: 'failed' };
    }
  }

  /** Every request ends, so a lost connection never blocks the next sync. */
  private request<TResponse>(path: string, options: { method?: 'POST'; body?: any } = {}) {
    // Throws after a switch, right before the request is sent.
    void this.db;
    return within(REQUEST_LIMIT_MS, apiClient.request<TResponse>(path, { ...options, timeout: REQUEST_LIMIT_MS }));
  }

  /** The time of an edit made here, by the clock of the server. */
  private serverTime(todo: DbTodo): number {
    return (todo.updatedAt ? new Date(todo.updatedAt).getTime() : 0) + this.clockOffset;
  }

  /** Push what the cloud does not have. Returns whether a to-do met a change in the cloud and must be pushed again. */
  private async pushChanges(all: boolean): Promise<boolean> {
    const todos = (await this.db.todos.toArray()).filter(todo =>
      // A to-do of another account on this number stays here.
      (all || isUnsynced(todo)) && (!todo.syncedBy || todo.syncedBy === this.user));
    if (todos.length === 0) return false;

    const body: SyncPushPayload = {
      todos: todos.map(todo => ({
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
        // A synced to-do has the time of the server already.
        updatedAt: new Date(isUnsynced(todo) ? this.serverTime(todo) : todo.syncedTime!).toISOString(),
        version: todo.version || 1,
        deleted: false,
      })),
    };
    const { data } = await this.request<SyncResponseData>('/user/sync/todos', { method: 'POST', body });

    for (const item of data?.synced ?? []) await this.applyRemoteTodo(item);
    let again = false;
    for (const item of data?.conflicts ?? []) {
      await this.applyRemoteTodo(item);
      const todo = await this.db.todos.get(item.id);
      if (todo && isUnsynced(todo)) again = true;
    }
    return again;
  }

  /** Returns the time of the server at the start of its answer, from which the next pull continues. */
  private async pullChanges(cursor?: string): Promise<string> {
    // A write that was still running at that time is in the next answer. A to-do that comes again changes nothing.
    const since = cursor ? `?since=${encodeURIComponent(new Date(Date.parse(cursor) - PULL_OVERLAP_MS).toISOString())}` : '';
    const asked = Date.now();
    const { data } = await this.request<{ todos: SyncTodoItem[]; serverTime: string }>(`/user/sync/todos${since}`);
    const serverTime = Date.parse(data?.serverTime ?? '');
    if (!Number.isFinite(serverTime)) throw new Error('The to-do answer has no server time');
    this.clockOffset = Math.round(serverTime - (asked + Date.now()) / 2);
    for (const item of data?.todos ?? []) await this.applyRemoteTodo(item);
    return data!.serverTime;
  }

  private async applyRemoteTodo(item: SyncTodoItem) {
    const database = this.db;
    // One transaction, so a change by the scheduler or the user cannot fall between the read and the write.
    await database.transaction('rw', database.todos, database.syncQueue, async () => {
      const { id, version } = item;
      const existing = await database.todos.get(id);
      const updatedAt = new Date(item.updatedAt);
      const cloudTime = updatedAt.getTime();
      const localVersion = existing?.version ?? 0;

      if (!existing) {
        if (item.deleted) return;
        // Deleted here, and the cloud does not know it yet or answered before it knew.
        const deletedAt = deletionTime(id);
        if (deletedAt !== undefined && cloudTime <= deletedAt + this.clockOffset) return;
        const waiting = await database.syncQueue.where('entityId').equals(id)
          .filter(entry => entry.entityType === 'todo' && entry.operationType === 'delete').count();
        if (waiting) return;
      }

      const unsynced = !!existing && isUnsynced(existing);
      const editedLater = unsynced && this.serverTime(existing) > cloudTime;
      const raised = Math.max(localVersion, version + 1);

      if (item.deleted) {
        // Only an edit made here after the deletion brings the to-do back, with the next push.
        if (editedLater) await storeExactly(database, { ...existing!, version: raised });
        else await database.todos.delete(id);
        return;
      }

      // An older answer, or nothing new.
      if (existing && !unsynced && (localVersion > version || (localVersion === version && existing.syncedTime === cloudTime))) return;

      const fields = item.payload ?? item;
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

      if (editedLater) {
        // This device did not know the execution, so its edit does not undo the completion either.
        const completed = existing!.completed || (!!fields.executed && !existing!.executed && !!fields.completed);
        await storeExactly(database, { ...existing!, ...execution, completed, version: raised });
        return;
      }

      const todo: DbTodo = {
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
      };
      if (existing?.executed && !fields.executed) {
        // The cloud does not have the execution of this device yet.
        await storeExactly(database, { ...todo, updatedAt: new Date(), version: version + 1 });
      } else {
        await storeSynced(database, todo, this.user);
      }
    });
  }

  // `value` is shown as the last sync. Each account on this number has its own position in its cloud data.
  private async getCursor(): Promise<string | undefined> {
    const setting: any = await this.db.settings.get(this.storageKey);
    return setting?.cursors?.[this.user];
  }

  private async setCursor(serverTime: string) {
    const setting: any = await this.db.settings.get(this.storageKey);
    // Written directly: this belongs to this device and must not reach the cloud settings.
    await this.db.settings.put({
      ...setting, key: this.storageKey, value: new Date().toISOString(), updatedAt: new Date(),
      cursors: { ...setting?.cursors, [this.user]: serverTime },
    });
  }
}

export const todoSyncManager = new TodoSyncManager();
