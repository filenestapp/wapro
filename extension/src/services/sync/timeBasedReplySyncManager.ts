import { startTimer } from '../access';
import type { DbTimeBasedReply } from '../../types/whatsapp';
import type { RemoteTimeBasedReply } from '../dataProviders/types';
import { debugLogger } from '../../utils/debug';
import { t } from '../../utils/translation';
import { remoteDataProvider, localDataProvider } from '../dataProvider';
import { isCloudSyncEnabled } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { changeWaits, watchDeletions, type DeletedHere } from './deletedHere';

export interface TimeBasedReplySyncOptions {
  batchSize?: number;
  onProgress?: (progress: TimeBasedReplySyncProgress) => void;
}

export interface TimeBasedReplySyncProgress {
  current: number;
  total: number;
  phase: 'loading-local' | 'loading-remote' | 'uploading' | 'downloading' | 'resolving-conflicts' | 'completed';
  message: string;
}

export interface TimeBasedReplySyncResult extends ModuleSyncResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  errors: string[];
}

export interface TimeBasedReplyConflict {
  replyId: string;
  localReply: DbTimeBasedReply;
  remoteReply: RemoteTimeBasedReply;
  conflictType: 'version' | 'timestamp' | 'enabled';
}

class TimeBasedReplySyncManager {
  private issyncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  /**
   * 执行timeBasedReplies的双向同步
   */
  async performSync(options: TimeBasedReplySyncOptions = {}): Promise<TimeBasedReplySyncResult> {
    if (this.issyncing) {
      return {
        status: 'skipped',
        uploaded: 0,
        downloaded: 0,
        conflicts: 0,
        errors: []
      };
    }

    // Check if cloud sync is enabled
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping timeBasedReply sync');
      return {
        status: 'skipped',
        uploaded: 0,
        downloaded: 0,
        conflicts: 0,
        errors: []
      };
    }

    this.issyncing = true;
    debugLogger.log('timeBasedReplySyncManager performSync');
    const result: TimeBasedReplySyncResult = {
      status: 'failed',
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      errors: []
    };

    try {
      // 1. 加载本地数据
      options.onProgress?.({
        current: 10,
        total: 100,
        phase: 'loading-local',
        message: t('loadingLocalData')
      });

      const localReplies = await localDataProvider.timeBasedReplies.list();
      debugLogger.log('timeBasedReplySyncManager localReplies', localReplies);

      // 2. 加载远程数据
      options.onProgress?.({
        current: 20,
        total: 100,
        phase: 'loading-remote',
        message: t('loadingRemoteData')
      });

      const deletedHere = watchDeletions('timeBasedReply');
      const remoteReplies = await remoteDataProvider.timeBasedReplies.list(false);
      debugLogger.log('timeBasedReplySyncManager remoteReplies', remoteReplies);
      // 3. 分析差异
      const {
        toUpload,
        toDownload,
        conflicts
      } = this.analyzeDifferences(localReplies, remoteReplies);
      debugLogger.log('timeBasedReplySyncManager diff', toUpload, toDownload, conflicts);

      // 4. 上传本地变更
      if (toUpload.length > 0) {
        options.onProgress?.({
          current: 40,
          total: 100,
          phase: 'uploading',
          message: t('uploadingChanges') + ' (' + toUpload.length + ' items)'
        });

        result.uploaded = await this.uploadTimeBasedReplies(toUpload, options, result.errors);
      }

      // 5. 下载远程变更
      if (toDownload.length > 0) {
        options.onProgress?.({
          current: 70,
          total: 100,
          phase: 'downloading',
          message: t('downloadingChanges') + ' (' + toDownload.length + ' items)'
        });

        result.downloaded = await this.downloadTimeBasedReplies(toDownload, deletedHere, options, result.errors);
      }

      // 6. 处理冲突
      if (conflicts.length > 0) {
        options.onProgress?.({
          current: 90,
          total: 100,
          phase: 'resolving-conflicts',
          message: t('resolvingConflicts') + ' (' + conflicts.length + ' conflicts)'
        });

        result.conflicts = await this.resolveConflicts(conflicts, options, result.errors);
      }

      if (result.errors.length > 0) {
        result.status = 'failed';
        return result;
      }

      options.onProgress?.({
        current: 100,
        total: 100,
        phase: 'completed',
        message: t('syncCompleted')
      });

      result.status = 'succeeded';
      return result;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown sync error';
      debugLogger.warn('TimeBasedReply sync failed:', error);
      result.errors.push(errorMessage);
      result.status = 'failed';
      return result;
    } finally {
      this.issyncing = false;
    }
  }

  /**
   * 分析本地和远程数据的差异
   */
  private analyzeDifferences(
    localReplies: DbTimeBasedReply[],
    remoteReplies: RemoteTimeBasedReply[]
  ): {
    toUpload: DbTimeBasedReply[];
    toDownload: DbTimeBasedReply[];
    conflicts: TimeBasedReplyConflict[];
  } {
    const toUpload: DbTimeBasedReply[] = [];
    const toDownload: DbTimeBasedReply[] = [];
    const conflicts: TimeBasedReplyConflict[] = [];

    const remoteMap = new Map(remoteReplies.map(reply => [reply.id?.toString(), reply]));
    const localMap = new Map(localReplies.map(reply => [reply.id?.toString(), reply]));

    // 检查本地数据
    for (const localReply of localReplies) {
      const replyId = localReply.id?.toString();
      if (!replyId) continue;

      const remoteReply = remoteMap.get(replyId);

      if (!remoteReply) {
        // 本地有，远程没有 - 需要上传
        toUpload.push(localReply);
      } else {
        // 两边都有 - 检查是否冲突
        const conflict = this.detectConflict(localReply, remoteReply);
        if (conflict) {
          conflicts.push(conflict);
        }
      }
    }

    // 检查远程数据
    for (const remoteReply of remoteReplies) {
      const replyId = remoteReply.id?.toString();
      if (!replyId) continue;

      const localReply = localMap.get(replyId);
      if (!localReply && !remoteReply.deleted) {
        // 远程有，本地没有 - 需要下载
        toDownload.push(remoteReply);
      }
    }

    return { toUpload, toDownload, conflicts };
  }

  /**
   * 检测冲突
   */
  private detectConflict(
    localReply: DbTimeBasedReply,
    remoteReply: RemoteTimeBasedReply
  ): TimeBasedReplyConflict | null {
    const replyId = localReply.id?.toString();
    if (!replyId) return null;

    // 检查版本冲突
    const localVersion = localReply.version || 0;
    const remoteVersion = remoteReply.version || 0;

    if (localVersion !== remoteVersion || remoteReply.deleted) {
      return {
        replyId,
        localReply,
        remoteReply,
        conflictType: 'version'
      };
    }

    return null;
  }

  /**
   * 上传本地变更到远程
   */
  private async uploadTimeBasedReplies(replies: DbTimeBasedReply[], options: TimeBasedReplySyncOptions, errors: string[] = []): Promise<number> {
    const batchSize = options.batchSize || 10;
    let uploadedCount = 0;

    for (let i = 0; i < replies.length; i += batchSize) {
      const batch = replies.slice(i, i + batchSize);

      try {
        const uploadPromises = batch.map(async (reply) => {
          const payload = this.prepareTimeBasedReplyForUpload(reply);

          if (reply.id) {
            // 更新现有reply
            const updated = await remoteDataProvider.timeBasedReplies.update(reply.id, payload, false, false);
            // The cloud does not have it yet.
            if (!updated) await remoteDataProvider.timeBasedReplies.create(payload, false, false);
            // await apiClient.request(`/user/sync/timebased-replies/${reply.id}`, {
            //   method: 'PUT',
            //   body: payload
            // });
          } else {
            // 创建新reply
            await remoteDataProvider.timeBasedReplies.create(payload, false, false);
            // await apiClient.request('/user/sync/timebased-replies', {
            //   method: 'POST',
            //   body: payload
            // });
          }
        });

        await Promise.all(uploadPromises);
        uploadedCount += batch.length;

        // 报告进度
        if (options.onProgress) {
          const progress = Math.round(50 + (uploadedCount / replies.length) * 20);
          options.onProgress({
            current: progress,
            total: 100,
            phase: 'uploading',
            message: t('progressTemplate', {
              current: uploadedCount,
              total: replies.length,
              message: t('uploadingChanges')
            })
          });
        }

      } catch (error) {
        debugLogger.error(`Failed to upload time-based reply batch starting at ${i}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to upload time-based reply batch');
        // 继续处理其他批次
      }
    }

    return uploadedCount;
  }

  /**
   * 下载远程变更到本地
   */
  private async downloadTimeBasedReplies(replies: DbTimeBasedReply[], deletedHere: DeletedHere, options: TimeBasedReplySyncOptions, errors: string[] = []): Promise<number> {
    let downloadedCount = 0;

    for (const reply of replies) {
      try {
        if (reply.id) {
          const existing = await localDataProvider.timeBasedReplies.get(reply.id);
          if (existing) {
            const existingVersion = existing.version || 0;
            const remoteVersion = reply.version || 0;
            if (remoteVersion > existingVersion) {
              await localDataProvider.timeBasedReplies.update(reply.id, this.convertTimeBasedReplyToPayload(reply));
            }
          } else if (!(await deletedHere(reply.id))) {
            await localDataProvider.timeBasedReplies.create(this.convertTimeBasedReplyToPayload(reply));
          }
        }
        downloadedCount++;

        // 报告进度
        if (options.onProgress) {
          const progress = Math.round(70 + (downloadedCount / replies.length) * 15);
          options.onProgress({
            current: progress,
            total: 100,
            phase: 'downloading',
            message: t('progressTemplate', {
              current: downloadedCount,
              total: replies.length,
              message: t('downloadingChanges')
            })
          });
        }

      } catch (error) {
        debugLogger.error(`Failed to download time-based reply ${reply.id}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to download time-based reply');
      }
    }

    return downloadedCount;
  }

  /**
   * 解决冲突
   */
  private async resolveConflicts(conflicts: TimeBasedReplyConflict[], _options: TimeBasedReplySyncOptions, errors: string[] = []): Promise<number> {
    let resolvedCount = 0;

    for (const conflict of conflicts) {
      try {
        // 默认策略：版本最新的获胜。云端已删除的也一样：删除之后在本机改过的，版本不会更低，会重新上传
        const localVersion = conflict.localReply.version || 0;
        const remoteVersion = conflict.remoteReply.version || 0;

        if (localVersion >= remoteVersion) {
          // 本地更新，上传到云端
          const payload = this.prepareTimeBasedReplyForUpload(conflict.localReply);
          await remoteDataProvider.timeBasedReplies.update(conflict.replyId, payload, false, false);
          // await apiClient.request(`/user/sync/timebased-replies/${conflict.replyId}`, {
          //   method: 'PUT',
          //   body: payload
          // });
        } else if (conflict.remoteReply.deleted) {
          // The waiting edit brings it back.
          if (await changeWaits('timeBasedReply', conflict.replyId)) continue;
          await localDataProvider.timeBasedReplies.delete(conflict.replyId);
        } else {
          // 远程更新，下载到本地 - 只更新本地数据库
          const payload = this.convertTimeBasedReplyToPayload(conflict.remoteReply);
          await localDataProvider.timeBasedReplies.update(conflict.replyId, payload);
        }

        resolvedCount++;

      } catch (error) {
        debugLogger.error(`Failed to resolve conflict for time-based reply ${conflict.replyId}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to resolve time-based reply conflict');
      }
    }

    return resolvedCount;
  }

  /**
   * 将DbTimeBasedReply转换为API payload格式
   */
  private convertTimeBasedReplyToPayload(reply: DbTimeBasedReply): any {
    return {
      id: reply.id,
      name: reply.name,
      startTime: reply.startTime,
      endTime: reply.endTime,
      message: reply.message,
      daysOfWeek: reply.daysOfWeek,
      enabled: reply.enabled || false,
      version: reply.version || 0,
    };
  }

  /**
   * 准备上传的time-based reply数据
   */
  private prepareTimeBasedReplyForUpload(reply: DbTimeBasedReply): any {
    return {
      id: reply.id,
      name: reply.name,
      startTime: reply.startTime,
      endTime: reply.endTime,
      message: reply.message,
      daysOfWeek: reply.daysOfWeek,
      enabled: reply.enabled || false,
      updatedAt: new Date().toISOString(),
      version: (reply.version || 1)
    };
  }

  /**
   * 执行完整的双向同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(options: TimeBasedReplySyncOptions = {}): Promise<TimeBasedReplySyncResult> {
    return this.performSync(options);
  }

  /**
   * 启动定时同步
   */
  startInterval(intervalMs: number = 300000): void {
    if (this.intervalId) {
      return;
    }
    // 5分钟间隔
    this.intervalId = startTimer('cloud', () => {
      if (!this.issyncing) {
        this.performSync().catch(error => {
          debugLogger.error('Scheduled time-based reply sync failed:', error);
        });
      }
    }, intervalMs);
  }

  /**
   * 停止定时同步 (当前实现为简单版本)
   */
  stopInterval(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    debugLogger.log('TimeBasedReply sync interval stopped');
  }

  /**
   * 检查是否正在同步
   */
  get isSyncing(): boolean {
    return this.issyncing;
  }
}

export const timeBasedReplySyncManager = new TimeBasedReplySyncManager();
export default timeBasedReplySyncManager;
