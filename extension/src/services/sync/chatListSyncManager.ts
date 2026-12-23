import { ChatMessage, DbContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { db, dbUtils } from '../../utils/database';
import { apiClient } from '../apiClient';
import { authService } from '../authService';
import { isCloudSyncRefusal, rereadPlan } from '../billingService';
import { hybridDataProvider } from '../dataProvider';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { whatsappService } from '../whatsapp';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';

const LAST_CHAT_LIST_SYNC_KEY = 'chatListLastSync';
const CHAT_SYNC_TRACKING_KEY = 'chatSyncTracking';
const CHAT_MESSAGE_SYNC_BATCH_SIZE = 200;
const UPLOAD_TIMEOUT_MS = 120_000;

interface UploadResult {
  success: boolean;
  messageCount: number;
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
}

// The upload state of one chat, in the contact's customData.
interface CloudState {
  lastSyncedCloudMessageId?: string;
  lastSyncedCloudMessageTimestamp?: number;
  /** Everything up to the cursor is uploaded. Cursors of older versions lack this and do not count. */
  cloudHistoryComplete?: boolean;
  /** An unfinished first upload: it goes on with the messages before oldestId. */
  cloudBackfill?: { newestId: string; newestTimestamp: number; oldestId: string } | null;
}

const cloudState = (contact: DbContact): CloudState => (contact.customData ?? {}) as CloudState;

/** The time up to which a chat is uploaded, or 0 if its history is not complete. */
const cloudCursorTime = (state: CloudState): number =>
  (state.cloudHistoryComplete && state.lastSyncedCloudMessageId && state.lastSyncedCloudMessageTimestamp) || 0;

class ChatListSyncManager {
  private syncing = false;
  private intervalId: number | null = null;
  private uploads = new Map<string, Promise<UploadResult>>();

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
    return this.runForContacts('Full', () => true, contact => this.syncContactMessagesPaginated(contact, {
      mode: 'full',
      parseQuoteMsg: false,
      download: false,
    }));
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
   * Uploads one batch. Returns false if uploading is not allowed (any more). Throws unless the
   * server confirmed every message, so that a caller never moves its cursor past a lost message.
   */
  private async syncChatMessages(messages: ChatMessage[], sameAccount: () => boolean): Promise<boolean> {
    if (!(await this.canUploadMessages()) || !sameAccount()) {
      debugLogger.log('Not signed in, cloud sync is off or the account changed, skipping chat message upload');
      return false;
    }
    // The server refuses a whole batch if one message has no ID, and it can never store that one.
    const uploadable = messages.filter(message => message?.id);
    if (uploadable.length < messages.length) {
      debugLogger.warn(`Skipping ${messages.length - uploadable.length} messages without an ID`);
    }
    if (uploadable.length === 0) return true;

    // request() can send a batch again over HTTP. It must not do so for the next account.
    const accountChange = new AbortController();
    const onSessionChange = () => { if (!sameAccount()) accountChange.abort(); };
    window.addEventListener('auth:session-changed', onSessionChange);
    try {
      const response = await apiClient.request<Record<string, string>>('/user/sync/chat-messages', {
        method: 'POST',
        body: { messages: uploadable },
        timeout: UPLOAD_TIMEOUT_MS,
        signal: AbortSignal.any([accountChange.signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
        suppressErrorToast: true,
      });
      if (response?.code === 402) {
        await rereadPlan();
        return false;
      }
      // Over WebSocket, request() returns an error answer instead of throwing.
      const results = response?.data;
      if (response?.code !== 0 || !results || typeof results !== 'object') {
        throw new Error(`The server did not accept the messages: code ${response?.code}`);
      }
      const failed = uploadable.filter(({ id }) => results[id] !== 'ok' && results[id] !== 'deleted');
      if (failed.length > 0) {
        throw new Error(`The server did not store ${failed.length} of ${uploadable.length} messages: ${results[failed[0].id] ?? 'no result'}`);
      }
      return true;
    } catch (error) {
      if (!sameAccount() || await isCloudSyncRefusal(error)) return false;
      debugLogger.error('Failed to sync chat messages:', error);
      throw error;
    } finally {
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
   * Incremental sync: uploads what is new since each chat's cloud cursor, and the whole history
   * of a chat that has none.
   */
  async performIncrementalSync(): Promise<ModuleSyncResult> {
    return this.runForContacts(
      'Incremental',
      contact => this.shouldSyncCloudIncrementally(contact),
      contact => this.syncContactMessages(contact, CHAT_MESSAGE_SYNC_BATCH_SIZE, false, false, true),
    );
  }

  /** Syncs the chats one after another. A failed chat does not stop the others. */
  private async runForContacts(
    label: string,
    needsSync: (contact: DbContact) => boolean,
    sync: (contact: DbContact) => Promise<{ success: boolean; stopped?: boolean }>,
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
    const previewTime = this.extractPreviewTimestamp(contact.contactInfo.preview);
    if (!previewTime) {
      return false;
    }

    return previewTime > cloudCursorTime(cloudState(contact));
  }

  /**
   * Syncs one contact's messages.
   * cloud=true uploads what is new since the cloud cursor.
   * cloud=false uploads nothing: it returns what is new since the local cursor, for the statistics
   * on this device. The two cursors are independent.
   */
  public async syncContactMessages(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number; stopped?: boolean }> {
    const { contactInfo, customData } = contact;
    const cursorId = customData.lastSyncedMessageId;
    const cursorTimestamp = cloud
      ? cloudCursorTime(cloudState(contact))
      : (cursorId && customData.lastSyncedMessageTimestamp) || 0;
    const isFirstSync = !cursorTimestamp;
    const batchSize = count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const unchanged = { success: true, isFirstSync, hasNewMessages: false, messageCount: 0, messages: [] as ChatMessage[], lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };

    if (contactInfo.spam) return unchanged;
    if (!isFirstSync && (this.extractPreviewTimestamp(contactInfo.preview) || 0) <= cursorTimestamp) return unchanged;

    try {
      if (cloud) {
        const result = await this.syncContactMessagesPaginated(contact, {
          mode: 'incremental',
          batchSize,
          parseQuoteMsg,
          download,
        });
        return { ...unchanged, ...result, hasNewMessages: !isFirstSync && result.messageCount > 0 };
      }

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

  private async saveCloudState(contact: DbContact, state: CloudState, sameAccount: () => boolean): Promise<void> {
    if (!sameAccount()) return;
    try {
      await hybridDataProvider.contacts.update(contact.id, state as Partial<DbContact['customData']>);
    } catch (error) {
      debugLogger.error('Failed to save the upload state of a chat:', error);
    }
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
   * It reads and moves the cloud cursor only. 'incremental' uploads what is new since the cursor,
   * and first completes the history if that is not done yet. 'full' uploads the whole history again.
   * One upload runs per chat: a second incremental call joins it, a full one waits for it.
   */
  async syncContactMessagesPaginated(contact: DbContact, options: UploadOptions): Promise<UploadResult> {
    const chatId = contact.contactInfo?.id;
    if (!chatId) {
      return { success: false, messageCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    }
    for (let running = this.uploads.get(chatId); running; running = this.uploads.get(chatId)) {
      if (options.mode === 'incremental') return running;
      await running;
    }
    const upload = this.uploadChat(contact, chatId, options).finally(() => this.uploads.delete(chatId));
    this.uploads.set(chatId, upload);
    return upload;
  }

  private async uploadChat(contact: DbContact, chatId: string, options: UploadOptions): Promise<UploadResult> {
    const batchSize = options.batchSize || CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const parseQuoteMsg = options.parseQuoteMsg ?? true;
    const download = options.download ?? true;
    const sameAccount = this.watchAccount();
    const uploaded = { messageCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    let batchCount = 0;

    const report = (phase: string) => options.onProgress?.({ phase, batchCount, syncedMessages: uploaded.messageCount });
    const failed = (): UploadResult => ({ success: false, ...uploaded });
    const stopped = (): UploadResult => ({ success: false, ...uploaded, stopped: true });
    // Uploads a page and returns its messages that can serve as a cursor, or null if not allowed.
    const uploadPage = async (messages: ChatMessage[], phase: string): Promise<ChatMessage[] | null> => {
      if (!(await this.syncChatMessages(messages, sameAccount))) return null;
      const withId = messages.filter(message => message?.id);
      const latest = withId[withId.length - 1];
      batchCount++;
      uploaded.messageCount += messages.length;
      if (latest && latest.timestamp > uploaded.lastSyncedMessageTimestamp) {
        uploaded.lastSyncedMessageId = latest.id;
        uploaded.lastSyncedMessageTimestamp = latest.timestamp;
      }
      report(phase);
      return withId;
    };

    try {
      if (!(await this.canUploadMessages())) return stopped();
      const state = cloudState(contact);
      let cursorId = options.mode === 'incremental' && cloudCursorTime(state) ? state.lastSyncedCloudMessageId! : '';

      if (!cursorId) {
        // The whole history, from the newest page backwards. It counts only once its start is reached.
        const resumed = options.mode === 'incremental' ? state.cloudBackfill : null;
        let newest = resumed ? { id: resumed.newestId, timestamp: resumed.newestTimestamp } : null;
        let oldestId = resumed?.oldestId ?? '';
        const seen = new Set<string>([oldestId]);
        report('fetching');
        for (;;) {
          const messages = oldestId
            ? await this.getBeforeSyncMessages(chatId, oldestId, batchSize, parseQuoteMsg, download, true)
            : await this.getFirstTimeSyncMessages(chatId, batchSize, parseQuoteMsg, download, true);
          if (options.signal?.aborted) return failed();
          if (messages.length === 0) break;
          const page = await uploadPage(messages, 'syncing');
          if (!page) return stopped();
          const latest = page[page.length - 1];
          if (!newest && latest) newest = { id: latest.id, timestamp: latest.timestamp };
          if (messages.length < batchSize || !page[0] || seen.has(page[0].id)) break;
          oldestId = page[0].id;
          seen.add(oldestId);
          if (newest) {
            await this.saveCloudState(contact, {
              cloudBackfill: { newestId: newest.id, newestTimestamp: newest.timestamp, oldestId },
            }, sameAccount);
          }
          if (options.signal?.aborted) return failed();
        }
        if (newest) {
          await this.saveCloudState(contact, {
            lastSyncedCloudMessageId: newest.id,
            lastSyncedCloudMessageTimestamp: newest.timestamp,
            cloudHistoryComplete: true,
            cloudBackfill: null,
          }, sameAccount);
        }
        // A resumed upload still lacks what arrived since it began.
        cursorId = resumed ? resumed.newestId : '';
      }

      if (cursorId) {
        report('incremental');
        const seen = new Set<string>([cursorId]);
        const saveCursor = (id: string, timestamp: number) => this.saveCloudState(contact, {
          lastSyncedCloudMessageId: id,
          lastSyncedCloudMessageTimestamp: timestamp,
        }, sameAccount);
        let unfinished: ChatMessage | null = null;
        for (;;) {
          const messages = await this.getIncrementalSyncMessages(chatId, cursorId, batchSize, parseQuoteMsg, download, true);
          if (options.signal?.aborted) return failed();
          if (messages.length === 0) break;
          const page = await uploadPage(messages, 'incremental');
          if (!page) return stopped();
          const latest = page[page.length - 1];
          if (!latest) break;
          if (messages.length < batchSize || seen.has(latest.id)) {
            unfinished = latest;
            break;
          }
          // The next page may start within the same second. Until it is uploaded, one second less
          // keeps the chat marked as changed.
          await saveCursor(latest.id, latest.timestamp - 1);
          unfinished = latest;
          cursorId = latest.id;
          seen.add(cursorId);
        }
        if (unfinished) await saveCursor(unfinished.id, unfinished.timestamp);
      }

      report('completed');
      return { success: true, ...uploaded };
    } catch (error) {
      debugLogger.error('Paginated chat sync failed:', error);
      return failed();
    }
  }
}

export const chatListSyncManager = new ChatListSyncManager();
