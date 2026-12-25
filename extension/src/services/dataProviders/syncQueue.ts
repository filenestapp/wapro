import { startTimer } from '../access';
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
  /** It is being saved after all. */
  saving?: Promise<void>;
  /** Only this user can send it. For to-dos. */
  user?: string;
  /** Everything else is only sent by this workspace and user, with the database it was saved in. */
  account: string;
  database: WAProDatabase;
}

type Change = Pick<QueueItem, 'operationType' | 'entityType' | 'entityId' | 'account' | 'database' | 'user'>;
type Saved = Pick<DbSyncQueue, 'payload' | 'revision' | 'refused' | 'retryCount' | 'lastError'>;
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

/**
 * The cloud only gets the difference between the former tags and the new ones, and it may have got the older change
 * already. So what the newer one adds or removes must be part of the difference in any case.
 */
function formerTags(older: any, newer: any): string[] | undefined {
  const [first, before] = [older?.former?.customTags, newer?.former?.customTags];
  const after = newer?.payload?.customTags;
  if (!after || !before) return first;
  if (!older?.payload?.customTags || !first) return before;
  return [...new Set([...first, ...before.filter((tag: string) => !after.includes(tag))])]
    .filter(tag => !after.includes(tag) || before.includes(tag));
}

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
    ...(older.payload?.former && { former: { ...older.payload.former, customTags: formerTags(older.payload, payload) } }),
    ...(older.payload?.contactInfo && { contactInfo: payload?.contactInfo ?? older.payload.contactInfo }),
  };
}

class SyncQueueManager {
  private queue: QueueItem[] = [];
  private processing: Promise<void> | null = null;
  /** Asked for while a pass was running, which can have gone past the new item. */
  private askedAgain: 'due' | 'all' | null = null;
  private sending: QueueItem | null = null;
  /** Changes that failed after their file was deleted, whose deletion does not wait here yet. */
  private failed: Array<Change & { payload: any }> = [];
  /** Changes that are sent without waiting here. */
  private direct = new Set<Change & { payload: any; timestamp: number }>();
  private loaded = new WeakSet<WAProDatabase>();
  private lastTimestamp = 0;
  private processInterval: number = RETRY_MS;
  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    this.startPeriodicProcessing();
  }

  /** Ask for it when a change is made. The changes are sent in this order, also after a restart. */
  nextTimestamp(): number {
    this.lastTimestamp = Math.max(Date.now(), this.lastTimestamp + 1);
    return this.lastTimestamp;
  }

  /**
   * 添加项目到队列
   */
  async addToQueue(item: NewQueueItem, payload?: any) {
    const queueItem: QueueItem = {
      id: item.id,
      operation: item.operation,
      operationType: item.operationType,
      entityType: item.entityType,
      entityId: item.entityId,
      timestamp: item.timestamp,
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

    await this.loadBefore(queueItem);
    await this.saveUnsaved();
    // 保存到数据库并获取生成的 ID
    try {
      if (await this.joinWithNeighbour(queueItem) || await this.isRepeated(queueItem)) return;
      try {
        await this.saveQueueToDatabase(queueItem, payload);
      } catch (error) {
        debugLogger.error('Failed to save queue item to database:', error);
        // It is sent all the same, unless the app closes before that.
        queueItem.unsaved = changeStarts(queueItem.account, queueItem.entityType, queueItem.entityId ?? '');
      }
      // Loaded from the database in between.
      if (!this.queue.some(({ id }) => id === queueItem.id)) this.queue.push(queueItem);
      this.queue.sort((a, b) => a.timestamp - b.timestamp);
      if (queueItem.operationType === 'delete') await this.dropOlder(queueItem);
      debugLogger.log(`Added ${item.operationType} ${item.entityType} to sync queue with ID: ${queueItem.id}`);
      if (queueItem.refused) this.announce();
    } catch (error) {
      debugLogger.error('Failed to add an item to the sync queue:', error);
    }
  }

  /** Also while nothing is sent, or the changes would be gone after a restart. */
  private async saveUnsaved(): Promise<void> {
    for (const item of this.queue.filter(({ unsaved, saving }) => unsaved && !saving)) {
      let ends!: () => void;
      item.saving = new Promise(resolve => { ends = resolve; });
      try {
        await this.saveQueueToDatabase(item, item.payload);
        const isSaved = item.unsaved;
        item.unsaved = undefined;
        isSaved?.();
      } catch {
        // Another one can be smaller.
        continue;
      } finally {
        item.saving = undefined;
        ends();
      }
      // The queue was cleared in between.
      if (!this.queue.includes(item)) await this.remove(item);
    }
  }

  /**
   * The only way to change or remove a change that waits: other windows and requests do it too. `change` gets what is
   * saved now and returns what is different, 'remove', or nothing. It is known here only after it was saved, so if this
   * throws, nothing has changed.
   */
  private async edit(item: QueueItem, change: (saved: Saved) => Partial<Saved> | 'remove' | undefined): Promise<'changed' | 'removed' | 'kept' | 'gone'> {
    while (item.saving) await item.saving;
    let row: Saved | undefined;
    const run = (saved: Saved) => {
      const result = change(saved);
      if (!result || result === 'remove') return result;
      // A request that is sent meanwhile did not have this.
      const isNew = 'payload' in result || result.refused === false;
      return { ...result, ...(isNew && { revision: authService.generateUniqueId('syncQueue') }) };
    };
    let result: ReturnType<typeof run>;
    if (item.unsaved) {
      row = this.queue.includes(item) ? item : undefined;
      result = row && run(row);
    } else {
      const { syncQueue: table } = item.database;
      await item.database.transaction('rw', table, async () => {
        row = await table.get(item.id);
        result = row && run(row);
        if (result === 'remove') await table.delete(item.id);
        else if (result) await table.update(item.id, result);
      });
    }
    if (!row || result === 'remove') {
      this.forget(item);
      return row ? 'removed' : 'gone';
    }
    const { payload, revision, refused } = { ...row, ...result };
    if (revision !== item.revision) {
      Object.assign(item, { payload, revision });
      item.operation = queuedOperation(item) ?? item.operation;
    }
    item.refused = refused;
    return result ? 'changed' : 'kept';
  }

  private forget(item: QueueItem): void {
    this.queue = this.queue.filter(other => other !== item);
    item.unsaved?.();
    item.unsaved = undefined;
  }

  /** A long time without a connection must not fill the database with changes of the same record. */
  private async joinWithNeighbour(item: QueueItem): Promise<boolean> {
    if (item.refused) return false;
    const others = this.queue.filter(other => mustKeepOrder(other, item));
    // Usually this change is the newest one. A request that failed late can be older than what was queued meanwhile.
    const next = others.find(other => other.timestamp > item.timestamp);
    const other = next ?? others.at(-1);
    if (!other || other.refused) return false;
    try {
      return await this.edit(other, saved => {
        if (other === this.sending || saved.refused) return undefined;
        const queued = { ...other, payload: saved.payload };
        const payload = next ? joined(item, queued, saved.payload) : joined(queued, item, item.payload);
        return payload && queuedOperation({ ...other, payload }) ? { payload } : undefined;
      }) === 'changed';
    } catch (error) {
      debugLogger.warn('A change waits by itself, because it could not be joined to the one before it:', error);
      return false;
    }
  }

  /** A deletion whose request failed late, after the record was deleted again: only the newer deletion waits. */
  private async isRepeated(item: QueueItem): Promise<boolean> {
    const isNewer = (other: QueueItem) => other.operationType === 'delete' && other.timestamp > item.timestamp && sameRecord(other, item);
    if (item.operationType !== 'delete' || !this.queue.some(isNewer)) return false;
    await this.noteUnsent([item]);
    return this.queue.some(isNewer);
  }

  /**
   * Whether a new change has to go through the queue, because an older one of the same record has not arrived.
   * A refused one is sent again before it: the user may have corrected the record.
   */
  async mustWait(change: Change & { timestamp: number }): Promise<boolean> {
    await this.loadBefore(change);
    if (this.sending && mustKeepOrder(this.sending, change)) return true;
    // A deletion needs none of the older changes.
    const single = change.operationType === 'delete' && !isWide(change);
    if (this.queue.some(item => !item.refused && mustKeepOrder(item, change) && !(single && sameRecord(item, change)))) return true;
    if (single) return false;
    const refused = this.queue.filter(item => item.refused && sameRecord(item, change));
    await this.resume(refused);
    return refused.length > 0;
  }

  /**
   * The changes of a file that its waiting deletion replaces, also an earlier deletion: only that one knows the entry. They
   * are needed if the file is added again before the deletion is sent.
   */
  private async noteUnsent(changes: Array<Change & { payload?: any }>): Promise<void> {
    for (const change of changes) {
      if (change.entityType !== 'media' || !['update', 'delete'].includes(change.operationType)) continue;
      const deletion = this.queue.filter(item => item.operationType === 'delete' && sameRecord(item, change)).at(-1);
      if (!deletion || deletion === change) continue;
      const { payload: older } = change;
      const fields: MediaField[] = change.operationType === 'delete' ? older?.unsent ?? []
        : MEDIA_FIELDS.filter(field => older?.payload?.[field] !== undefined);
      try {
        await this.edit(deletion, ({ payload }) => ({ payload: {
          ...payload,
          ...(!payload.entry && older?.entry && { entry: older.entry, deletedAt: older.deletedAt }),
          unsent: [...new Set([...(payload.unsent ?? []), ...fields])],
        } }));
      } catch (error) {
        debugLogger.error('Failed to note the changes of a deleted file:', error);
      }
    }
  }

  /** Call the returned function when the request has ended. */
  sendingStarts(change: Change & { payload: any; timestamp: number }): () => void {
    this.direct.add(change);
    return () => { this.direct.delete(change); };
  }

  /** A change was not sent, and its record was deleted meanwhile. */
  async noteFailed(change: Change, payload: any): Promise<void> {
    await this.load();
    const isWaiting = this.queue.some(item => item.operationType === 'delete' && sameRecord(item, change));
    if (isWaiting) await this.noteUnsent([{ ...change, payload }]);
    // The deletion is still being sent. If that fails, it is needed.
    else if (change.entityType === 'media') this.failed.push({ ...change, payload });
  }

  /** After a deletion the older changes of the record are not needed any more. `keepDeletions`: except for older deletions. */
  async dropOlder(deletion: Change & { timestamp: number }, keepDeletions = false): Promise<void> {
    await this.loadBefore(deletion);
    const isOlder = (item: QueueItem) => item.timestamp < deletion.timestamp && sameRecord(item, deletion);
    const older = this.queue.filter(item => item !== this.sending && isOlder(item) && !(keepDeletions && item.operationType === 'delete'));
    const { sending } = this;
    const isSending = !!sending && isOlder(sending);
    if (isSending && sending.operationType !== 'delete') sending.dropped = true;
    const failed = this.failed.filter(change => sameRecord(change, deletion));
    this.failed = this.failed.filter(change => !failed.includes(change));
    const direct = [...this.direct].filter(change => change.timestamp < deletion.timestamp && sameRecord(change, deletion));
    // The file can be added again before it is known whether those that are being sent arrive.
    await this.noteUnsent([...older, ...(isSending ? [sending] : []), ...direct, ...failed]);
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
    const found = this.queue.filter(item => item !== this.sending && item.operationType === 'delete' &&
      item.entityType === 'media' && isSameFile(item.payload?.entry) && mayBeSentNow(item));
    const deletions: QueueItem[] = [];
    // Another window can have sent it, or noted more changes.
    for (const item of found) if (await this.edit(item, () => undefined) !== 'gone' && item !== this.sending) deletions.push(item);
    if (!deletions.length) return undefined;
    const { entry } = deletions[0].payload;
    const unsent = [...new Set(deletions.flatMap(({ payload }) => payload.unsent ?? []))];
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
      // Without this the change here must not be made either.
      await this.edit(item, ({ payload }) => payload.own ? undefined : {
        payload: item.operationType === 'create' ? { ...addedContact(row, payload), own: true } : {
          ...payload,
          payload: latest(payload.payload, row.customData ?? {}),
          contactInfo: payload.contactInfo && row.contactInfo,
          own: true,
        },
      });
    }
  }

  private async resume(items: QueueItem[]): Promise<void> {
    for (const item of items) {
      try {
        await this.edit(item, () => ({ refused: false }));
        item.nextTry = 0;
      } catch (error) {
        debugLogger.error('Failed to update a queue item in the database:', error);
      }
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
      if (this.queue.length === 0 || !(await isCloudSyncTurnedOn()) || !authService.isNumberConfirmed()) return;
      debugLogger.log(`Processing sync queue with ${this.queue.length} items`);
      await this.sendItems(onlyDue);
      onlyDue = this.askedAgain === 'due';
    } while (this.askedAgain);
    debugLogger.log(`Queue processing completed. ${this.queue.length} items remaining`);
  }

  private async sendItems(onlyDue: boolean): Promise<void> {
    const waiting: QueueItem[] = [];
    // The account or its connection to the number can change while the queue is sent. That is no failed try.
    const maySend = (item: QueueItem) => mayBeSentNow(item) && authService.isNumberConfirmed();
    // Another window can have made it one.
    const isNoContactEdit = (item: QueueItem) => ({ payload }: Saved) => !isContactEdit({ ...item, payload });
    for (const item of [...this.queue]) {
      if (item.refused || !this.queue.includes(item) || !maySend(item)) continue;
      // A change of many records that keeps failing must not hold up all others.
      const holdUpLater = () => { if (!(isWide(item) && item.retryCount >= TELL_AFTER)) waiting.push(item); };
      if (waiting.some(older => mustKeepOrder(older, item)) || (onlyDue && (item.nextTry ?? 0) > Date.now())) {
        holdUpLater();
        continue;
      }
      // The change is saved locally. Keeping it here could overwrite newer data after an upgrade, except for the edits
      // of a contact, which change only their own fields.
      if (!planAllowsCloudWrite(item.operationType, item.entityType)) {
        if (!isAccountEmailUnverified()) await this.remove(item, isNoContactEdit(item));
        continue;
      }
      this.sending = item;
      let sent = item.revision;
      const isSent = ({ revision }: Saved) => revision === sent;
      const deletionEnds = item.operationType === 'delete' && item.entityId ? deletionStarts(item.account, item.entityType, item.entityId) : undefined;
      try {
        // Another tab can have sent it, joined a change, or got a refusal.
        if (await this.edit(item, () => undefined) === 'gone' || item.refused || !maySend(item)) continue;
        sent = item.revision;
        await item.operation();
        if (!(await this.remove(item, isSent))) this.askedAgain ??= 'due';
        debugLogger.log(`Successfully synced ${item.operationType} ${item.entityType}`);
      } catch (error) {
        if (!maySend(item)) continue;
        if (await isCloudSyncRefusal(error)) {
          if (!(await this.remove(item, isNoContactEdit(item)))) {
            item.nextTry = Date.now() + MAX_RETRY_MS;
            holdUpLater();
          }
          continue;
        }
        if (isSettled(item.operationType, error)) {
          if (!(await this.remove(item, isSent))) this.askedAgain ??= 'due';
          continue;
        }
        item.lastError = errorText(error);
        item.retryCount++;
        item.nextTry = Date.now() + Math.min(RETRY_MS * 2 ** (item.retryCount - 1), MAX_RETRY_MS);
        const { retryCount, lastError } = item;
        const isRefusal = isRefused(error);
        try {
          await this.edit(item, saved => {
            const payload = isSent(saved) ? onlyRefused(saved.payload, error) : saved.payload;
            return { retryCount, lastError, ...(isRefusal && isSent(saved) && { refused: true }), ...(payload !== saved.payload && { payload }) };
          });
        } catch (failure) {
          debugLogger.error('Failed to update a queue item in the database:', failure);
          item.refused = isRefusal;
        }
        if (isRefusal && !item.refused) {
          // Not the change that was joined to it meanwhile.
          item.nextTry = 0;
          this.askedAgain ??= 'due';
        }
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

  /** False: it still waits, because what is saved is not what `isMeant` asks for. */
  private async remove(item: QueueItem, isMeant: (saved: Saved) => boolean = () => true): Promise<boolean> {
    try {
      return await this.edit(item, saved => isMeant(saved) ? 'remove' : undefined) !== 'kept';
    } catch (error) {
      // The database of one item can be closed.
      debugLogger.error('Failed to remove an item from the database:', error);
      this.forget(item);
      return true;
    }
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
    const refused: QueueItem[] = [];
    for (const item of this.queue.filter(item => item.refused && mayBeSentNow(item))) {
      const { revision } = item;
      // Not if it was changed or sent again in another window.
      if (await this.remove(item, saved => saved.revision === revision)) refused.push(item);
    }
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

    this.intervalId = startTimer('cloud', () => {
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
    this.failed = [];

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

  /** The changes from before the start are older, also if the clock was set back, but that is only known now. */
  private async loadBefore(change: { timestamp: number }): Promise<void> {
    const isFirst = !this.loaded.has(getCurrentDatabase());
    await this.load();
    if (isFirst) change.timestamp = this.nextTimestamp();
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
    // The clock can have been set back since.
    for (const { timestamp } of this.queue) this.lastTimestamp = Math.max(this.lastTimestamp, timestamp);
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
