import { db } from '../../database';
import type { DbMessageIndexEntry } from '../../../types/whatsapp';

export const messageIndexOperations = {
  /**
   * 添加一个消息索引条目
   */
  async add(entry: {
    messageId: string;
    campaignId: string;
    contactId: string;
    messageIndex?: number;
    mediaIndex?: number;
    timestamp: number;
  }): Promise<DbMessageIndexEntry> {
    const record = {
      id: entry.messageId, // 使用messageId作为主键
      messageId: entry.messageId,
      campaignId: entry.campaignId,
      contactId: entry.contactId,
      messageIndex: entry.messageIndex,
      mediaIndex: entry.mediaIndex,
      timestamp: entry.timestamp,
      createdAt: new Date()
    } as DbMessageIndexEntry;
    await db.messageIndex.put(record);
    return record;
  },

  /**
   * 批量添加消息索引条目
   */
  async addBatch(entries: Array<{
    messageId: string;
    campaignId: string;
    contactId: string;
    messageIndex?: number;
    mediaIndex?: number;
    timestamp: number;
  }>): Promise<void> {
    const records = entries.map(entry => ({
      id: entry.messageId,
      messageId: entry.messageId,
      campaignId: entry.campaignId,
      contactId: entry.contactId,
      messageIndex: entry.messageIndex,
      mediaIndex: entry.mediaIndex,
      timestamp: entry.timestamp,
      createdAt: new Date()
    }));
    await db.messageIndex.bulkPut(records);
  },

  /**
   * 根据messageId查找索引条目
   */
  async get(messageId: string): Promise<DbMessageIndexEntry | undefined> {
    return await db.messageIndex.get(messageId);
  },

  /**
   * 批量查找多个messageId的索引条目
   */
  async getMultiple(messageIds: string[]): Promise<DbMessageIndexEntry[]> {
    return await db.messageIndex.bulkGet(messageIds).then(entries =>
      entries.filter((e): e is DbMessageIndexEntry => e !== undefined)
    );
  },

  /**
   * 根据campaignId查找所有相关消息
   */
  async getByCampaign(campaignId: string): Promise<DbMessageIndexEntry[]> {
    return await db.messageIndex.where('campaignId').equals(campaignId).toArray();
  },

  /**
   * 根据contactId查找所有相关消息
   */
  async getByContact(contactId: string): Promise<DbMessageIndexEntry[]> {
    return await db.messageIndex.where('contactId').equals(contactId).toArray();
  },

  /**
   * 删除指定campaign的所有消息索引
   */
  async removeByCampaign(campaignId: string): Promise<number> {
    const keys = await db.messageIndex.where('campaignId').equals(campaignId).primaryKeys();
    return await db.messageIndex.bulkDelete(keys);
  },

  /**
   * 删除指定的消息索引
   */
  async remove(messageId: string): Promise<void> {
    await db.messageIndex.delete(messageId);
  },

  /**
   * 清理过期的索引记录（保留最近N天的记录）
   */
  async cleanup(olderThanDays: number = 30): Promise<number> {
    const cutoffTime = Date.now() - (olderThanDays * 24 * 60 * 60 * 1000);
    const keys = await db.messageIndex.where('timestamp').below(cutoffTime).primaryKeys();
    if (keys.length > 0) {
      await db.messageIndex.bulkDelete(keys);
    }
    return keys.length;
  },

  /**
   * 获取消息索引的总数
   */
  async getCount(): Promise<number> {
    return await db.messageIndex.count();
  },

  /**
   * 清空所有索引记录
   */
  async clear(): Promise<void> {
    await db.messageIndex.clear();
  }
};

// Export type for IDE support
export type MessageIndexOps = typeof messageIndexOperations;
