import { db } from '../../database';
import { debugLogger } from '../../../utils/debug';
import type { DbChatLastMessage } from '../../../types/whatsapp';

export const chatLastMessagesOperations = {
  /**
   * 添加或更新一个chat的最新消息信息
   */
  async upsert(chatId: string, messageId: string, timestamp: number): Promise<DbChatLastMessage> {
    const record = {
      chatId,
      lastMessageId: messageId,
      lastMessageTimestamp: timestamp,
      updatedAt: new Date()
    } as DbChatLastMessage;

    await db.chatLastMessages.put(record);
    return record;
  },

  /**
   * 批量添加或更新多个chat的最新消息信息
   */
  async upsertBatch(items: Array<{ chatId: string; messageId: string; timestamp: number }>): Promise<void> {
    const records = items.map(item => ({
      chatId: item.chatId,
      lastMessageId: item.messageId,
      lastMessageTimestamp: item.timestamp,
      updatedAt: new Date()
    }));
    await db.chatLastMessages.bulkPut(records);
  },

  /**
   * 获取指定chat的最新消息信息
   */
  async get(chatId: string): Promise<DbChatLastMessage | undefined> {
    return await db.chatLastMessages.get(chatId);
  },

  /**
   * 获取所有chat的最新消息信息
   */
  async getAll(): Promise<DbChatLastMessage[]> {
    return await db.chatLastMessages.toArray();
  },

  /**
   * 获取指定时间戳之前更新的chat最新消息信息
   */
  async getBeforeTime(timestamp: number): Promise<DbChatLastMessage[]> {
    return await db.chatLastMessages
      .where('lastMessageTimestamp')
      .belowOrEqual(timestamp)
      .toArray();
  },

  /**
   * 构建lastMesageIdMap对象，用于WhatsApp请求
   */
  async buildLastMessageIdMap(): Promise<Record<string, { messageId: string; timestamp: number }>> {
    const records = await db.chatLastMessages.toArray();
    return records.reduce((map, record) => {
      map[record.chatId] = {
        messageId: record.lastMessageId,
        timestamp: record.lastMessageTimestamp
      };
      return map;
    }, {} as Record<string, { messageId: string; timestamp: number }>);
  },

  /**
   * 删除指定chat的最新消息信息
   */
  async remove(chatId: string): Promise<void> {
    await db.chatLastMessages.delete(chatId);
  },

  /**
   * 清空所有最新消息信息
   */
  async clear(): Promise<void> {
    await db.chatLastMessages.clear();
  },

  /**
   * 获取最新消息的总数
   */
  async getCount(): Promise<number> {
    return await db.chatLastMessages.count();
  },

  /**
   * 检查chat是否存在
   */
  async exists(chatId: string): Promise<boolean> {
    const record = await db.chatLastMessages.get(chatId);
    return record !== undefined;
  },

  /**
   * 从ChatMessagesMap中提取最新消息信息并存储
   * 简化版本：直接取每个chat数组的最后一条消息
   */
  async extractAndStoreFromChatMessagesMap(chatMessagesMap: Record<string, any[]>): Promise<void> {
    const upsertItems: Array<{ chatId: string; messageId: string; timestamp: number }> = [];

    for (const [chatId, messages] of Object.entries(chatMessagesMap)) {
      if (!messages || messages.length === 0) {
        continue;
      }

      // 直接取最后一条消息作为最新消息
      const latestMessage = messages[messages.length - 1];
      if (latestMessage && latestMessage.id && latestMessage.timestamp) {
        upsertItems.push({
          chatId,
          messageId: latestMessage.id,
          timestamp: latestMessage.timestamp
        });
      }
    }

    if (upsertItems.length > 0) {
      await this.upsertBatch(upsertItems);
      debugLogger.log(`Updated last message info for ${upsertItems.length} chats`);
    }
  }
};
// Export type for IDE support
export type ChatLastMessagesOps = ReturnType<typeof createchatLastMessagesOps>;
