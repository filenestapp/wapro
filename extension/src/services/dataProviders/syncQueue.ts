import { DbMedia, DbSyncQueue } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { getCurrentDatabase } from '../../utils/database';
import { personFields } from '../../utils/database/hooks';
import type { WAProDatabase } from '../../utils/database/schema';
import { APIError, EMAIL_VERIFICATION_REQUIRED } from '../apiClient';
import { authService } from '../authService';
import { currentAccount, currentUser, isAccount } from '../currentAccount';
import { isAccountEmailUnverified, isCloudSyncRefusal, planAllowsCloudWrite } from '../billingService';
import { changeStarts, deletionStarts } from '../sync/deletedHere';
import { getModuleByKey, isCloudSyncTurnedOn, resetModuleSyncTime } from '../syncTimeManager';
import { onlyRefused, sizeOf } from './ownRequests';
import { addedContact, latest, queuedOperation } from './queuedOperation';
import { moduleOf, recordType } from './recordType';

const RETRY_MS = 30_000;
const MAX_RETRY_MS = 5 * 60_000;
/** After so many failures the user is told that a change still waits. */
const TELL_AFTER = 3;
export const SYNC_QUEUE_EVENT = 'sync:queue-changed';

/** Changes that did not reach the cloud. They wait here until they do, or until the server refuses them. */
interface QueueItem {
  id: string;
  operation: () => Promise<any>;
  operationType: string;
  entityType: string;
  entityId?: string;
  timestamp: number;
  retryCount: number;
  lastError?: string;
  payload?: any;
  /** Only sent again when the user asks for it, or changes the record. */
  refused?: boolean;
  /** Changes with every change that is joined to it, also by another window with the same database. */
  revision?: string;
  /** The record was deleted while this was sent. It is not sent again. */
  dropped?: boolean;
  /** The periodic worker does not send it before. */
  nextTry?: number;
  /** It could not be saved in the database. Call it when it does not wait any more. */
  unsaved?: () => void;
  /** Only this user can send it. For to-dos. */
  user?: string;
  /** Everything else is only sent by this workspace and user, with the database it was saved in. */
  account: string;
  database: WAProDatabase;
}

type Change = Pick<QueueItem, 'operationType' | 'entityType' | 'entityId' | 'account' | 'database' | 'user'>;
type NewQueueItem = Omit<QueueItem, 'retryCount' | 'account' | 'database'> & Partial<Pick<QueueItem, 'account' | 'database'>>;

const userOf = (entityType: string, payload: any): string | undefined => entityType === 'todo' ? payload?.user : undefined;

/** Otherwise it waits until its account is back. */
const mayBeSentNow = (item: QueueItem): boolean => item.entityType === 'todo'
  ? item.user === undefined || item.user === currentUser()
  : item.account === currentAccount() && item.database === getCurrentDatabase();

export const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** The server answered that it does not accept the change, so the same request would fail again. */
export function isRefused(error: unknown): boolean {
  if (!(error instanceof APIError) || error.code === EMAIL_VERIFICATION_REQUIRED) return false;
  // Sign-in expired, timeout, too early, too many requests.
  return error.status >= 400 && error.status < 500 && ![401, 408, 425, 429].includes(error.status);
}

/** The cloud has no such record. It is deleted already, or the sync of its type uploads it as it is now. */
export const isSettled = (operationType: string, error: unknown): boolean =>
  error instanceof APIError && error.status === 404 && operationType !== 'create';

/** Changes several records, so the order matters for all records of the type. */
const isWide = ({ operationType, entityId }: Change) => operationType === 'bulkUpsert' || operationType === 'sync' || entityId === undefined;
const sameOwner = (a: Change, b: Change) => recordType(a.entityType) === recordType(b.entityType)
  && (a.entityType === 'todo' ? a.user === b.user : a.account === b.account) && a.database === b.database;
const sameRecord = (a: Change, b: Change) => sameOwner(a, b) && !isWide(a) && !isWide(b) && a.entityId === b.entityId;
const mustKeepOrder = (a: Change, b: Change) => sameRecord(a, b) || (sameOwner(a, b) && (isWide(a) || isWide(b)));

/** What the user can change of a file in the media library. */
const MEDIA_FIELDS = ['name', 'tags', 'description', 'thumbnailUrl'] as const;
type MediaField = typeof MEDIA_FIELDS[number];

/** What a person changed in a contact or added by hand. */
const isContactEdit = ({ entityType, operationType, payload }: QueueItem): boolean => recordType(entityType) === 'contact'
  && ((operationType === 'update' && personFields(payload?.payload).length > 0) || (operationType === 'create' && !!payload?.contactInfo?.isManual));

/** The later one of these replaces the one before it. */
const REPLACED = ['set', 'toggle', 'incrementUsageCount', 'incrementUsage', 'sync'];
function joined(older: QueueItem, newer: Change, payload: any): any {
  if (older.operationType !== newer.operationType) return null;
  if (REPLACED.includes(newer.operationType)) return payload;
  if (newer.operationType !== 'update') return null;
  // One of them brings a deleted contact back, the other one does not.
  if (!older.payload?.keepDeleted !== !payload?.keepDeleted) return null;
  // One of them does not have the present values of the record.
  if (!older.payload?.own !== !payload?.own) return null;
  // An undefined field means unchanged.
  const changed = Object.fromEntries(Object.entries(payload?.payload ?? {}).filter(([, value]) => value !== undefined));
  return {
    ...older.payload, ...payload,
    payload: { ...older.payload?.payload, ...changed },
    ...(older.payload?.former && { former: older.payload.former }),
    ...(older.payload?.contactInfo && { contactInfo: payload?.contactInfo ?? older.payload.contactInfo }),
  };
}

class SyncQueueManager {
  private queue: QueueItem[] = [];
  private processing: Promise<void> | null = null;
  /** Asked for while a pass was running, which can have gone past the new item. */
  private askedAgain: 'due' | 'all' | null = null;
  private sending: QueueItem | null = null;
  private loaded = new WeakSet<WAProDatabase>();
  private lastTimestamp = 0;
  private processInterval: number = RETRY_MS;
  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    this.startPeriodicProcessing();
  }

  /**
   * 添加项目到队列
   */
  async addToQueue(item: NewQueueItem, payload?: any) {
    // Items are sent in the order of their time, also after a restart.
    this.lastTimestamp = Math.max(item.timestamp || Date.now(), this.lastTimestamp + 1);
    const queueItem: QueueItem = {
      id: item.id,
      operation: item.operation,
      operationType: item.operationType,
      entityType: item.entityType,
      entityId: item.entityId,
      timestamp: this.lastTimestamp,
      lastError: item.lastError,
      payload,
      refused: item.refused || undefined,
      user: userOf(item.entityType, payload),
      account: item.account ?? currentAccount(),
      database: item.database ?? getCurrentDatabase(),
      retryCount: 0
    };
    // Nobody could send it.
    if (queueItem.entityType !== 'todo' && !isAccount(queueItem.account)) return;

    await this.saveUnsaved();
    // 保存到数据库并获取生成的 ID
    try {
      if (await this.joinWithLast(queueItem)) return;
      try {
        await this.saveQueueToDatabase(queueItem, payload);
      } catch (error) {
        debugLogger.error('Failed to save queue item to database:', error);
        // It is sent all the same, unless the app closes before that.
        queueItem.unsaved = changeStarts(queueItem.account, queueItem.entityType, queueItem.entityId ?? '');
      }
      // Loaded from the database in between.
      if (!this.queue.some(({ id }) => id === queueItem.id)) this.queue.push(queueItem);
      if (queueItem.operationType === 'delete') await this.dropOlder(queueItem);
      debugLogger.log(`Added ${item.operationType} ${item.entityType} to sync queue with ID: ${queueItem.id}`);
      if (queueItem.refused) this.announce();
    } catch (error) {
      debugLogger.error('Failed to add an item to the sync queue:', error);
    }
  }

  /** Also while nothing is sent, or the changes would be gone after a restart. */
  private async saveUnsaved(): Promise<void> {
    for (const item of this.queue.filter(({ unsaved }) => unsaved)) {
      try {
        await this.saveQueueToDatabase(item, item.payload);
      } catch {
        // Another one can be smaller.
        continue;
      }
      const isSaved = item.unsaved;
      item.unsaved = undefined;
      isSaved?.();
      // Sent, or changed again, in between.
      if (this.queue.includes(item)) await this.saveState(item);
      else await this.remove(item);
    }
  }

  /** A long time without a connection must not fill the database with changes of the same record. */
  private async joinWithLast(item: QueueItem): Promise<boolean> {
    if (item.refused) return false;
    const last = this.queue.filter(other => mustKeepOrder(other, item)).at(-1);
    if (!last || last.refused || last === this.sending) return false;
    const payload = joined(last, item, item.payload);
    const operation = payload && queuedOperation({ ...last, payload });
    if (!operation) return false;
    const known = last.revision;
    // Before the write, so that a request that starts meanwhile already sends both.
    last.payload = payload;
    last.operation = operation;
    last.revision = item.id;
    if (last.unsaved) return true;
    const { syncQueue: table } = last.database;
    const isSaved = await last.database.transaction('rw', table, async () => {
      const row = await table.get(last.id);
      // Another window joined a change meanwhile.
      const all = row && row.revision !== known ? joined({ ...last, payload: row.payload }, item, item.payload) : payload;
      if (!row) return false;
      if (!all) {
        this.take(last, row);
        return null;
      }
      if (all !== payload) this.take(last, { payload: all, revision: item.id });
      await table.update(last.id, { payload: all, revision: item.id });
      return true;
    });
    // Another window has sent or dropped the older one. The new one waits by itself.
    if (isSaved === false && last !== this.sending) this.queue = this.queue.filter(other => other !== last);
    return !!isSaved;
  }

  private take(item: QueueItem, { payload, revision }: Pick<DbSyncQueue, 'payload' | 'revision'>): void {
    item.payload = payload;
    item.revision = revision;
    item.operation = queuedOperation(item) ?? item.operation;
  }

  /** Removes what was sent. False: another window has joined a change to it meanwhile, which still has to be sent. */
  private async removeSent(item: QueueItem, sent?: string): Promise<boolean> {
    if (item.unsaved) {
      await this.remove(item);
      return true;
    }
    const { syncQueue: table } = item.database;
    try {
      const newer = await item.database.transaction('rw', table, async () => {
        const row = await table.get(item.id);
        if (row && row.revision !== sent) return row;
        await table.delete(item.id);
        return undefined;
      });
      if (newer) {
        this.take(item, newer);
        return false;
      }
    } catch (error) {
      // The database of one item can be closed.
      debugLogger.error('Failed to remove an item from the database:', error);
    }
    this.queue = this.queue.filter(other => other !== item);
    return true;
  }

  /**
   * Whether a new change has to go through the queue, because an older one of the same record has not arrived.
   * A refused one is sent again before it: the user may have corrected the record.
   */
  async mustWait(change: Change): Promise<boolean> {
    await this.load();
    if (this.sending && mustKeepOrder(this.sending, change)) return true;
    // A deletion needs none of the older changes.
    const single = change.operationType === 'delete' && !isWide(change);
    if (this.queue.some(item => !item.refused && mustKeepOrder(item, change) && !(single && sameRecord(item, change)))) return true;
    if (single) return false;
    const refused = this.queue.filter(item => item.refused && sameRecord(item, change));
    await this.resume(refused);
    return refused.length > 0;
  }

  /** The changes of a file that its waiting deletion replaces. They are needed if the file is added again before that is sent. */
  private async noteUnsent(changes: QueueItem[]): Promise<void> {
    for (const change of changes) {
      if (change.entityType !== 'media' || change.operationType !== 'update') continue;
      const deletion = this.queue.filter(item => item.operationType === 'delete' && sameRecord(item, change)).at(-1);
      if (!deletion) continue;
      const fields = MEDIA_FIELDS.filter(field => change.payload?.payload?.[field] !== undefined);
      deletion.payload = { ...deletion.payload, unsent: [...new Set([...(deletion.payload.unsent ?? []), ...fields])] };
      await this.saveState(deletion);
    }
  }

  /** After a deletion the older changes of the record are not needed any more. `keepDeletions`: except for older deletions. */
  async dropOlder(deletion: Change & { id?: string }, keepDeletions = false): Promise<void> {
    await this.load();
    const older = this.queue.filter(item => item.id !== deletion.id && item !== this.sending && sameRecord(item, deletion)
      && !(keepDeletions && item.operationType === 'delete'));
    const { sending } = this;
    if (sending && sending.id !== deletion.id && sending.operationType !== 'delete' && sameRecord(sending, deletion)) sending.dropped = true;
    await this.noteUnsent(older);
    for (const item of older) await this.remove(item);
    if (older.length) this.announce();
  }

  /**
   * The user added a deleted file again. Its waiting deletion would delete the new entry too, as both list the same
   * file. Returns the deleted entry, which is on this device again, and which of its changes were never sent.
   */
  async takeBackMediaDeletion({ url, checksum }: Partial<DbMedia>): Promise<{ entry: DbMedia; unsent: MediaField[] } | undefined> {
    await this.load();
    const isSameFile = (entry?: DbMedia) => !!entry && ((!!url && entry.url === url) || (!!checksum && entry.checksum === checksum));
    const deletions = this.queue.filter(item => item !== this.sending && item.operationType === 'delete' &&
      item.entityType === 'media' && isSameFile(item.payload?.entry) && mayBeSentNow(item));
    if (!deletions.length) return undefined;
    const { entry, unsent = [] } = deletions[0].payload;
    // First here, so that it is not lost if the browser closes in between.
    await deletions[0].database.media.put(entry);
    for (const item of deletions) await this.remove(item);
    this.announce();
    return { entry, unsent };
  }

  /**
   * Call it before a contact changes here. A waiting change is sent with the present values of the contact. One that
   * waits for its own sign-in keeps the values that it was made with.
   */
  async keepWaitingValues(id: string, account = currentAccount()): Promise<void> {
    await this.load();
    const database = getCurrentDatabase();
    const others = this.queue.filter(item => recordType(item.entityType) === 'contact' && ['create', 'update'].includes(item.operationType)
      && item.entityId === id && item.database === database && item.account !== account && !item.payload.own);
    const row = others.length > 0 && await database.contacts.get(id);
    if (!row) return;
    for (const item of others) {
      item.payload = item.operationType === 'create' ? { ...addedContact(row, item.payload), own: true } : {
        ...item.payload,
        payload: latest(item.payload.payload, row.customData ?? {}),
        contactInfo: item.payload.contactInfo && row.contactInfo,
        own: true,
      };
      item.operation = queuedOperation(item)!;
      await this.saveState(item);
    }
  }

  private async resume(items: QueueItem[]): Promise<void> {
    for (const item of items) {
      item.refused = false;
      item.nextTry = 0;
      await this.saveState(item);
    }
    if (items.length) this.announce();
  }

  /**
   * 处理队列中的所有项目
   */
  async processQueue(onlyDue = false): Promise<void> {
    if (this.processing) {
      this.askedAgain = onlyDue ? this.askedAgain ?? 'due' : 'all';
      return this.processing;
    }
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping sync queue processing');
      return;
    }

    this.processing = this.runPasses(onlyDue).finally(() => {
      this.processing = null;
      this.announce();
    });
    return this.processing;
  }

  private async runPasses(onlyDue: boolean): Promise<void> {
    await this.load();
    do {
      this.askedAgain = null;
      if (this.queue.length === 0 || !(await isCloudSyncTurnedOn())) return;
      debugLogger.log(`Processing sync queue with ${this.queue.length} items`);
      await this.sendItems(onlyDue);
      onlyDue = this.askedAgain === 'due';
    } while (this.askedAgain);
    debugLogger.log(`Queue processing completed. ${this.queue.length} items remaining`);
  }

  private async sendItems(onlyDue: boolean): Promise<void> {
    const waiting: QueueItem[] = [];
    for (const item of [...this.queue]) {
      if (item.refused || !this.queue.includes(item) || !mayBeSentNow(item)) continue;
      // A change of many records that keeps failing must not hold up all others.
      const holdUpLater = () => { if (!(isWide(item) && item.retryCount >= TELL_AFTER)) waiting.push(item); };
      if (waiting.some(older => mustKeepOrder(older, item)) || (onlyDue && (item.nextTry ?? 0) > Date.now())) {
        holdUpLater();
        continue;
      }
      // The change is saved locally. Keeping it here could overwrite newer data after an upgrade, except for the edits
      // of a contact, which change only their own fields.
      if (!planAllowsCloudWrite(item.operationType, item.entityType)) {
        if (!isAccountEmailUnverified() && !isContactEdit(item)) await this.remove(item);
        continue;
      }
      this.sending = item;
      const deletionEnds = item.operationType === 'delete' && item.entityId ? deletionStarts(item.account, item.entityType, item.entityId) : undefined;
      try {
        // Another tab can have sent it.
        const row = item.unsaved ? undefined : await item.database.syncQueue.get(item.id);
        if (!row && !item.unsaved) {
          this.queue = this.queue.filter(other => other !== item);
          continue;
        }
        // Another tab can have joined a change.
        if (row && row.revision !== item.revision) this.take(item, row);
        if (!mayBeSentNow(item)) continue;
        const { revision } = item;
        await item.operation();
        if (!(await this.removeSent(item, revision))) this.askedAgain ??= 'due';
        debugLogger.log(`Successfully synced ${item.operationType} ${item.entityType}`);
      } catch (error) {
        // The account changed during the request.
        if (!mayBeSentNow(item)) continue;
        if (await isCloudSyncRefusal(error)) {
          if (isContactEdit(item)) {
            item.nextTry = Date.now() + MAX_RETRY_MS;
            holdUpLater();
          } else await this.remove(item);
          continue;
        }
        if (isSettled(item.operationType, error)) {
          await this.remove(item);
          continue;
        }
        item.lastError = errorText(error);
        item.retryCount++;
        item.refused = isRefused(error);
        item.payload = onlyRefused(item.payload, error);
        item.operation = queuedOperation(item) ?? item.operation;
        item.nextTry = Date.now() + Math.min(RETRY_MS * 2 ** (item.retryCount - 1), MAX_RETRY_MS);
        await this.saveState(item);
        if (!item.refused) holdUpLater();
        debugLogger.warn(`${item.refused ? 'Refused' : `Try ${item.retryCount} failed`}: ${item.operationType} ${item.entityType}:`, error);
      } finally {
        if (item.dropped && this.queue.includes(item)) {
          await this.noteUnsent([item]);
          await this.remove(item);
        }
        deletionEnds?.();
        this.sending = null;
      }
    }
  }

  private async remove(item: QueueItem): Promise<void> {
    // First from the database, or it would be loaded again.
    try {
      await item.database.syncQueue.delete(item.id);
    } catch (error) {
      // The database of one item can be closed.
      debugLogger.error('Failed to remove an item from the database:', error);
    }
    this.queue = this.queue.filter(other => other !== item);
    item.unsaved?.();
  }

  /** Remove an item that was sent outside the queue. */
  async removeFromQueue(id: string): Promise<void> {
    const item = this.queue.find(other => other.id === id);
    if (item) await this.remove(item);
  }

  /** What the user should know about, for the current workspace and user. */
  async getUnsynced(): Promise<{ waiting: number; refused: Array<{ module: string; count: number }> }> {
    await this.load();
    const mine = this.queue.filter(mayBeSentNow);
    const refused = new Map<string, number>();
    for (const item of mine.filter(({ refused }) => refused)) {
      const module = moduleOf(recordType(item.entityType));
      refused.set(module, (refused.get(module) ?? 0) + sizeOf(item.operationType, item.payload));
    }
    return {
      waiting: mine.filter(item => !item.refused && item.retryCount >= TELL_AFTER).length,
      refused: [...refused].map(([module, count]) => ({ module, count })),
    };
  }

  async retryRefused(): Promise<void> {
    await this.resume(this.queue.filter(item => item.refused && mayBeSentNow(item)));
    await this.processQueue();
  }

  /** The changes stay on this device only. Records whose deletion is given up come back with the next sync. */
  async dismissRefused(): Promise<void> {
    const refused = this.queue.filter(item => item.refused && mayBeSentNow(item));
    for (const item of refused) await this.remove(item);
    // The syncs meanwhile left these records out, and would not ask for them again.
    const deleted = refused.filter(({ operationType }) => operationType === 'delete');
    for (const key of new Set(deleted.map(({ entityType }) => moduleOf(recordType(entityType))))) {
      const module = getModuleByKey(key);
      if (module) await resetModuleSyncTime(module);
    }
    this.announce();
  }

  private announce() {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
  }

  /**
   * 启动定期处理
   */
  private startPeriodicProcessing() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }

    this.intervalId = setInterval(() => {
      void this.saveUnsaved();
      this.processQueue(true).catch(error => {
        debugLogger.error('Error during periodic queue processing:', error);
      });
    }, this.processInterval);
  }

  /**
   * 停止定期处理
   */
  stopPeriodicProcessing() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * 清空队列
   */
  async clearQueue() {
    for (const { unsaved } of this.queue) unsaved?.();
    this.queue = [];

    // 清空数据库中的队列
    try {
      await getCurrentDatabase().syncQueue.clear();
      debugLogger.log('Sync queue cleared from database');
    } catch (error) {
      debugLogger.error('Failed to clear sync queue from database:', error);
    }

    debugLogger.log('Sync queue cleared');
  }

  /**
   * 获取队列大小
   */
  getQueueSize(): number {
    return this.queue.length;
  }

  /**
   * 获取最后同步尝试时间
   */
  getLastSyncAttempt(): number | null {
    if (this.queue.length === 0) return null;
    return Math.max(...this.queue.map(item => item.timestamp));
  }

  /**
   * 获取队列状态
   */
  getQueueStatus() {
    return {
      size: this.queue.length,
      processing: this.processing,
      items: this.queue.map(item => ({
        operationType: item.operationType,
        entityType: item.entityType,
        entityId: item.entityId,
        retryCount: item.retryCount,
        timestamp: item.timestamp,
        lastError: item.lastError
      }))
    };
  }

  /**
   * 保存单个队列项到数据库
   */
  private async saveQueueToDatabase(item: QueueItem, payload?: any): Promise<string> {
    const serializedItem: DbSyncQueue = {
      id: item.id,
      operationType: item.operationType,
      entityType: item.entityType,
      entityId: item.entityId,
      timestamp: item.timestamp,
      retryCount: item.retryCount,
      lastError: item.lastError,
      payload: payload,
      account: item.account,
      refused: item.refused,
      revision: item.revision
    };

    const id = await item.database.syncQueue.add(serializedItem);
    return id as string;
  }

  private async saveState(item: QueueItem): Promise<void> {
    const { database, id, retryCount, lastError, refused, payload } = item;
    try {
      await database.transaction('rw', database.syncQueue, async () => {
        const row = await database.syncQueue.get(id);
        // Another window has joined a change to it, so this payload is not complete.
        const isOld = !!row && row.revision !== item.revision;
        if (isOld) this.take(item, row);
        await database.syncQueue.update(id, { retryCount, lastError, refused, ...(!isOld && { payload }) });
      });
    } catch (error) {
      debugLogger.error('Failed to update a queue item in the database:', error);
    }
  }

  /** The items of the current database. Once, unless a start or a reconnection asks for it. */
  private async load(again = false): Promise<void> {
    const database = getCurrentDatabase();
    if (!again && this.loaded.has(database)) return;
    let items: DbSyncQueue[];
    try {
      items = await database.syncQueue.toArray();
    } catch (error) {
      // Not open yet. The next call tries again.
      debugLogger.warn('Failed to read the sync queue:', error);
      return;
    }

    // Nothing is awaited in this loop, or an item that was sent meanwhile would be added again.
    const unusable: string[] = [];
    for (const item of items) {
      if (this.queue.some(({ id, database: own }) => id === item.id && own === database)) continue;
      // Without an account nobody may send it.
      const operation = item.entityType === 'todo' || isAccount(item.account) ? queuedOperation(item) : null;
      if (!operation) {
        debugLogger.warn(`Could not rebuild operation for ${item.operationType} ${item.entityType}`);
        unusable.push(item.id);
        continue;
      }
      // Without the one from a closed connection to the same database.
      this.queue = [...this.queue.filter(({ id }) => id !== item.id), {
        ...item,
        operation,
        user: userOf(item.entityType, item.payload),
        account: item.account ?? '',
        database
      }];
    }
    this.queue.sort((a, b) => a.timestamp - b.timestamp);
    this.loaded.add(database);
    // 删除无法重建的项目
    await database.syncQueue.bulkDelete(unusable);
  }

  /**
   * 重新构建队列项的操作函数
   * 在 APP 初始化时调用，从数据库恢复队列并重建操作
   */
  async rebuildOperationsFromDatabase(): Promise<void> {
    try {
      await this.load(true);
      // 立即处理一次队列
      await this.processQueue();
    } catch (error) {
      debugLogger.error('Failed to rebuild operations from database:', error);
    }
  }

  /**
   * 设置处理间隔
   */
  setProcessInterval(processInterval: number) {
    this.processInterval = processInterval;
    this.startPeriodicProcessing(); // 重启定时器
  }
}

// 导出单例实例
export const syncQueue = new SyncQueueManager();
