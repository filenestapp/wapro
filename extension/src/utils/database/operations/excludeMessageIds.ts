import { db } from '../../database';
import type { DbExcludeMessageId } from '../../../types/whatsapp';

export const excludeMessageIdsOperations = {
  /**
   * 添加一个已处理的消息ID到排除列表
   */
  async add(messageId: string, timestamp: number): Promise<DbExcludeMessageId> {
    const record = {
      id: messageId, // 使用messageId作为主键，避免重复
      messageId,
      timestamp,
      createdAt: new Date()
    } as DbExcludeMessageId;
    await db.excludeMessageIds.put(record);
    return record;

  },

  /**
   * 批量添加已处理的消息ID
   */
  async addBatch(items: Array<{ messageId: string; timestamp: number }>): Promise<void> {
    const records = items.map(item => ({
      id: item.messageId, // 使用messageId作为主键，避免重复
      messageId: item.messageId,
      timestamp: item.timestamp,
      createdAt: new Date()
    }));
    await db.excludeMessageIds.bulkPut(records);
  },

  /**
   * 检查消息ID是否在排除列表中
   */
  async exists(messageId: string): Promise<boolean> {
    const record = await db.excludeMessageIds.get(messageId);
    return record !== undefined;
  },

  /**
   * 获取所有排除的消息ID列表
   */
  async getAll(): Promise<string[]> {
    const records = await db.excludeMessageIds.toArray();
    return records.map(record => record.messageId);
  },

  /**
   * 根据时间范围获取排除的消息ID
   */
  async getByTimeRange(startTime: number, endTime: number): Promise<string[]> {
    const records = await db.excludeMessageIds
      .where('timestamp')
      .between(startTime, endTime)
      .toArray();
    return records.map(record => record.messageId);
  },

  /**
   * 获取指定时间戳之前的所有消息ID（用于同步）
   */
  async getBeforeTime(timestamp: number): Promise<Record<string, boolean>> {
    const records = await db.excludeMessageIds
      .where('timestamp')
      .belowOrEqual(timestamp)
      .toArray();
    return records.reduce((set, r) => {
      set[r.messageId] = true;
      return set;
    }, {} as Record<string, boolean>);
  },

  /**
   * 删除指定的消息ID
   */
  async remove(messageId: string): Promise<void> {
    await db.excludeMessageIds.delete(messageId);
  },

  /**
   * 清理过期的排除记录（保留最近N天的记录）
   */
  async cleanup(olderThanDays: number = 30): Promise<void> {
    const cutoffTime = Date.now() - (olderThanDays * 24 * 60 * 60 * 1000);
    await db.excludeMessageIds.where('timestamp').below(cutoffTime).delete();
  },

  /**
   * 获取排除消息的总数
   */
  async getCount(): Promise<number> {
    return await db.excludeMessageIds.count();
  },

  /**
   * 清空所有排除记录
   */
  async clear(): Promise<void> {
    await db.excludeMessageIds.clear();
  }
};
// Export type for IDE support
export type ExcludeMessageIdsOps = ReturnType<typeof createexcludeMessageIdsOps>;
