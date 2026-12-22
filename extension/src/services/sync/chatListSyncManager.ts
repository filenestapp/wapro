import { ChatMessage, ChatMessagesMap, DbContact } from '../../types/whatsapp';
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

interface ChatTrackingInfo {
  chatId: string;
  lastMessageId: string;
  lastMessageTimestamp: number;
}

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
   * 执行聊天列表同步的三步逻辑：
   * 1. 发送 GET_ALL_CHAT_MESSAGES 事件获取聊天数据
   * 2. 记录同步时间戳和每个chatId的lastMessageID及timestamp（在getAllChatMessages中处理）
   * 3. 调用 /api/user/sync/chat-messages 同步消息
   */
  async performSync(): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;

    try {
      debugLogger.log('Starting chat list sync...');

      // return;

      // 步骤1: 执行sync方法，发送事件GET_ALL_CHAT_MESSAGES
      // 同时会处理步骤2：提取最新消息信息并更新tracking数据
      const messages = await this.getAllChatMessages();

      if (!messages) {
        debugLogger.log('No chat data received, skipping sync');
        return { status: 'failed' };
      }

      // 步骤3: 同步消息到云端
      let syncedChatsCount = 0;
      for (const [chatId, chatMessages] of Object.entries(messages)) {
        await this.syncChatMessages(chatMessages);
        debugLogger.log("Chat synced:", chatId);
        syncedChatsCount++;
      }

      // 更新最后同步时间
      await this.setLastSync(new Date().toISOString());

      debugLogger.log(`Chat list sync completed. Synced ${syncedChatsCount} chats.`);
      return { status: 'succeeded' };

    } catch (error) {
      debugLogger.warn('Chat list sync failed:', error);
      return { status: 'failed' };
    } finally {
      this.syncing = false;
    }
  }

  /**
   * 步骤1: 发送 GET_ALL_CHAT_MESSAGES 事件获取聊天数据
   * 优化：需要读取最近的syncTime作为timestamp，读取excludeMessageIds，使用数据库存储lastMessageIdMap
   */
  private async getAllChatMessages(): Promise<ChatMessagesMap | null> {
    try {
      //return null;
      debugLogger.log('Requesting all chat messages...');

      // 读取最近的syncTime作为timestamp
      const trackingData = await this.getChatSyncTracking();
      const syncTime = trackingData?.syncTimestamp || 0;

      // 读取excludeMessageIds
      const excludeMessageIds = await dbUtils.excludeMessageIds.getBeforeTime(syncTime);

      debugLogger.log('Using syncTime:', syncTime);
      debugLogger.log('Excluding message IDs:', excludeMessageIds.length);

      // 从数据库构建lastMessageIdMap
      const lastMessageIdMap = await dbUtils.chatLastMessages.buildLastMessageIdMap();

      debugLogger.log('Using lastMessageIdMap:', Object.keys(lastMessageIdMap).length, 'chats');

      // 通过 WhatsApp 服务发送 GET_ALL_CHAT_MESSAGES 请求
      const response = await whatsappService.request('GET_ALL_CHAT_MESSAGES', {
        timestamp: syncTime,
        lastMessageIdMap,
        excludeMessageIds,
        parseQuoteMsg: false,
        download: false,
        maxMessagesPerChat: 50
      });

      debugLogger.log('Received chat list data:', response);

      // 简化处理：直接从响应中提取每个chatId的最后一条消息并存储到数据库
      if (response) {
        await dbUtils.chatLastMessages.extractAndStoreFromChatMessagesMap(response);
      }

      return response;

    } catch (error) {
      debugLogger.error('Failed to get all chat messages:', error);
      throw error;
    }
  }

  
  /**
   * 获取聊天追踪信息
   */
  async getChatSyncTracking(): Promise<{ syncTimestamp: number; chats: ChatTrackingInfo[] } | null> {
    try {
      const setting = await db.settings.get(CHAT_SYNC_TRACKING_KEY);
      if (!setting?.value) return null;

      const trackingData = JSON.parse(setting.value);
      return {
        syncTimestamp: trackingData.syncTimestamp,
        chats: trackingData.chats || []
      };
    } catch (error) {
      debugLogger.error('Failed to get chat sync tracking:', error);
      return null;
    }
  }

  /**
   * 步骤3: 调用 /api/user/sync/chat-messages 同步消息 (只做POST同步)
   */
  private async syncChatMessages(messages: ChatMessage[]): Promise<void> {
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping chat message cloud sync');
      return;
    }
    try {
      debugLogger.log('Syncing chat messages to cloud...', messages);

      // 直接调用 POST 同步，不需要 GET 拉取
      // 这里可以传递需要同步的数据，如果没有特定数据则调用通用同步
      await apiClient.request('/user/sync/chat-messages', {
        method: 'POST',
        body: {
          messages: messages
        }
      });

      debugLogger.log('Chat messages sync completed');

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
   * 手动触发旧的批量同步（保留作为备选方案）
   */
  async syncNowLegacy(): Promise<ModuleSyncResult> {
    return this.performSync();
  }

  /**
   * 增量同步：逐个contact同步聊天记录
   * 优化版本，避免一次性加载所有聊天记录
   */
  async performIncrementalSync(): Promise<ModuleSyncResult> {
    if (this.syncing) return { status: 'skipped' };
    this.syncing = true;

    try {
      debugLogger.log('Starting incremental chat sync...');

      // 步骤1: 获取所有有聊天记录的contacts
      const contactsWithChats = await this.getContactsWitChats();
      debugLogger.log(`Found ${contactsWithChats.length} contacts with chat history`);
      const contactsNeedingSync = contactsWithChats.filter(contact => this.shouldSyncCloudIncrementally(contact));
      debugLogger.log(`Found ${contactsNeedingSync.length} contacts with active preview newer than last cloud sync`);

      let syncedCount = 0;
      let newSyncCount = 0;
      let incrementalSyncCount = 0;
      let failedCount = 0;

      // 步骤2: 逐个同步每个contact的聊天记录
      for (const contact of contactsNeedingSync) {
        try {
          const syncResult = await this.syncContactMessages(contact, CHAT_MESSAGE_SYNC_BATCH_SIZE, false, true, true);

          if (!syncResult.success) {
            failedCount++;
            continue;
          }

          if (syncResult.isFirstSync) {
            newSyncCount++;
          } else if (syncResult.hasNewMessages) {
            incrementalSyncCount++;
          }

          syncedCount++;

          // 每同步10个contacts输出一次进度
          if (syncedCount % 10 === 0) {
            debugLogger.log(`Progress: ${syncedCount}/${contactsNeedingSync.length} contacts processed`);
          }

        } catch (error) {
          failedCount++;
          debugLogger.error(`Failed to sync contact ${contact.id}:`, error);
        }
      }

      if (failedCount > 0) {
        debugLogger.warn(`Incremental sync completed with ${failedCount} failed contacts`);
        return { status: 'failed' };
      }

      // 更新最后同步时间
      await this.setLastSync(new Date().toISOString());

      debugLogger.log(`Incremental sync completed: ${syncedCount} total, ${newSyncCount} first-time, ${incrementalSyncCount} incremental`);
      return { status: 'succeeded' };

    } catch (error) {
      debugLogger.error('Incremental sync failed:', error);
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
    if (contact.contactInfo.spam) {
      return false;
    }

    const previewTime = this.extractPreviewTimestamp(contact.contactInfo.preview);
    if (!previewTime) {
      return false;
    }

    const lastCloudSyncTime = contact.customData.lastSyncedCloudMessageTimestamp || 0;
    return lastCloudSyncTime === 0 || previewTime > lastCloudSyncTime;
  }

  /**
   * 同步单个contact的消息
   */
  public async syncContactMessages(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number }> {
    return this.syncContactMessagesInternal(contact, count, parseQuoteMsg, download, cloud);
  }

  private async syncContactMessagesInternal(contact: DbContact, count:number=-1, parseQuoteMsg:boolean=true, download:boolean=true, cloud:boolean=false): Promise<{ success: boolean; isFirstSync: boolean; hasNewMessages: boolean; messageCount: number; messages: ChatMessage[], lastSyncedMessageId :string, lastSyncedMessageTimestamp: number }> {
    const isFirstSync = cloud ? !contact.customData.lastSyncedCloudMessageTimestamp : !contact.customData.lastSyncedMessageTimestamp;
    let hasNewMessages = false;
    let messageCount = 0;
    let messages: ChatMessage[] = [];
    let lastSyncedMessageId = '';
    let lastSyncedMessageTimestamp = 0;

    if(contact.contactInfo.spam) {
      debugLogger.log(`Skipping sync for spam contact ${contact.contactInfo.displayName || contact.contactInfo.id}`);
      return { success: true, isFirstSync, hasNewMessages, messageCount, messages, lastSyncedMessageId, lastSyncedMessageTimestamp };
    }

    try {
      if (isFirstSync) {
        // 首次同步：全量分批获取，直接复用 syncContactMessagesPaginated
        const result = await this.syncContactMessagesPaginated(contact, {
          mode: cloud ? 'cloud' : 'full',
          batchSize: count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE,
          parseQuoteMsg,
          download,
        });
        messageCount = result.messageCount;
        lastSyncedMessageId = result.lastSyncedMessageId;
        lastSyncedMessageTimestamp = result.lastSyncedMessageTimestamp;
        if (!result.success) {
          return { success: false, isFirstSync, hasNewMessages, messageCount, messages, lastSyncedMessageId, lastSyncedMessageTimestamp };
        }
        debugLogger.log(`Full sync completed for ${contact.contactInfo.displayName || contact.contactInfo.id}: ${messageCount} total messages`);
      } else {
        // 增量同步：检查是否有新消息
        const previewTime = this.extractPreviewTimestamp(contact.contactInfo.preview);
        const lastSyncTime = (cloud ? contact.customData.lastSyncedCloudMessageTimestamp || 0 : contact.customData.lastSyncedMessageTimestamp) || 0;
        const lastKnownMessageId = cloud
          ? (contact.customData.lastSyncedCloudMessageId || contact.customData.lastSyncedMessageId || '')
          : (contact.customData.lastSyncedMessageId || '');

        if (lastKnownMessageId && previewTime && previewTime > lastSyncTime) {
          if (cloud) {
            // 云同步按批获取 lastSyncedMessageId 之后的消息，避免一次性拉取过多。
            const result = await this.syncContactMessagesPaginated(contact, {
              mode: 'incremental',
              batchSize: count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE,
              parseQuoteMsg,
              download,
            });
            lastSyncedMessageId = result.lastSyncedMessageId;
            lastSyncedMessageTimestamp = result.lastSyncedMessageTimestamp;
            hasNewMessages = result.messageCount > 0;
            messageCount = result.messageCount;
            if (!result.success) {
              return { success: false, isFirstSync, hasNewMessages, messageCount, messages, lastSyncedMessageId, lastSyncedMessageTimestamp };
            }
          } else {
            messages = await this.getIncrementalSyncMessages(
              contact.contactInfo.id,
              lastKnownMessageId,
              count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE,
              parseQuoteMsg,
              download,
              true
            );

            if (messages && messages.length > 0) {
              await this.syncChatMessages(messages);
              const latestMessage = messages[messages.length - 1];
              await this.updateContactSyncInfo(contact, latestMessage.id, latestMessage.timestamp);
              lastSyncedMessageId = latestMessage.id;
              lastSyncedMessageTimestamp = latestMessage.timestamp;
              hasNewMessages = true;
              messageCount = messages.length;
            }
          }
          debugLogger.log(`Incremental sync for ${contact.contactInfo.displayName || contact.contactInfo.id}: ${messageCount} new messages`);
        } else if (lastKnownMessageId && previewTime && previewTime <= lastSyncTime) {
          debugLogger.log(`Skipping ${contact.contactInfo.displayName || contact.contactInfo.id}: preview is not newer than last sync`);
        }
      }
      return { success: true, isFirstSync, hasNewMessages, messageCount, messages, lastSyncedMessageId, lastSyncedMessageTimestamp };

    } catch (error) {
      debugLogger.error(`Failed to sync messages for contact ${contact.contactInfo.id}:`, error);
      return { success: false, isFirstSync, hasNewMessages, messageCount: 0, messages: [], lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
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
      await db.settings.delete(CHAT_SYNC_TRACKING_KEY);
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
   * Paginated contact message sync with progress and cancellation support.
   * Designed for per-contact sync from the Contacts page UI.
   */
  async syncContactMessagesPaginated(
    contact: DbContact,
    options: {
      mode: 'full' | 'incremental' | 'cloud';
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
    const cloud = options.mode === 'cloud';
    let totalSynced = 0;
    let lastSyncedMessageId = '';
    let lastSyncedMessageTimestamp = 0;
    let batchCount = 0;

    const chatId = contact.contactInfo?.id;
    if (!chatId) {
      return { success: false, messageCount: 0, lastSyncedMessageId: '', lastSyncedMessageTimestamp: 0 };
    }

    try {
      if (options.mode === 'incremental') {
        // Incremental sync: get messages after last synced message
        const afterMessageId = cloud
          ? (contact.customData?.lastSyncedCloudMessageId || '')
          : (contact.customData?.lastSyncedMessageId || '');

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

          await this.syncChatMessages(messages);
          const latest = messages[messages.length - 1];
          lastSyncedMessageId = latest.id;
          lastSyncedMessageTimestamp = latest.timestamp;
          totalSynced += messages.length;

          if (cloud) {
            await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
          } else {
            await this.updateContactSyncInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
          }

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
          await this.syncChatMessages(messages);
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
            if (cloud) {
              await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
            } else {
              await this.updateContactSyncInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
            }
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
          if (cloud) {
            await this.updateContactSyncCloudInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
          } else {
            await this.updateContactSyncInfo(contact, lastSyncedMessageId, lastSyncedMessageTimestamp);
          }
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
