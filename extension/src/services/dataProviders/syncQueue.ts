import { DbSyncQueue } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { getCurrentDatabase } from '../../utils/database';
import type { WAProDatabase } from '../../utils/database/schema';
import { authService } from '../authService';
import { currentAccount, currentUser, isAccount } from '../currentAccount';
import { isAccountEmailUnverified, isCloudSyncRefusal, planAllowsCloudWrite } from '../billingService';

/** Failed sync operations are retried by the periodic queue worker. */
interface QueueItem {
  id: string;
  operation: () => Promise<any>;
  operationType: string;
  entityType: string;
  entityId?: string;
  timestamp: number;
  retryCount: number;
  lastError?: string;
  /** Only this user can send it. For to-dos. */
  user?: string;
  /** Everything else is only sent by this workspace and user, with the database it was saved in. */
  account: string;
  database: WAProDatabase;
}

type NewQueueItem = Omit<QueueItem, 'retryCount' | 'account' | 'database'> & Partial<Pick<QueueItem, 'account' | 'database'>>;

const userOf = (entityType: string, payload: any): string | undefined => entityType === 'todo' ? payload?.user : undefined;

/** Otherwise it waits until its account is back. */
const mayBeSentNow = (item: QueueItem): boolean => item.entityType === 'todo'
  ? item.user === undefined || item.user === currentUser()
  : item.account === currentAccount() && item.database === getCurrentDatabase();

class SyncQueueManager {
  private queue: QueueItem[] = [];
  private processing: boolean = false;
  private readonly retryPolicy = { maxRetries: 3, retryDelay: 5000 };
  private processInterval: number = 30000; // 30秒
  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    this.startPeriodicProcessing();
  }

  /**
   * 添加项目到队列
   */
  async addToQueue(item: NewQueueItem, payload?: any) {
    // Chat messages are not retried here: the chat sync uploads what is missing from its own cursor.
    if (item.entityType === 'chatMessages') return;

    const queueItem: QueueItem = {
      id: item.id,
      operation: item.operation,
      operationType: item.operationType,
      entityType: item.entityType,
      entityId: item.entityId,
      timestamp: item.timestamp || Date.now(),
      lastError: item.lastError,
      user: userOf(item.entityType, payload),
      account: item.account ?? currentAccount(),
      database: item.database ?? getCurrentDatabase(),
      retryCount: 0
    };
    // Nobody could send it.
    if (queueItem.entityType !== 'todo' && !isAccount(queueItem.account)) return;

    // 保存到数据库并获取生成的 ID
    try {
      await this.saveQueueToDatabase(queueItem, payload);
      // A rebuild in between has read it from the database.
      if (!this.queue.some(({ id }) => id === queueItem.id)) this.queue.push(queueItem);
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
      if (!mayBeSentNow(item)) continue;
      // The change is saved locally. Keeping it here could overwrite newer data after an upgrade.
      if (!planAllowsCloudWrite(item.operationType, item.entityType)) {
        if (!isAccountEmailUnverified()) successfulItems.push(item.id);
        continue;
      }
      try {
        await this.processItem(item);
        successfulItems.push(item.id!);
        debugLogger.log(`Successfully synced ${item.operationType} ${item.entityType}`);
      } catch (error) {
        // The account changed during the request.
        if (!mayBeSentNow(item)) continue;
        if (await isCloudSyncRefusal(error)) {
          successfulItems.push(item.id);
          continue;
        }
        item.lastError = error as string;
        item.retryCount++;

        // 更新数据库中的重试次数
        await this.updateRetryCountInDatabase(item).catch(err => {
          debugLogger.error('Failed to update retry count:', err);
        });

        // Without its queue entry a deleted to-do would come back from the cloud and could be sent.
        const keep = item.entityType === 'todo' && item.operationType === 'delete';
        if (item.retryCount >= this.retryPolicy.maxRetries && !keep) {
          debugLogger.error(`Max retries reached for ${item.operationType} ${item.entityType}:`, error);
          successfulItems.push(item.id!); // 移除达到最大重试次数的项目
        } else {
          debugLogger.warn(`Retry ${item.retryCount}/${this.retryPolicy.maxRetries} for ${item.operationType} ${item.entityType}:`, error);
        }
      }
    }

    // 从数据库中删除成功处理的项目
    // First, or a rebuild in between would read them again.
    await this.removeItemsFromDatabase(successfulItems);

    // 移除成功处理的项目
    this.queue = this.queue.filter(item => !successfulItems.includes(item.id));

    this.processing = false;
    debugLogger.log(`Queue processing completed. ${this.queue.length} items remaining`);
  }

  /** Remove an item that was sent outside the queue. */
  async removeFromQueue(id: string): Promise<void> {
    await this.removeItemsFromDatabase([id]);
    this.queue = this.queue.filter(item => item.id !== id);
  }

  /**
   * 处理单个队列项目
   */
  private async processItem(item: QueueItem): Promise<void> {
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
      account: item.account
    };

    const id = await item.database.syncQueue.add(serializedItem);
    return id as string;
  }

  /**
   * 更新数据库中队列项的重试次数
   */
  private async updateRetryCountInDatabase(item: QueueItem): Promise<void> {
    try {
      if (item.id) {
        await item.database.syncQueue.update(item.id, {
          retryCount: item.retryCount,
          lastError: item.lastError
        });
      }
    } catch (error) {
      debugLogger.error('Failed to update retry count in database:', error);
    }
  }

  /**
   * 从数据库中删除队列项
   */
  private async removeItemsFromDatabase(items: string[]): Promise<void> {
    for (const item of items) {
      try {
        const database = this.queue.find(({ id }) => id === item)?.database ?? getCurrentDatabase();
        await database.syncQueue.delete(item);
      } catch (error) {
        // The database of one item can be closed.
        debugLogger.error('Failed to remove an item from the database:', error);
      }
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
      const database = getCurrentDatabase();
      const items = await database.syncQueue.toArray();

      if (items.length === 0) {
        return;
      }

      debugLogger.log(`Rebuilding operations for ${items.length} queue items...`);

      // Nothing is awaited in this loop, or an item that was sent meanwhile would be added again.
      const unusable: string[] = [];
      for (const item of items) {
        // This also runs after a reconnection, when the queue is still in memory.
        if (this.queue.some(({ id, database: own }) => id === item.id && own === database)) continue;
        // Without an account nobody may send it.
        const operation = item.entityType === 'todo' || isAccount(item.account) ? operationBuilder(item) : null;

        if (operation) {
          const queueItem: QueueItem = {
            id: item.id,
            operation,
            operationType: item.operationType,
            entityType: item.entityType,
            entityId: item.entityId,
            timestamp: item.timestamp,
            retryCount: item.retryCount,
            lastError: item.lastError || '',
            user: userOf(item.entityType, item.payload),
            account: item.account ?? '',
            database
          };

          // Without the one from a closed connection to the same database.
          this.queue = [...this.queue.filter(({ id }) => id !== item.id), queueItem];
        } else {
          debugLogger.warn(`Could not rebuild operation for ${item.operationType} ${item.entityType}`);
          unusable.push(item.id);
        }
      }
      // 删除无法重建的项目
      await database.syncQueue.bulkDelete(unusable);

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
    this.retryPolicy.maxRetries = maxRetries;
  }

  /**
   * Keep the configured retry delay for compatibility. Processing uses the periodic interval.
   */
  setRetryDelay(retryDelay: number) {
    this.retryPolicy.retryDelay = retryDelay;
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