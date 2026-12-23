import { ChatMessage, DbContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { db, dbUtils } from '../../utils/database';
import { apiClient } from '../apiClient';
import { authService } from '../authService';
import { hybridDataProvider } from '../dataProvider';
import { getModuleByKey, isCloudSyncEnabled, SyncModule } from '../syncTimeManager';
import { whatsappService } from '../whatsapp';
import { settingService } from '../settingService';
import type { ModuleSyncResult } from '../appStartupManager';

const LAST_CHAT_LIST_SYNC_KEY = 'chatListLastSync';
const CHAT_SYNC_TRACKING_KEY = 'chatSyncTracking';
const CHAT_MESSAGE_SYNC_BATCH_SIZE = 200;

class ChatListSyncManager {
  private syncing = false;
  private intervalId: number | null = null;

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
      download: true,
    }));
  }

  // Chat messages leave the device only while the user is signed in and Cloud Sync is on.
  private async canUploadMessages(): Promise<boolean> {
    return authService.isAuthenticated() && await isCloudSyncEnabled();
  }

  /**
   * Uploads one batch. Returns false if uploading is not allowed (any more). Throws unless the
   * server stored every message, so that a caller never moves its cursor past a lost message.
   */
  private async syncChatMessages(messages: ChatMessage[]): Promise<boolean> {
    if (!(await this.canUploadMessages())) {
      debugLogger.log('Not signed in or cloud sync is off, skipping chat message upload');
      return false;
    }
    // The server refuses a whole batch if one message has no ID, and it can never store that one.
    const uploadable = messages.filter(message => message?.id);
    if (uploadable.length < messages.length) {
      debugLogger.warn(`Skipping ${messages.length - uploadable.length} messages without an ID`);
    }
    if (uploadable.length === 0) return true;

    try {
      const response = await apiClient.request<Record<string, string>>('/user/sync/chat-messages', {
        method: 'POST',
        body: { messages: uploadable },
      });
      const failed = Object.values(response?.data ?? {})
        .filter(status => typeof status === 'string' && status !== 'ok' && status !== 'deleted');
      if (failed.length > 0) {
        throw new Error(`The server did not store ${failed.length} of ${uploadable.length} messages: ${failed[0]}`);
      }
      return true;
    } catch (error) {
      debugLogger.error('Failed to sync chat messages:', error);
      throw error;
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
      contact => this.syncContactMessages(contact, CHAT_MESSAGE_SYNC_BATCH_SIZE, false, true, true),
    );
  }

  /** Syncs the chats one after another. A failed chat does not stop the others. */
  private async runForContacts(
    label: string,
    needsSync: (contact: DbContact) => boolean,
    sync: (contact: DbContact) => Promise<{ success: boolean }>,
  ): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;

    try {
      if (!(await this.canUploadMessages())) return { status: 'skipped' };

      const contacts = (await this.getContactsWitChats())
        .filter(contact => !contact.contactInfo.spam && needsSync(contact));
      debugLogger.log(`${label} chat sync: ${contacts.length} chats`);

      let failedCount = 0;
      for (const contact of contacts) {
        // Signed out or switched off meanwhile: the remaining chats would all fail.
        if (!(await this.canUploadMessages())) return { status: 'failed' };
        try {
          if (!(await sync(contact)).success) failedCount++;
        } catch (error) {
          failedCount++;
          debugLogger.error(`Failed to sync contact ${contact.id}:`, error);
        }
      }

      if (failedCount > 0) {
        debugLogger.warn(`${label} chat sync completed with ${failedCount} failed chats`);
        return { status: 'failed' };
      }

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

    const lastCloudSyncTime = contact.customData.lastSyncedCloudMessageTimestamp || 0;
    return lastCloudSyncTime === 0 || previewTime > lastCloudSyncTime;
  }

  /**
   * Syncs one contact's messages.
   * cloud=true uploads what is new since the cloud cursor.
   * cloud=false uploads nothing: it returns what is new since the local cursor, for the statistics
   * on this device. The two cursors are independent.
   */
  public async syncContactMessages(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number }> {
    const { contactInfo, customData } = contact;
    const cursorId = cloud ? customData.lastSyncedCloudMessageId : customData.lastSyncedMessageId;
    const cursorTimestamp = (cloud ? customData.lastSyncedCloudMessageTimestamp : customData.lastSyncedMessageTimestamp) || 0;
    const isFirstSync = !cursorId || !cursorTimestamp;
    const batchSize = count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const unchanged = { success: true, isFirstSync, hasNewMessages: false, messageCount: 0, messages: [] as ChatMessage[], lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };

    if (contactInfo.spam) return unchanged;
    if (!isFirstSync && (this.extractPreviewTimestamp(contactInfo.preview) || 0) <= cursorTimestamp) return unchanged;

    try {
      if (cloud) {
        const result = await this.syncContactMessagesPaginated(contact, {
          mode: isFirstSync ? 'full' : 'incremental',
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

      await this.updateContactSyncInfo(contact, latest.id, latest.timestamp);
      return {
        ...unchanged,
        hasNewMessages: !isFirstSync,
        messageCount: isFirstSync ? 0 : messages.length,
        messages: isFirstSync ? [] : messages,
        lastSyncedMessageId: latest.id,
        lastSyncedMessageTimestamp: latest.timestamp,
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

  private async updateContactSyncCloudInfo(
    contact: DbContact,
    lastMessageId: string,
    lastMessageTimestamp: number
  ): Promise<void> {
    try {
      await hybridDataProvider.contacts.update(contact.id, {
        lastSyncedCloudMessageId: lastMessageId,
        lastSyncedCloudMessageTimestamp: lastMessageTimestamp
      });

    } catch (error) {
      debugLogger.error(`Failed to update sync info for contact ${contact.id}:`, error);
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
   * It reads and moves the cloud cursor only. 'incremental' without a cursor runs as 'full'.
   */
  async syncContactMessagesPaginated(
    contact: DbContact,
    options: {
      mode: 'full' | 'incremental';
      batchSize?: number;
      parseQuoteMsg?: boolean;
      download?: boolean;
      onProgress?: (progress: { phase: string; batchCount: number; syncedMessages: number }) => void;
      signal?: AbortSignal;
    }
  ): Promise<{ success: boolean; messageCount: number; lastSyncedMessageId: string; lastSyncedMessageTimestamp: number }> {
    const batchSize = options.batchSize || CHAT_MESSAGE_SYNC_BATCH_SIZE;
    const parseQuoteMsg = options.parseQuoteMsg ?? true;
    const download = options.download ?? true;
    let totalSynced = 0;
    let lastSyncedMessageId = '';
    let lastSyncedMessageTimestamp = 0;
    let batchCount = 0;

    const chatId = contact.contactInfo?.id;
    if (!chatId) {
      return { success: false, messageCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    }

    const stopped = () => ({ success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp });

    try {
      if (!(await this.canUploadMessages())) return stopped();
      if (options.mode === 'incremental') {
        // Incremental sync: get messages after last synced message
        const afterMessageId = contact.customData?.lastSyncedCloudMessageId || '';

        if (!afterMessageId) {
          // No previous sync, fallback to full
          return this.syncContactMessagesPaginated(contact, { ...options, mode: 'full' });
        }

        options.onProgress?.({ phase: 'incremental', batchCount: 0, syncedMessages: 0 });

        let cursorMessageId = afterMessageId;
        const seenCursors = new Set<string>([afterMessageId]);

        while (cursorMessageId) {
          const messages = await this.getIncrementalSyncMessages(chatId, cursorMessageId, batchSize, parseQuoteMsg, download, true);
          if (options.signal?.aborted) return { success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };
          if (!messages || messages.length === 0) {
            break;
          }

          if (!(await this.syncChatMessages(messages))) return stopped();
          const latest = messages[messages.length - 1];
          lastSyncedMessageId = latest.id;
          lastSyncedMessageTimestamp = latest.timestamp;
          totalSynced += messages.length;

          await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);

          batchCount++;
          options.onProgress?.({ phase: 'incremental', batchCount, syncedMessages: totalSynced });
          if (messages.length < batchSize || seenCursors.has(latest.id)) {
            break;
          }
          seenCursors.add(latest.id);
          cursorMessageId = latest.id;
        }

        options.onProgress?.({ phase: 'completed', batchCount, syncedMessages: totalSynced });
      } else {
        // Full sync: fetch in batches of 200
        // First batch
        options.onProgress?.({ phase: 'fetching', batchCount: 0, syncedMessages: 0 });

        let messages = await this.getFirstTimeSyncMessages(chatId, batchSize, parseQuoteMsg, download, true);
        const seenCursors = new Set<string>();
        let olderPageFailed = false;
        if (options.signal?.aborted) return { success: false, messageCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };

        while (messages && messages.length > 0) {
          batchCount++;

          // Upload batch to server
          if (!(await this.syncChatMessages(messages))) return stopped();
          if (options.signal?.aborted) return { success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };

          totalSynced += messages.length;
          const latest = messages[messages.length - 1];
          if (!lastSyncedMessageTimestamp || latest.timestamp > lastSyncedMessageTimestamp) {
            lastSyncedMessageId = latest.id;
            lastSyncedMessageTimestamp = latest.timestamp;
          }

          options.onProgress?.({ phase: 'syncing', batchCount, syncedMessages: totalSynced });

          // If we got fewer than batchSize, we've reached the end
          if (messages.length < batchSize) break;

          // Check cancellation before next batch
          if (options.signal?.aborted) {
            // Save progress so far
            await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
            return { success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };
          }

          // Fetch next batch using the oldest message as cursor (go further back in history)
          const oldestMessage = messages[0];
          if (!oldestMessage?.id || seenCursors.has(oldestMessage.id)) {
            break;
          }
          seenCursors.add(oldestMessage.id);
          try {
            const moreMessages = await this.getBeforeSyncMessages(chatId, oldestMessage.id, batchSize, parseQuoteMsg, download, true);
            messages = (moreMessages && moreMessages.length > 0) ? moreMessages : [];
          } catch (error) {
            debugLogger.error(`Failed to fetch older page for ${chatId}:`, error);
            olderPageFailed = true;
            break;
          }
        }

        // Update contact sync info with the latest message
        if (lastSyncedMessageId) {
          await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
        }

        if (olderPageFailed) {
          return { success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };
        }

        options.onProgress?.({ phase: 'completed', batchCount, syncedMessages: totalSynced });
      }

      return { success: true, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };
    } catch (error) {
      debugLogger.error(`Paginated sync failed for ${chatId}:`, error);
      return { success: false, messageCount: totalSynced, lastSyncedMessageId, lastSyncedMessageTimestamp };
    }
  }
}

export const chatListSyncManager = new ChatListSyncManager();
