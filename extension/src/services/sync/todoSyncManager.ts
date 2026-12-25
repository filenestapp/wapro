import { startTimer } from '../access';
import { getCurrentDatabase } from '../../utils/database';
import { debugLogger } from '../../utils/debug';
import type { DbTodo } from '../../types/whatsapp';
import { apiClient } from '../apiClient';
import { authService } from '../authService';
import { isCloudSyncRefusal } from '../billingService';
import { currentAccount, currentUser } from '../currentAccount';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { plannedHere, plannedInCloud } from '../todoDevice';
import { inOrder, isNoted, isUnsynced, nextStep, noteDeletion, noteSending, storeSynced, storeUnsynced, wasDeletedAfter } from './todoSyncState';
import type { WAProDatabase } from '../../utils/database/schema';
import type { ModuleSyncResult } from '../appStartupManager';
import { asSharedEdit, createdAtOf, isSharedEdit } from './publicTodos';

const UP_TO_DATE_WAIT_MS = 15_000;
const RECENT_ANSWER_MS = 30_000;
const REQUEST_LIMIT_MS = 60_000;
const PULL_OVERLAP_MS = 60_000;

// A sample of the clock difference can be wrong by half of the time that the answer took.
const PRECISE_ANSWER_MS = 5_000;
const RETRY_MS = 30_000;
const MAX_RETRY_MS = 5 * 60_000;

/** What a sync, upload or deletion started with. It ends after a switch, so to-dos never reach another workspace or account. */
interface Context {
  database: WAProDatabase;
  account: string;
  stop: AbortController;
  /** The user is waiting for this change, so a plan without Cloud Sync opens the upgrade window. */
  promptUpgrade: boolean;
}

const isCurrent = ({ database, account }: Context) => getCurrentDatabase() === database && currentAccount() === account;

function assertCurrent(context: Context) {
  if (!isCurrent(context)) throw new Error('The workspace or account changed during the to-do sync');
}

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
  /** The IDs of the to-dos that the server can never store as they are. A server without this field leaves it out. */
  skipped?: string[] | null;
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
  private readonly contexts = new Set<Context>();
  private active: { context: Context; result: Promise<ModuleSyncResult> } | null = null;
  /** When the current workspace and account last got all changes, by the time the sync started. */
  private answered: { database: WAProDatabase; account: string; time: number } | null = null;
  /** Server time minus the time of this device, and how long that answer took. */
  private clock: { offset: number; took: number } | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RETRY_MS;
  private cancelledRetries = 0;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  /** To-dos that the server cannot store, in the form that was sent. They are not sent again until they change or the panel starts again. */
  private readonly skipped = new Map<string, string>();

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

  /** Sync a little later, after an upload that failed. Goes on until a sync succeeds or does not apply any more. */
  syncSoon(delay = this.retryDelay) {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    const { cancelledRetries } = this;
    this.retryTimer = setTimeout(async () => {
      this.retryTimer = null;
      const failed = !authService.isAuthenticated() ? false : (await this.syncAll()).status === 'failed';
      this.retryDelay = failed ? Math.min(this.retryDelay * 2, MAX_RETRY_MS) : RETRY_MS;
      if (failed && cancelledRetries === this.cancelledRetries) this.syncSoon();
    }, delay);
  }

  /** Sync was turned off. */
  cancelRetry() {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.cancelledRetries += 1;
  }

  /** Do not wait any longer for a sync that failed before, because the network is back. */
  retryNow() {
    if (this.retryTimer !== null) this.syncSoon(0);
  }

  /** When the last sync that got all changes of the current workspace and account started, or 0. */
  succeededAt(): number {
    const last = this.answered;
    return last && last.database === getCurrentDatabase() && last.account === currentAccount() ? last.time : 0;
  }

  /**
   * Whether this device has the latest to-dos, so it can send one. A recent answer of the cloud counts, also when
   * the changes of this device did not reach the cloud. 'off' means that there is no cloud to ask.
   */
  async isUpToDate(): Promise<'synced' | 'failed' | 'off'> {
    if (!authService.isAuthenticated() || !(await isCloudSyncEnabled())) return 'off';
    const recent = () => {
      const age = Date.now() - this.succeededAt();
      return age >= 0 && age < RECENT_ANSWER_MS;
    };
    if (!recent()) await within(UP_TO_DATE_WAIT_MS, this.performSync()).catch(() => undefined);
    return recent() ? 'synced' : 'failed';
  }

  private open(promptUpgrade = false): Context {
    const context = { database: getCurrentDatabase(), account: currentAccount(), stop: new AbortController(), promptUpgrade };
    // The requests of a workspace or account that was left are of no use, and nothing waits for them.
    for (const other of this.contexts) if (!isCurrent(other)) other.stop.abort();
    this.contexts.add(context);
    return context;
  }

  /** A second call for the same workspace and account joins the sync that is running. */
  async performSync(promptUpgrade = false): Promise<ModuleSyncResult> {
    let context: Context;
    try {
      context = this.open(promptUpgrade);
    } catch {
      return { status: 'failed' };
    }
    try {
      while (this.active) {
        const { context: running, result } = this.active;
        if (running.database === context.database && running.account === context.account) return await result;
        await result;
      }
      const result = this.run(context).finally(() => { this.active = null; });
      this.active = { context, result };
      return await result;
    } finally {
      this.contexts.delete(context);
    }
  }

  private async run(context: Context): Promise<ModuleSyncResult> {
    try {
      const time = Date.now();
      const cursor = await this.getCursor(context);
      const serverTime = await this.pullChanges(context, cursor);
      const gotAll = async () => {
        await this.setCursor(context, serverTime);
        this.answered = { database: context.database, account: context.account, time };
      };
      // Without a position the answer leaves deleted to-dos out. The first push asks about all to-dos of this device.
      if (cursor) await gotAll();
      let again = await this.pushTodos(context, { all: !cursor });
      if (!cursor) await gotAll();
      // Another device can change the same to-do between two requests. After three more pushes the next sync tries again.
      for (let push = 1; again; push++) {
        if (push > 3) throw new Error('To-dos keep changing in the cloud');
        again = await this.pushTodos(context);
      }
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.warn('Todo sync failed:', error);
      // Without the plan this also reads the plan again, so the next sync is skipped.
      if (await isCloudSyncRefusal(error)) return { status: 'skipped' };
      return { status: 'failed' };
    }
  }

  /** Send these to-dos after an edit. The cloud refuses one that changed there, and this device takes or merges the change. */
  async upload(ids: string[]): Promise<void> {
    // The time of an edit needs the clock of the server.
    if (!this.clock) await this.performSync(true);
    if (!this.clock) throw new Error('The cloud did not answer');
    const context = this.open(true);
    try {
      for (let push = 0; await this.pushTodos(context, { ids }); push++) {
        if (push === 3) throw new Error('To-dos keep changing in the cloud');
      }
    } finally {
      this.contexts.delete(context);
    }
  }

  /** Delete a to-do of this user in the cloud. */
  async sendDeletion(id: string, user: string): Promise<void> {
    if (currentUser() !== user) throw new Error('The deletion belongs to another user');
    const ended = noteDeletion(id);
    const context = this.open();
    try {
      await inOrder([id], () => this.request(context, `/user/todos/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    } finally {
      ended();
      this.contexts.delete(context);
    }
  }

  /** Every request ends, so a lost connection never blocks the next sync. */
  private async request<TResponse>(context: Context, path: string, options: { method?: 'POST' | 'DELETE'; body?: any } = {}) {
    // Right before the request is sent.
    assertCurrent(context);
    const request = new AbortController();
    const stop = () => request.abort();
    const { signal } = context.stop;
    signal.addEventListener('abort', stop);
    // request() can send it again over HTTP. It must not do so for the next account.
    const onSessionChange = () => { if (currentAccount() !== context.account) stop(); };
    window.addEventListener('auth:session-changed', onSessionChange);
    const stopped = new Promise<never>((_, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('The to-do request was stopped')), { once: true });
    });
    const timer = setTimeout(stop, REQUEST_LIMIT_MS);
    try {
      return await Promise.race([
        apiClient.request<TResponse>(path, { ...options, signal: request.signal, timeout: REQUEST_LIMIT_MS, suppressErrorToast: true, keepPaywallEvent: context.promptUpgrade }),
        stopped,
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      window.removeEventListener('auth:session-changed', onSessionChange);
    }
  }

  /** The time of an edit made here, by the clock of the server. */
  private serverTime(todo: DbTodo): number {
    const time = todo.updatedAt ? new Date(todo.updatedAt).getTime() : 0;
    // The shared settings continue from the time in the cloud, see publicTodos.ts.
    return isSharedEdit(todo) ? time : time + (this.clock?.offset ?? 0);
  }

  private setClock(serverTime: number, asked: number) {
    const took = Date.now() - asked;
    const offset = Math.round(serverTime - asked - took / 2);
    const known = this.clock;
    // A slow answer does not replace a better sample, unless it proves that the clock was changed.
    if (known && took > PRECISE_ANSWER_MS && took > known.took && Math.abs(offset - known.offset) <= (took + known.took) / 2) return;
    this.clock = { offset, took };
  }

  private readonly formOf = ({ version, updatedAt }: DbTodo) => `${version}/${updatedAt ? new Date(updatedAt).getTime() : 0}`;

  private readonly skippedKey = ({ database, account }: Context, id: string) => JSON.stringify([database.name, account, id]);

  /** Push what the cloud does not have. Returns whether a to-do met a change in the cloud and must be pushed again. */
  private async pushTodos(context: Context, { ids, all = false }: { ids?: string[]; all?: boolean } = {}): Promise<boolean> {
    const { todos } = context.database;
    const read = async (keys?: string[]) => (keys ? await todos.bulkGet(keys) : await todos.toArray()).filter((todo): todo is DbTodo =>
      // A to-do of another account on this number stays here.
      !!todo && (all || isUnsynced(todo)) && (!todo.syncedBy || todo.syncedBy === context.account)
      && this.skipped.get(this.skippedKey(context, String(todo.id))) !== this.formOf(todo));
    const wanted = (await read(ids)).map(todo => String(todo.id));
    if (wanted.length === 0) return false;

    return inOrder(wanted, async () => {
      // As they are now: a request before this one can have changed or synced them.
      let rows = await read(wanted);
      if (rows.some(todo => !isNoted(todo, context.account))) {
        await noteSending(context.database, rows, context.account);
        rows = await read(wanted);
      }
      if (rows.length === 0) return false;
      const body: SyncPushPayload = { todos: rows.map(todo => this.toItem(todo)) };
      const asked = nextStep();
      const { data } = await this.request<SyncResponseData>(context, '/user/sync/todos', { method: 'POST', body });

      if (!data) throw new Error('The cloud did not say what it did with the to-dos');
      for (const item of data.synced ?? []) await this.applyRemoteTodo(context, item, asked);
      for (const todo of rows) {
        const id = String(todo.id);
        if (!data.skipped?.includes(id)) continue;
        this.skipped.set(this.skippedKey(context, id), this.formOf(todo));
        debugLogger.warn('The server cannot store this to-do, so it stays on this device:', id);
      }
      let again = false;
      for (const item of data.conflicts ?? []) {
        await this.applyRemoteTodo(context, item, asked);
        const todo = await todos.get(item.id);
        if (todo && isUnsynced(todo)) again = true;
      }
      return again;
    });
  }

  private toItem(todo: DbTodo): SyncPushPayload['todos'][number] {
    return {
      id: String(todo.id),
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
    };
  }

  /** Returns the time of the server at the start of its answer, from which the next pull continues. */
  private async pullChanges(context: Context, cursor?: string): Promise<string> {
    // A write that was still running at that time is in the next answer. A to-do that comes again changes nothing.
    const since = cursor ? `?since=${encodeURIComponent(new Date(Date.parse(cursor) - PULL_OVERLAP_MS).toISOString())}` : '';
    const asked = nextStep();
    const askedAt = Date.now();
    const { data } = await this.request<{ todos: SyncTodoItem[]; serverTime: string }>(context, `/user/sync/todos${since}`);
    const serverTime = Date.parse(data?.serverTime ?? '');
    if (!Number.isFinite(serverTime)) throw new Error('The to-do answer has no server time');
    this.setClock(serverTime, askedAt);
    for (const item of data?.todos ?? []) await this.applyRemoteTodo(context, item, asked);
    return data!.serverTime;
  }

  /** `asked` is the step of the request, see todoSyncState.ts. */
  private async applyRemoteTodo(context: Context, item: SyncTodoItem, asked: number) {
    const { database, account } = context;
    assertCurrent(context);
    // The cloud has it now, for example from another device, so it can take the changes of this one.
    this.skipped.delete(this.skippedKey(context, item.id));
    const user = currentUser();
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
        if (wasDeletedAfter(id, asked)) return;
        const waiting = await database.syncQueue.where('entityId').equals(id)
          .filter(entry => entry.entityType === 'todo' && entry.operationType === 'delete' && entry.payload?.user === user).count();
        if (waiting) return;
      }

      const unsynced = !!existing && isUnsynced(existing);
      // Content of the shared settings gives way to every change in the cloud, and the next start brings it again.
      const sharedEdit = unsynced && isSharedEdit(existing);
      const editedLater = unsynced && !sharedEdit && this.serverTime(existing) > cloudTime;
      const raised = Math.max(localVersion, version + 1);

      if (item.deleted) {
        // Only an edit made here after the deletion brings the to-do back, with the next push.
        if (editedLater) await storeUnsynced(database, { ...existing!, version: raised }, account);
        // It was shared again after the deletion.
        else if (sharedEdit && (existing.sharedAgainAt ?? 0) > cloudTime) {
          await storeUnsynced(database, asSharedEdit({ ...existing, version: raised, updatedAt: new Date(cloudTime + 1) }), account);
        } else await database.todos.delete(id);
        return;
      }

      // The cloud does not have the content of the shared settings yet, and nothing else changed.
      if (sharedEdit && localVersion > version && (!existing.syncedBy || existing.syncedBy === account)) return;

      // An older answer, or nothing new.
      if (existing && !unsynced && existing.syncedBy === account && (localVersion > version || (localVersion === version && existing.syncedTime === cloudTime))) return;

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
        await storeUnsynced(database, { ...existing!, ...execution, completed, version: raised }, account);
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
        createdAt: existing?.createdAt ?? createdAtOf(updatedAt),
        updatedAt,
        version,
      };
      if (existing?.executed && !fields.executed) {
        // The cloud does not have the execution of this device yet.
        await storeUnsynced(database, { ...todo, updatedAt: new Date(), version: version + 1 }, account);
      } else {
        await storeSynced(database, todo, account);
      }
    });
  }

  // `value` is shown as the last sync. Each account on this number has its own position in its cloud data.
  private async getCursor({ database, account }: Context): Promise<string | undefined> {
    const setting: any = await database.settings.get(this.storageKey);
    return setting?.cursors?.[account];
  }

  private async setCursor(context: Context, serverTime: string) {
    assertCurrent(context);
    const { settings } = context.database;
    const setting: any = await settings.get(this.storageKey);
    // Written directly: this belongs to this device and must not reach the cloud settings.
    await settings.put({
      ...setting, key: this.storageKey, value: new Date().toISOString(), updatedAt: new Date(),
      cursors: { ...setting?.cursors, [context.account]: serverTime },
    });
  }
}

export const todoSyncManager = new TodoSyncManager();
