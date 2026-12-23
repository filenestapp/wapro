import { ChatMessage, DbContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { db, dbUtils } from '../../utils/database';
import { invalidateContactCache } from '../../utils/database/contactCache';
import { apiClient, APIError } from '../apiClient';
import { authService } from '../authService';
import { isCloudSyncRefusal } from '../billingService';
import { hybridDataProvider } from '../dataProvider';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { whatsappService } from '../whatsapp';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';

const LAST_CHAT_LIST_SYNC_KEY = 'chatListLastSync';
const CHAT_SYNC_TRACKING_KEY = 'chatSyncTracking';
const CHAT_MESSAGE_SYNC_BATCH_SIZE = 200;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_PARALLEL_UPLOADS = 4; // chats
const HOUR_MS = 60 * 60_000;
const MAX_REFUSED_ALONE = 20;
const MAX_REFUSED_NOTED = 100;

export interface UploadResult {
  success: boolean;
  messageCount: number;
  /** Messages that the server can never store. They are skipped. */
  refusedCount: number;
  lastSyncedMessageId: string;
  lastSyncedMessageTimestamp: number;
  /** Uploading is not allowed (any more), so the other chats need not be tried. */
  stopped?: boolean;
}

interface UploadOptions {
  mode: 'full' | 'incremental';
  batchSize?: number;
  parseQuoteMsg?: boolean;
  download?: boolean;
  onProgress?: (progress: { phase: string; batchCount: number; syncedMessages: number }) => void;
  signal?: AbortSignal;
  /** Only what is new. The unfinished history is left to the runs over all chats. */
  newOnly?: boolean;
  /** Also what failed several times and would wait otherwise. */
  force?: boolean;
}

/** Counts failures of one chat in a row. From the third on, the next try waits for retryAt. */
interface Failures {
  failures?: number;
  retryAt?: number;
}

/**
 * The upload state of one chat, in customData.cloudMessages. It only counts for the account that
 * wrote it. The fields lastSyncedCloudMessage* of older versions do not count.
 */
interface CloudState extends Failures {
  account: number;
  /** The newest uploaded message. Older ones may be missing: see backfill and missedSince. */
  cursorId?: string;
  cursorTime?: number;
  /** The chat preview at the last finished run. Another preview means that there is something new. */
  preview?: string;
  /** The rest of the history: from oldestId back to the time until. */
  backfill?: Failures & { oldestId: string; until: number };
  /** A message from this time arrived late and may be missing before the cursor. */
  missedSince?: number;
  /** IDs of messages that the server can never store. */
  refused?: string[];
}

/** This chat is the problem, not the connection or the server as a whole. */
class ChatFailure extends Error {}

const withFailure = <T extends Failures>(state: T): T => {
  const failures = (state.failures ?? 0) + 1;
  const wait = failures < 3 ? 0 : Math.min(2 ** (failures - 3), 6) * HOUR_MS;
  return { ...state, failures, retryAt: Date.now() + wait };
};

const isDue = (state: Failures): boolean => (state.retryAt ?? 0) <= Date.now();

const cloudState = (contact: DbContact): CloudState => {
  const account = authService.getUserId();
  const state = (contact.customData as { cloudMessages?: CloudState } | undefined)?.cloudMessages;
  return state?.account === account ? state : { account };
};

/** The server will give the same answer again. Older servers send the database error itself. */
const isFinalRefusal = (result: unknown): boolean =>
  typeof result === 'string' && /^invalid payload\b|\bError (1264|1366|1406|3140)\b/.test(result);

const isBadRequest = (error: unknown): boolean =>
  error instanceof APIError && (error.status === 400 || Number(error.code) === 400);

class ChatListSyncManager {
  private syncing = false;
  private intervalId: number | null = null;
  private uploads = new Map<string, Promise<UploadResult>>();
  private runningUploads = 0;
  private waitingUploads: Array<() => void> = [];

  private get module(): SyncModule {
    return getModuleByKey('chatList') || {
      key: 'chatList',
      name: 'Chat Messages',
      storageKey: LAST_CHAT_LIST_SYNC_KEY,
      syncInterval: 60 * 60_000,
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  private get syncInterval(): number {
    return this.module.syncInterval || 60 * 60_000;
  }

  startInterval() {
    if (this.intervalId !== null) return;
    this.intervalId = window.setInterval(() => void this.syncAll(), this.syncInterval);
    debugLogger.log(`ChatListSyncManager: started interval sync every ${this.syncInterval}ms`);
  }

  stopInterval() {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
      debugLogger.log('ChatListSyncManager: stopped interval sync');
    }
  }

  /**
   * 执行完整的聊天列表同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(): Promise<ModuleSyncResult> {
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping chat list sync');
      return { status: 'skipped' };
    }
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping chat list sync');
      return { status: 'skipped' };
    }
    // 使用增量同步替代批量同步
    return this.performIncrementalSync();
  }

  /**
   * Full sync: uploads the whole history of every chat again, whatever the cursors say.
   */
  async performSync(): Promise<ModuleSyncResult> {
    return this.runForContacts('Full', () => true, contact => this.syncContactMessagesPaginated(contact, { mode: 'full' }));
  }

  // Chat messages leave the device only while the user is signed in and Cloud Sync is on.
  private async canUploadMessages(): Promise<boolean> {
    return authService.isAuthenticated() && await isCloudSyncEnabled();
  }

  /** A check that the account and the WhatsApp number, which has its own database, stay the same. */
  private watchAccount(): () => boolean {
    const session = authService.getSessionGeneration();
    const contacts = db.contacts;
    return () => session === authService.getSessionGeneration() && contacts === db.contacts;
  }

  /**
   * Uploads one batch and returns the IDs of the messages that the server can never store, or null
   * if uploading is not allowed (any more). Throws unless the server gave a final answer for every
   * message, so that a caller never moves its cursor past a lost message.
   */
  private async syncChatMessages(messages: ChatMessage[], sameAccount: () => boolean): Promise<string[] | null> {
    // A message without an ID can never be stored.
    const uploadable = messages.filter(message => message?.id);
    if (uploadable.length < messages.length) {
      debugLogger.warn(`Skipping ${messages.length - uploadable.length} messages without an ID`);
    }
    const refused: string[] = [];
    let stored = 0;
    const pending = uploadable.length > 0 ? [uploadable] : [];
    while (pending.length > 0) {
      const batch = pending.shift()!;
      try {
        const results = await this.sendChatMessages(batch, sameAccount);
        if (!results) return null;
        const missing = batch.filter(({ id }) => results[id] !== 'ok' && results[id] !== 'deleted');
        const final = missing.filter(({ id }) => isFinalRefusal(results[id]));
        if (final.length < missing.length) {
          throw new ChatFailure(`The server did not store ${missing.length - final.length} of ${batch.length} messages`);
        }
        refused.push(...final.map(({ id }) => id));
        stored += batch.length - final.length;
      } catch (error) {
        if (!isBadRequest(error)) throw error;
        // Older servers refuse a whole batch for one bad message. Halve it until that one is alone.
        if (batch.length > 1) {
          const middle = Math.ceil(batch.length / 2);
          pending.unshift(batch.slice(0, middle), batch.slice(middle));
          continue;
        }
        refused.push(batch[0].id);
        if (stored === 0 && refused.length >= MAX_REFUSED_ALONE) {
          throw new ChatFailure('The server refuses every message');
        }
      }
    }
    if (refused.length > 0) {
      debugLogger.warn(`The server can never store ${refused.length} of ${uploadable.length} messages`);
    }
    return refused;
  }

  /** Sends one request. Returns the result for each message, or null if uploading is not allowed. */
  private async sendChatMessages(messages: ChatMessage[], sameAccount: () => boolean): Promise<Record<string, string> | null> {
    if (!(await this.canUploadMessages()) || !sameAccount()) {
      debugLogger.log('Not signed in, cloud sync is off or the account changed, skipping chat message upload');
      return null;
    }
    // request() can send a batch again over HTTP. It must not do so for the next account.
    const cancel = new AbortController();
    const onSessionChange = () => { if (!sameAccount()) cancel.abort(); };
    const timer = setTimeout(() => cancel.abort(), UPLOAD_TIMEOUT_MS);
    window.addEventListener('auth:session-changed', onSessionChange);
    try {
      const response = await apiClient.request<Record<string, string>>('/user/sync/chat-messages', {
        method: 'POST',
        body: { messages },
        timeout: UPLOAD_TIMEOUT_MS,
        signal: cancel.signal,
        suppressErrorToast: true,
      });
      // Over WebSocket, request() returns the body of an error answer instead of throwing.
      if (response?.code !== 0) {
        throw new APIError(response?.message || 'The server did not accept the messages',
          Number(response?.code) || 0, response?.code ?? 0, response, false);
      }
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('The server did not report a result for the messages');
      }
      return response.data;
    } catch (error) {
      if (!sameAccount() || await isCloudSyncRefusal(error)) return null;
      if (!isBadRequest(error)) debugLogger.error('Failed to sync chat messages:', error);
      throw error;
    } finally {
      clearTimeout(timer);
      window.removeEventListener('auth:session-changed', onSessionChange);
    }
  }

  /**
   * 获取特定聊天的最后消息信息
   */
  async getChatLastMessageInfo(chatId: string): Promise<{ lastMessageId: string; lastMessageTimestamp: number } | null> {
    try {
      const chatLastMessage = await dbUtils.chatLastMessages.get(chatId);
      if (!chatLastMessage) return null;

      return {
        lastMessageId: chatLastMessage.lastMessageId,
        lastMessageTimestamp: chatLastMessage.lastMessageTimestamp
      };

    } catch (error) {
      debugLogger.error('Failed to get chat last message info:', error);
      return null;
    }
  }

  /**
   * 检查聊天是否需要同步
   */
  async needsSync(chatId: string, lastMessageTimestamp: number): Promise<boolean> {
    try {
      const chatLastMessage = await dbUtils.chatLastMessages.get(chatId);
      if (!chatLastMessage) return true;

      // 如果本地消息的时间戳比数据库中的时间戳新，则需要同步
      return lastMessageTimestamp > chatLastMessage.lastMessageTimestamp;

    } catch (error) {
      debugLogger.error('Failed to check if chat needs sync:', error);
      return true;
    }
  }

  /**
   * 设置最后同步时间
   */
  private async setLastSync(value: string) {
    await settingService.setSetting(this.storageKey, value);
    // await db.settings.put({
    //   key: LAST_CHAT_LIST_SYNC_KEY,
    //   value,
    //   updatedAt: new Date()
    // });
  }

  /**
   * 手动触发同步
   */
  async syncNow(): Promise<ModuleSyncResult> {
    return this.performIncrementalSync();
  }

  /**
   * Incremental sync: uploads what is new since each chat's cloud cursor, and the history of a chat
   * as far as it is not uploaded yet.
   */
  async performIncrementalSync(): Promise<ModuleSyncResult> {
    return this.runForContacts(
      'Incremental',
      contact => this.shouldSyncCloudIncrementally(contact),
      contact => this.syncContactMessagesPaginated(contact, { mode: 'incremental' }),
    );
  }

  /** Syncs the chats one after another. A failed chat does not stop the others. */
  private async runForContacts(
    label: string,
    needsSync: (contact: DbContact) => boolean,
    sync: (contact: DbContact) => Promise<UploadResult>,
  ): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;

    try {
      const sameAccount = this.watchAccount();
      if (!(await this.canUploadMessages())) return { status: 'skipped' };

      const contacts = (await this.getContactsWitChats())
        .filter(contact => !contact.contactInfo.spam && needsSync(contact));
      debugLogger.log(`${label} chat sync: ${contacts.length} chats`);

      let failedCount = 0;
      for (const contact of contacts) {
        // Signed out or switched off meanwhile, or another account: a deliberate stop, not a failure.
        if (!(await this.canUploadMessages()) || !sameAccount()) return { status: 'skipped' };
        try {
          const result = await sync(contact);
          if (result.stopped) return { status: 'skipped' };
          if (!result.success) failedCount++;
        } catch (error) {
          failedCount++;
          debugLogger.error(`Failed to sync contact ${contact.id}:`, error);
        }
      }

      if (failedCount > 0) {
        debugLogger.warn(`${label} chat sync completed with ${failedCount} failed chats`);
        return { status: 'failed' };
      }

      if (!sameAccount()) return { status: 'skipped' };
      await this.setLastSync(new Date().toISOString());
      return { status: 'succeeded' };
    } catch (error) {
      debugLogger.error(`${label} chat sync failed:`, error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  /**
   * 获取所有有聊天记录的contacts
   */
  private async getContactsWitChats(): Promise<DbContact[]> {
    try {
      const contacts = await db.contacts.toArray();
      const filtered = contacts.filter(contact =>
        contact.contactInfo.hasChat === true &&
        contact.contactInfo.id
      );
      // 个人在前，群在后
      filtered.sort((a, b) => {
        const aIsGroup = a.contactInfo.id?.endsWith('@g.us') ? 1 : 0;
        const bIsGroup = b.contactInfo.id?.endsWith('@g.us') ? 1 : 0;
        return aIsGroup - bIsGroup;
      });
      return filtered;
    } catch (error) {
      debugLogger.error('Failed to get contacts with chats:', error);
      throw error;
    }
  }

  private shouldSyncCloudIncrementally(contact: DbContact): boolean {
    if (!this.extractPreviewTimestamp(contact.contactInfo.preview)) return false;
    const state = cloudState(contact);
    return (this.hasNews(contact, state) && isDue(state)) || (!!state.backfill && isDue(state.backfill));
  }

  private hasNews(contact: DbContact, state: CloudState): boolean {
    return state.preview !== this.previewKey(contact) || state.missedSince !== undefined;
  }

  /** Changes with every new message, also within one second. */
  private previewKey(contact: DbContact): string {
    const { preview } = contact.contactInfo;
    return `${preview?.id ?? ''}|${this.extractPreviewTimestamp(preview) ?? ''}`;
  }

  /**
   * Notes a message that has just arrived. A late one, older than the chat preview, belongs before
   * the cursor, where an incremental upload does not look. The next run goes back to its time.
   */
  async noteMessage(contactId: string, timestamp: number): Promise<void> {
    const contacts = db.contacts;
    const contact = timestamp ? await contacts.get(contactId) : undefined;
    if (!contact || timestamp >= (this.extractPreviewTimestamp(contact.contactInfo?.preview) ?? 0)) return;
    const { cursorTime } = cloudState(contact);
    if (!this.uploads.has(contact.contactInfo.id) && (cursorTime === undefined || timestamp > cursorTime)) return;
    await this.changeCloudState(contacts, contactId, state => ({
      ...state,
      missedSince: Math.min(state.missedSince ?? timestamp, timestamp),
    }));
  }

  /**
   * Syncs one contact's messages.
   * cloud=true uploads what is new since the cloud cursor. A chat that was never uploaded is left
   * to the runs over all chats: this is called for all contacts at the same time.
   * cloud=false uploads nothing: it returns what is new since the local cursor, for the statistics
   * on this device. The two cursors are independent.
   */
  public async syncContactMessages(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number; stopped?: boolean }> {
    const { contactInfo, customData } = contact;
    const cursorId = customData.lastSyncedMessageId;
    const state = cloudState(contact);
    const cursorTimestamp = cloud
      ? (state.cursorId && state.cursorTime) || 0
      : (cursorId && customData.lastSyncedMessageTimestamp) || 0;
    const isFirstSync = !cursorTimestamp;
    const batchSize = count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const unchanged = { success: true, isFirstSync, hasNewMessages: false, messageCount: 0, messages: [] as ChatMessage[], lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };

    if (contactInfo.spam) return unchanged;
    if (cloud) {
      const running = this.uploads.get(contactInfo.id);
      if (!running && (isFirstSync || !isDue(state) || !this.hasNews(contact, state))) return unchanged;
      const result = await (running
        ?? this.syncContactMessagesPaginated(contact, { mode: 'incremental', batchSize, parseQuoteMsg, download, newOnly: true }));
      return { ...unchanged, ...result, hasNewMessages: !isFirstSync && result.messageCount > 0 };
    }
    if (!isFirstSync && (this.extractPreviewTimestamp(contactInfo.preview) || 0) <= cursorTimestamp) return unchanged;

    try {
      // The statistics start with the messages after the first run, which only needs the newest one.
      const messages = isFirstSync
        ? await this.getFirstTimeSyncMessages(contactInfo.id, 1, false, false, true)
        : await this.getIncrementalSyncMessages(contactInfo.id, cursorId!, batchSize, parseQuoteMsg, download, true);
      const latest = messages[messages.length - 1];
      if (!latest) return unchanged;

      // A full page may have cut a second in two. One second less brings the chat back.
      const timestamp = !isFirstSync && messages.length >= batchSize ? latest.timestamp - 1 : latest.timestamp;
      await this.updateContactSyncInfo(contact, latest.id, timestamp);
      return {
        ...unchanged,
        hasNewMessages: !isFirstSync,
        messageCount: isFirstSync ? 0 : messages.length,
        messages: isFirstSync ? [] : messages,
        lastSyncedMessageId: latest.id,
        lastSyncedMessageTimestamp: timestamp,
      };
    } catch (error) {
      debugLogger.error(`Failed to sync messages for contact ${contactInfo.id}:`, error);
      return { ...unchanged, success: false };
    }
  }

  /**
   * 首次同步：获取最近200条消息
   * @public - 可被其他模块调用
   */
  public async getFirstTimeSyncMessages(chatId: string, count:number =CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting first-time sync messages for ${chatId} (limit: ${count})`);

      const response = await whatsappService.request('GET_CHAT_MESSAGES_HISTORY', {
        chatId: chatId,
        options: {
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response || [];
    } catch (error) {
      debugLogger.error(`Failed to get first-time sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  public async getBeforeSyncMessages(chatId: string, afterMessageId: string, count: number = CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting previous sync messages for ${chatId} before ${afterMessageId}`);

      const response = await whatsappService.request('GET_CHAT_MESSAGES_HISTORY', {
        chatId: chatId,
        options: {
          direction: 'before',
          id: afterMessageId,
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response || [];
    } catch (error) {
      debugLogger.error(`Failed to get incremental sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  /**
   * 增量同步：获取指定消息ID之后的所有消息
   * @public - 可被其他模块调用
   */
  public async getIncrementalSyncMessages(chatId: string, afterMessageId: string, count: number = CHAT_MESSAGE_SYNC_BATCH_SIZE, parserQuoMsg:boolean=true, download:boolean=true, throwOnError:boolean=false): Promise<ChatMessage[]> {
    try {
      debugLogger.log(`Getting incremental sync messages for ${chatId} after ${afterMessageId}`);

      const response = await whatsappService.request('GET_CHAT_MESSAGES_HISTORY', {
        chatId: chatId,
        options: {
          direction: 'after',
          id: afterMessageId,
          count: count
        },
        parseQuoteMsg: parserQuoMsg,
        download: download
      });

      return response || [];
    } catch (error) {
      debugLogger.error(`Failed to get incremental sync messages for ${chatId}:`, error);
      if (throwOnError) throw error;
      return [];
    }
  }

  /**
   * 从preview中提取时间戳
   */
  private extractPreviewTimestamp(preview: any): number | null {
    if (!preview) return null;

    // preview可能有不同的结构，尝试提取时间戳
    if (preview.t) {
      return preview.t; // 时间戳
    }

    if (preview.timestamp) {
      return preview.timestamp;
    }

    if (preview.message && preview.message.timestamp) {
      return preview.message.timestamp;
    }

    return null;
  }

  /**
   * 更新contact的同步信息
   */
  private async updateContactSyncInfo(
    contact: DbContact,
    lastMessageId: string,
    lastMessageTimestamp: number
  ): Promise<void> {
    try {
      await hybridDataProvider.contacts.update(contact.id, {
        lastSyncedMessageId: lastMessageId,
        lastSyncedMessageTimestamp: lastMessageTimestamp
      });

    } catch (error) {
      debugLogger.error(`Failed to update sync info for contact ${contact.id}:`, error);
    }
  }

  /** Changes the upload state on this device only, in one step with reading it. */
  private async changeCloudState(contacts: typeof db.contacts, contactId: string, change: (state: CloudState) => CloudState): Promise<void> {
    await contacts.where(':id').equals(contactId).modify(contact => {
      contact.customData = { ...contact.customData, cloudMessages: change(cloudState(contact)) } as DbContact['customData'];
    });
    invalidateContactCache();
  }

  /**
   * 清理同步数据
   */
  async clearSyncData(): Promise<void> {
    try {
      await db.settings.delete(this.storageKey);
      await db.settings.delete(CHAT_SYNC_TRACKING_KEY); // left by older versions
      await dbUtils.chatLastMessages.clear();
      debugLogger.log('Chat list sync data cleared');
    } catch (error) {
      debugLogger.error('Failed to clear chat list sync data:', error);
    }
  }

  /**
   * 清理过期的excludeMessageIds（保留最近30天）
   */
  async cleanupExcludeMessageIds(): Promise<void> {
    try {
      await dbUtils.excludeMessageIds.cleanup(30);
      debugLogger.log('Cleaned up old exclude message IDs');
    } catch (error) {
      debugLogger.error('Failed to cleanup exclude message IDs:', error);
    }
  }

  /**
   * Paginated upload of one contact's messages, with progress and cancellation support.
   * It reads and moves the cloud cursor only. 'incremental' uploads what is new since the cursor and
   * then goes on with an unfinished history. 'full' uploads the whole history again.
   * One upload runs per chat, and MAX_PARALLEL_UPLOADS in all. A second incremental call joins the
   * running one, unless it has its own progress or cancel button. Any other call waits for it.
   */
  async syncContactMessagesPaginated(contact: DbContact, options: UploadOptions): Promise<UploadResult> {
    const chatId = contact.contactInfo?.id;
    if (!chatId) {
      return { success: false, messageCount: 0, refusedCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    }
    for (let running = this.uploads.get(chatId); running; running = this.uploads.get(chatId)) {
      if (options.mode === 'incremental' && !options.signal && !options.onProgress) return running;
      await running;
    }
    const upload = this.withUploadSlot(() => this.uploadChat(contact.id, chatId, options))
      .finally(() => this.uploads.delete(chatId));
    this.uploads.set(chatId, upload);
    return upload;
  }

  private async withUploadSlot<T>(run: () => Promise<T>): Promise<T> {
    if (this.runningUploads >= MAX_PARALLEL_UPLOADS) {
      await new Promise<void>(resolve => this.waitingUploads.push(resolve)); // takes over a place
    } else {
      this.runningUploads++;
    }
    try {
      return await run();
    } finally {
      const next = this.waitingUploads.shift();
      if (next) next();
      else this.runningUploads--;
    }
  }

  private async uploadChat(contactId: string, chatId: string, options: UploadOptions): Promise<UploadResult> {
    const batchSize = options.batchSize || CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const parseQuoteMsg = options.parseQuoteMsg ?? false;
    const download = options.download ?? false;
    const contacts = db.contacts;
    const sameAccount = this.watchAccount();
    const uploaded = { messageCount: 0, refusedCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    let batchCount = 0;
    let isStopped = false;
    let isHistoryNew = false; // its start was read in this run, so it still exists
    const refusedNow: string[] = [];

    const report = (phase: string) => options.onProgress?.({ phase, batchCount, syncedMessages: uploaded.messageCount });
    const cancelled = () => options.signal?.aborted === true;
    const save = async (change: (state: CloudState) => CloudState) => {
      if (!sameAccount()) return;
      try {
        await this.changeCloudState(contacts, contactId, change);
      } catch (error) {
        debugLogger.error('Failed to save the upload state of a chat:', error);
      }
    };

    // Reads and uploads one page. Returns its messages that have an ID, or null to end the upload.
    const uploadPage = async (phase: string, read: () => Promise<ChatMessage[]>): Promise<ChatMessage[] | null> => {
      if (cancelled()) return null;
      report(phase);
      const messages = await read().catch(error => { throw new ChatFailure(String(error?.message ?? error)); });
      if (cancelled()) return null;
      const page = messages.filter(message => message?.id);
      if (messages.length === 0) return page;
      const refused = await this.syncChatMessages(messages, sameAccount);
      if (!refused) {
        isStopped = true;
        return null;
      }
      batchCount++;
      uploaded.messageCount += page.length - refused.length;
      uploaded.refusedCount += refused.length;
      const latest = page[page.length - 1];
      if (latest && latest.timestamp > uploaded.lastSyncedMessageTimestamp) {
        uploaded.lastSyncedMessageId = latest.id;
        uploaded.lastSyncedMessageTimestamp = latest.timestamp;
      }
      if (refused.length > 0) {
        refusedNow.push(...refused);
        await save(state => ({
          ...state, refused: [...new Set([...(state.refused ?? []), ...refused])].slice(-MAX_REFUSED_NOTED),
        }));
      }
      report(phase);
      return page;
    };
    const readBefore = (id: string) => () => this.getBeforeSyncMessages(chatId, id, batchSize, parseQuoteMsg, download, true);
    const readAfter = (id: string) => () => this.getIncrementalSyncMessages(chatId, id, batchSize, parseQuoteMsg, download, true);
    const readNewest = () => this.getFirstTimeSyncMessages(chatId, batchSize, parseQuoteMsg, download, true);

    /** Uploads the newest page. What lies between it and the time until is left as the rest of the history. */
    const uploadNewest = async (until: number, reset = false): Promise<boolean> => {
      const page = await uploadPage('fetching', readNewest);
      if (!page) return false;
      const oldest = page[0];
      const latest = page[page.length - 1];
      await save(current => {
        const state: CloudState = reset ? { account: current.account, missedSince: current.missedSince, refused: refusedNow.slice(-MAX_REFUSED_NOTED) } : { ...current };
        if (!oldest) return state;
        state.cursorId = latest.id;
        state.cursorTime = latest.timestamp;
        // Strictly older, because a page border can cut a second in two.
        if (oldest.timestamp >= until) {
          isHistoryNew = true;
          state.backfill = { oldestId: oldest.id, until: Math.min(until, state.backfill?.until ?? until) };
        }
        return state;
      });
      return true;
    };

    const uploadNew = async (contact: DbContact): Promise<boolean> => {
      const state = cloudState(contact);
      const full = options.mode === 'full';
      if (full || !state.cursorId) {
        if (!(await uploadNewest(0, full))) return false;
      } else if (state.missedSince !== undefined) {
        if (!(await uploadNewest(state.missedSince))) return false;
      } else {
        let cursorId = state.cursorId;
        const seen = new Set([cursorId]);
        for (let first = true; ; first = false) {
          // WhatsApp may have deleted the message of the cursor since. Then it finds nothing after it.
          const page: ChatMessage[] | null = await uploadPage('incremental', first
            ? () => readAfter(cursorId)().catch(() => [])
            : readAfter(cursorId));
          if (!page) return false;
          const latest = page[page.length - 1];
          if (!latest) {
            const isNewer = (this.extractPreviewTimestamp(contact.contactInfo.preview) ?? 0) > (state.cursorTime ?? 0);
            if (first && isNewer && !(await uploadNewest(state.cursorTime ?? 0))) return false;
            break;
          }
          if (seen.has(latest.id)) break;
          cursorId = latest.id;
          seen.add(cursorId);
          await save(current => ({ ...current, cursorId: latest.id, cursorTime: latest.timestamp }));
        }
      }
      await save(({ failures: _failures, retryAt: _retryAt, ...current }) => {
        // A message that arrived late during this run is still to come.
        if (current.missedSince === state.missedSince) delete current.missedSince;
        return { ...current, preview: this.previewKey(contact) };
      });
      return true;
    };

    const uploadHistory = async (): Promise<boolean> => {
      const readState = async () => {
        const contact = await contacts.get(contactId);
        return contact && cloudState(contact);
      };
      let backfill = (await readState())?.backfill;
      if (!backfill || (!options.force && options.mode !== 'full' && !isDue(backfill))) return true;
      const seen = new Set([backfill.oldestId]);
      const isResumed = !isHistoryNew;
      for (let first = true; backfill; first = false) {
        const { oldestId, until }: { oldestId: string; until: number } = backfill;
        const page = await uploadPage('syncing', readBefore(oldestId));
        if (!page) return false;
        const oldest = page[0];
        if (!oldest && first && isResumed) {
          // The start of the history, or that message is gone. Going back from the newest one tells.
          if (!(await uploadNewest(until))) return false;
          const next: CloudState['backfill'] = (await readState())?.backfill;
          if (next && next.oldestId !== oldestId) {
            backfill = next;
            seen.add(next.oldestId);
            continue;
          }
        }
        backfill = oldest && !seen.has(oldest.id) && oldest.timestamp >= until ? { oldestId: oldest.id, until } : undefined;
        if (oldest) seen.add(oldest.id);
        const progress = backfill;
        await save(({ backfill: _done, ...current }) => (progress ? { ...current, backfill: progress } : current));
      }
      return true;
    };

    const finish = (success: boolean): UploadResult => ({ success, ...uploaded, ...(isStopped ? { stopped: true } : {}) });
    let failedPart: 'new' | 'history' = 'new';
    try {
      if (!(await this.canUploadMessages())) {
        isStopped = true;
        return finish(false);
      }
      const contact = await contacts.get(contactId);
      if (!contact) return finish(false);
      const state = cloudState(contact);
      if (options.mode === 'full' || options.force || (this.hasNews(contact, state) && isDue(state))) {
        if (!(await uploadNew(contact))) return finish(false);
      }
      failedPart = 'history';
      if (!options.newOnly && !(await uploadHistory())) return finish(false);
      report('completed');
      return finish(true);
    } catch (error) {
      debugLogger.error('Paginated chat sync failed:', error);
      if (error instanceof ChatFailure) {
        await save(state => {
          if (failedPart === 'new') return withFailure(state);
          return state.backfill ? { ...state, backfill: withFailure(state.backfill) } : state;
        });
      }
      return finish(false);
    }
  }
}

export const chatListSyncManager = new ChatListSyncManager();
