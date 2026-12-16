import { DbSyncQueue } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { db } from '../../utils/database';
import { authService } from '../authService';
import { networkManager } from '../networkManager';

/**
 * 同步队列管理器
 * 用于管理失败的远程同步操作，支持重试机制
 * 队列持久化到 IndexedDB，浏览器重启后可恢复
 */

interface QueueItem {
  id: string;
  operation: () => Promise<any>;
  operationType: string;
  entityType: string;
  entityId?: string;
  timestamp: number;
  retryCount: number;
  lastError?: string;
}

class SyncQueueManager {
  private queue: QueueItem[] = [];
  private processing: boolean = false;
  private maxRetries: number = 3;
  private retryDelay: number = 5000; // 5秒
  private maxRetryDelay: number = 60000; // 60秒
  private processInterval: number = 30000; // 30秒
  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    this.startPeriodicProcessing();
    // this.loadQueueFromDatabase().catch(error => {
    //   debugLogger.error('Failed to load queue from database:', error);
    // });
  }

  /**
   * 添加项目到队列
   */
  async addToQueue(item: Omit<QueueItem, 'retryCount'>, payload?: any) {
    const queueItem: QueueItem = {
      id: item.id,
      operation: item.operation,
      operationType: item.operationType,
      entityType: item.entityType,
      entityId: item.entityId,
      timestamp: item.timestamp || Date.now(),
      lastError: item.lastError,
      retryCount: 0
    };

    // 保存到数据库并获取生成的 ID
    debugLogger.log('add to queue', queueItem, payload);
    try {
      await this.saveQueueToDatabase(queueItem, payload);
      this.queue.push(queueItem);
      debugLogger.log(`Added ${item.operationType} ${item.entityType} to sync queue with ID: ${queueItem.id}`);
    } catch (error) {
      debugLogger.error('Failed to save queue item to database:', error);
    }
  }

  /**
   * 处理队列中的所有项目
   */
  async processQueue(): Promise<void> {
    if (this.processing || this.queue.length === 0) {
      return;
    }
    if (!authService.isAuthenticated()) {
      debugLogger.log('User is not authenticated, skipping sync queue processing');
      return;
    }
    const state = await authService.getState();
    if (state.isOnline === false) {
      debugLogger.warn('Network is offline, skipping queue processing');
      return;
    }

    this.processing = true;
    debugLogger.log(`Processing sync queue with ${this.queue.length} items`);

    const itemsToProcess = [...this.queue];
    const successfulItems: string[] = [];

    for (const item of itemsToProcess) {
      try {
        await this.processItem(item);
        successfulItems.push(item.id!);
        debugLogger.log(`Successfully synced ${item.operationType} ${item.entityType}`);
      } catch (error) {
        item.lastError = error as string;
        item.retryCount++;

        // 更新数据库中的重试次数
        await this.updateRetryCountInDatabase(item).catch(err => {
          debugLogger.error('Failed to update retry count:', err);
        });

        if (item.retryCount >= this.maxRetries) {
          debugLogger.error(`Max retries reached for ${item.operationType} ${item.entityType}:`, error);
          successfulItems.push(item.id!); // 移除达到最大重试次数的项目
        } else {
          debugLogger.warn(`Retry ${item.retryCount}/${this.maxRetries} for ${item.operationType} ${item.entityType}:`, error);
        }
      }
    }

    // 移除成功处理的项目
    this.queue = this.queue.filter(item => !successfulItems.includes(item.id));

    // 从数据库中删除成功处理的项目
    await this.removeItemsFromDatabase(successfulItems).catch(error => {
      debugLogger.error('Failed to remove items from database:', error);
    });

    this.processing = false;
    debugLogger.log(`Queue processing completed. ${this.queue.length} items remaining`);
  }

  /**
   * 处理单个队列项目
   */
  private async processItem(item: QueueItem): Promise<void> {
    // 计算延迟时间（指数退避）
    // const delay = Math.min(
    //   this.retryDelay * Math.pow(2, item.retryCount),
    //   this.maxRetryDelay
    // );

    // if (item.retryCount > 0) {
    //   debugLogger.log(`Waiting ${delay}ms before retry for ${item.operationType} ${item.entityType}`);
    //   await new Promise(resolve => setTimeout(resolve, delay));
    // }

    await item.operation();
  }

  /**
   * 启动定期处理
   */
  private startPeriodicProcessing() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }

    this.intervalId = setInterval(() => {
      this.processQueue().catch(error => {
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
    this.queue = [];

    // 清空数据库中的队列
    try {
      await db.syncQueue.clear();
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
      payload: payload
    };

    const id = await db.syncQueue.add(serializedItem);
    return id as string;
  }

  /**
   * 更新数据库中队列项的重试次数
   */
  private async updateRetryCountInDatabase(item: QueueItem): Promise<void> {
    try {
      if (item.id) {
        await db.syncQueue.update(item.id, {
          retryCount: item.retryCount,
          lastError: item.lastError
        });
      }
    } catch (error) {
      debugLogger.error('Failed to update retry count in database:', error);
    }
  }

  /**
   * 从数据库加载队列
   */
  private async loadQueueFromDatabase(): Promise<void> {
    try {
      const items = await db.syncQueue.toArray();

      if (items.length === 0) {
        debugLogger.log('No sync queue items found in database');
        return;
      }

      debugLogger.log(`Loading ${items.length} items from sync queue database...`);

      // 注意：operation 函数无法序列化，需要在 APP 初始化时通过 rebuildOperations 重建
      // 这里只加载元数据，等待重建操作函数
      this.queue = items.map(dbItem => ({
        id: dbItem.id,
        operation: () => Promise.resolve(), // 占位符，需要在 APP 初始化时重建
        operationType: dbItem.operationType,
        entityType: dbItem.entityType,
        entityId: dbItem.entityId,
        timestamp: dbItem.timestamp,
        retryCount: 0,
        lastError: ''
      }));

      debugLogger.log(`Loaded ${items.length} queue items from database (operations need to be rebuilt)`);
    } catch (error) {
      debugLogger.error('Failed to load sync queue from database:', error);
    }
  }

  /**
   * 从数据库中删除队列项
   */
  private async removeItemsFromDatabase(items: string[]): Promise<void> {
    try {
      for (const item of items) {
        await db.syncQueue.delete(item);
      }
    } catch (error) {
      debugLogger.error('Failed to remove items from database:', error);
    }
  }

  /**
   * 重新构建队列项的操作函数
   * 在 APP 初始化时调用，从数据库恢复队列并重建操作
   */
  async rebuildOperationsFromDatabase(
    operationBuilder: (item: DbSyncQueue) => (() => Promise<any>) | null
  ): Promise<void> {
    try {
      const items = await db.syncQueue.toArray();

      if (items.length === 0) {
        return;
      }

      debugLogger.log(`Rebuilding operations for ${items.length} queue items...`);

      for (const item of items) {
        const operation = operationBuilder(item);

        if (operation) {
          const queueItem: QueueItem = {
            id: item.id,
            operation,
            operationType: item.operationType,
            entityType: item.entityType,
            entityId: item.entityId,
            timestamp: item.timestamp,
            retryCount: item.retryCount,
            lastError: item.lastError || ''
          };

          this.queue.push(queueItem);
        } else {
          debugLogger.warn(`Could not rebuild operation for ${item.operationType} ${item.entityType}`);
          // 删除无法重建的项目
          await db.syncQueue.delete(item.id!);
        }
      }

      debugLogger.log(`Successfully rebuilt ${this.queue.length} queue operations`);

      // 立即处理一次队列
      await this.processQueue();
    } catch (error) {
      debugLogger.error('Failed to rebuild operations from database:', error);
    }
  }

  /**
   * 设置最大重试次数
   */
  setMaxRetries(maxRetries: number) {
    this.maxRetries = maxRetries;
  }

  /**
   * 设置重试延迟
   */
  setRetryDelay(retryDelay: number) {
    this.retryDelay = retryDelay;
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