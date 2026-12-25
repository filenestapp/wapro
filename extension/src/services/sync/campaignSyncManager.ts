import { startTimer } from '../access';
import { withoutLocalFiles } from '../campaignMedia';
import type { DbCampaign } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { t } from '../../utils/translation';
import { apiClient } from '../apiClient';
import { CampaignUpdatePayload } from '../campaignService';
import { getDataProvider } from '../dataProvider';
import { localDataProvider } from '../dataProviders/localProvider';
import { settingService } from '../settingService';
import { getModuleByKey, SyncModule } from '../syncTimeManager';
import type { ModuleSyncResult } from '../appStartupManager';
import { watchDeletions, type DeletedHere } from './deletedHere';

export interface CampaignSyncOptions {
  batchSize?: number;
  onProgress?: (progress: CampaignSyncProgress) => void;
}

export interface CampaignSyncProgress {
  current: number;
  total: number;
  phase: 'loading-local' | 'loading-remote' | 'uploading' | 'downloading' | 'resolving-conflicts' | 'completed';
  message: string;
}

export interface CampaignSyncResult extends ModuleSyncResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  errors: string[];
}

export interface CampaignConflict {
  campaignId: string;
  localCampaign: DbCampaign;
  remoteCampaign: DbCampaign;
  conflictType: 'version' | 'timestamp' | 'status';
}

/** The cloud also sends the deleted campaigns. */
type RemoteCampaign = DbCampaign & { deleted?: boolean };

class CampaignSyncManager {
  private issyncing = false;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  // private readonly LAST_SYNC_KEY = 'campaign_last_sync_time';

  private get module(): SyncModule {
    return getModuleByKey('campaigns') || {
      key: 'campaigns',
      name: 'Campaigns',
      storageKey: 'campaign_last_sync_time',
      useDbUtils: true
    };
  }

  private get storageKey(): string {
    return this.module.storageKey;
  }

  /**
   * 获取上次同步时间
   */
  private async getLastSyncTime(): Promise<Date | null> {
    try {
      const value = await settingService.getSetting(this.storageKey);
      return value ? new Date(value) : null;
    } catch (error) {
      debugLogger.error('Failed to get last sync time:', error);
      return null;
    }
  }

  /**
   * 设置上次同步时间
   */
  private async setLastSyncTime(time: Date): Promise<void> {
    try {
      await settingService.setSetting(this.storageKey, time.toISOString());
    } catch (error) {
      debugLogger.error('Failed to set last sync time:', error);
    }
  }

  /**
   * 执行campaigns的双向同步
   */
  async performSync(options: CampaignSyncOptions = {}): Promise<CampaignSyncResult> {
    if (this.issyncing) {
      return {
        status: 'skipped',
        uploaded: 0,
        downloaded: 0,
        conflicts: 0,
        errors: []
      };
    }

    this.issyncing = true;
    const result: CampaignSyncResult = {
      status: 'failed',
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      errors: []
    };

    try {
      // 0. 获取上次同步时间
      const lastSyncTime = await this.getLastSyncTime();
      const syncStartTime = new Date();

      debugLogger.log('Last sync time:', lastSyncTime?.toISOString() || 'never');

      // 1. 获取本地campaigns（只获取上次同步后修改的）
      options.onProgress?.({
        current: 10,
        total: 100,
        phase: 'loading-local',
        message: t('checkingChanges')
      });

      const localCampaigns = await this.fetchLocalCampaignsSince(lastSyncTime);

      // 2. 获取远程campaigns（只获取上次同步后修改的）
      options.onProgress?.({
        current: 30,
        total: 100,
        phase: 'loading-remote',
        message: t('downloadingChanges')
      });

      const deletedHere = watchDeletions('campaign');
      const changedCampaigns = await this.fetchRemoteCampaignsSince(lastSyncTime);

      // A deleted campaign must not be sent any more, and must not go back to the cloud, whatever changed here.
      const deletedIds = new Set(changedCampaigns.filter(campaign => campaign.deleted).map(campaign => campaign.id!));
      const removed = await this.removeDeletedCampaigns(deletedIds, result.errors);
      const remoteCampaigns = changedCampaigns.filter(campaign => !campaign.deleted);

      // 3. 分析冲突和差异
      const { toUpload, toDownload, conflicts } = this.analyzeDifferences(
        localCampaigns.filter(campaign => !deletedIds.has(campaign.id!)),
        remoteCampaigns
      );
      debugLogger.log('toUpload', toUpload);
      debugLogger.log('toDownload', toDownload);
      debugLogger.log('conflicts', conflicts);
      // 4. 上传本地新增/修改的campaigns
      if (toUpload.length > 0) {
        options.onProgress?.({
          current: 50,
          total: 100,
          phase: 'uploading',
          message: t('uploadingChanges') + ' (' + toUpload.length + ' campaigns)'
        });

        result.uploaded = await this.uploadCampaigns(toUpload, options, result.errors);
      }

      // 5. 下载远程新增/修改的campaigns
      if (toDownload.length > 0) {
        options.onProgress?.({
          current: 70,
          total: 100,
          phase: 'downloading',
          message: t('downloadingChanges') + ' (' + toDownload.length + ' campaigns)'
        });

        result.downloaded = await this.downloadCampaigns(toDownload, deletedHere, options, result.errors);
      }

      result.downloaded += removed;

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

      // 更新最后同步时间
      await this.setLastSyncTime(syncStartTime);
      result.status = 'succeeded';

      return result;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown sync error';
      debugLogger.warn('Campaign sync failed:', error);
      result.errors.push(errorMessage);
      result.status = 'failed';
      return result;
    } finally {
      this.issyncing = false;
    }
  }

  /**
   * 获取本地campaigns数据（增量）
   */
  private async fetchLocalCampaignsSince(since: Date | null): Promise<DbCampaign[]> {
    try {
      const dataProvider = getDataProvider();
      const allCampaigns = await dataProvider.campaigns.list();

      if (!since) {
        return allCampaigns;
      }

      // 过滤出上次同步后修改的campaigns
      return allCampaigns.filter(campaign => {
        const updatedAt = campaign.updatedAt
          ? (campaign.updatedAt instanceof Date ? campaign.updatedAt : new Date(campaign.updatedAt))
          : null;
        return updatedAt && updatedAt > since;
      });
    } catch (error) {
      debugLogger.error('Failed to fetch local campaigns:', error);
      throw error;
    }
  }

  /**
   * 获取远程campaigns数据（增量）
   */
  private async fetchRemoteCampaignsSince(since: Date | null): Promise<RemoteCampaign[]> {
    try {
      const url = since
        ? `/user/sync/campaigns?since=${since.toISOString()}`
        : '/user/sync/campaigns';

      const response = await apiClient.request<{ campaigns: any[] }>(url, { suppressErrorToast: true });
      return response.data?.campaigns || [];
    } catch (error) {
      debugLogger.error('Failed to fetch remote campaigns:', error);
      throw error;
    }
  }

  /** Only here: the cloud has deleted them already. */
  private async removeDeletedCampaigns(ids: Set<string>, errors: string[]): Promise<number> {
    let removed = 0;
    for (const id of ids) {
      try {
        if (!(await localDataProvider.campaigns.get(id))) continue;
        await localDataProvider.campaigns.delete(id);
        removed++;
      } catch (error) {
        debugLogger.error(`Failed to remove deleted campaign ${id}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to remove deleted campaign');
      }
    }
    return removed;
  }

  /**
   * 分析本地和远程数据的差异
   */
  private analyzeDifferences(
    localCampaigns: DbCampaign[],
    remoteCampaigns: DbCampaign[]
  ): {
    toUpload: DbCampaign[];
    toDownload: DbCampaign[];
    conflicts: CampaignConflict[];
  } {
    const result = {
      toUpload: [] as DbCampaign[],
      toDownload: [] as DbCampaign[],
      conflicts: [] as CampaignConflict[]
    };

    // 创建远程数据映射
    const remoteMap = new Map<string, DbCampaign>();
    remoteCampaigns.forEach(campaign => {
      if (campaign.id) {
        remoteMap.set(campaign.id.toString(), campaign);
      }
    });

    // 分析本地数据
    localCampaigns.forEach(localCampaign => {
      if (localCampaign.id) {
        const remoteCampaign = remoteMap.get(localCampaign.id.toString());

        if (!remoteCampaign) {
          // 本地有但远程没有，需要上传
          result.toUpload.push(localCampaign);
        } else {
          // 比较version字段，决定上传还是下载
          const localVersion = localCampaign.version || 0;
          const remoteVersion = remoteCampaign.version || 0;

          if (localVersion !== remoteVersion) {
            if (localVersion > remoteVersion) {
              // 本地版本更新，需要上传
              debugLogger.log('Local version is newer, uploading campaign:', localCampaign.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
              result.toUpload.push(localCampaign);
            } else {
              // 远程版本更新，需要下载
              debugLogger.log('Remote version is newer, downloading campaign:', remoteCampaign.id, `(local: ${localVersion}, remote: ${remoteVersion})`);
              result.toDownload.push(remoteCampaign);
            }
          }
          // 如果version相同，认为数据一致，不做任何操作
        }
      }
    });

    // 分析远程数据（找出本地没有的）
    remoteCampaigns.forEach(remoteCampaign => {
      if (remoteCampaign.id) {
        const hasLocal = localDataProvider.campaigns.get(remoteCampaign.id);

        if (!hasLocal) {
          result.toDownload.push(remoteCampaign);
        }
      }
    });

    return result;
  }

  /**
   * 上传campaigns到云端
   */
  private async uploadCampaigns(campaigns: DbCampaign[], options: CampaignSyncOptions, errors: string[] = []): Promise<number> {
    const batchSize = options.batchSize || 10;
    let uploadedCount = 0;

    for (let i = 0; i < campaigns.length; i += batchSize) {
      const batch = campaigns.slice(i, i + batchSize);

      try {
        const uploadPromises = batch.map(async (campaign) => {
          const payload = this.prepareCampaignForUpload(campaign);

          if (campaign.id) {
            // 更新现有campaign
            await apiClient.request(`/user/sync/campaigns/${campaign.id}`, {
              method: 'PUT',
              body: payload,
              suppressErrorToast: true,
            });
          } else {
            // 创建新campaign
            await apiClient.request('/user/sync/campaigns', {
              method: 'POST',
              body: payload,
              suppressErrorToast: true,
            });
          }
        });

        await Promise.all(uploadPromises);
        uploadedCount += batch.length;

        // 报告进度
        if (options.onProgress) {
          const progress = Math.round(50 + (uploadedCount / campaigns.length) * 20);
          options.onProgress({
            current: progress,
            total: 100,
            phase: 'uploading',
            message: t('progressTemplate', {
              current: uploadedCount,
              total: campaigns.length,
              message: t('uploadingChanges')
            })
          });
        }

      } catch (error) {
        debugLogger.error(`Failed to upload campaign batch starting at ${i}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to upload campaign batch');
        // 继续处理其他批次
      }
    }

    return uploadedCount;
  }

  /**
   * 从云端下载campaigns - 只更新本地数据库
   */
  private async downloadCampaigns(campaigns: DbCampaign[], deletedHere: DeletedHere, options: CampaignSyncOptions, errors: string[] = []): Promise<number> {
    let downloadedCount = 0;

    for (const campaign of campaigns) {
      if (campaign.id) {
        try {
          // 获取本地数据（如果存在）
          const localCampaign = await localDataProvider.campaigns.get(campaign.id);
          if (localCampaign) {
            const localVersion = localCampaign.version || 0;
            const remoteVersion = campaign.version || 0;
            if (localVersion >= remoteVersion) {
              continue;
            }
            const payload = this.convertCampaignToPayload(campaign);
            await localDataProvider.campaigns.update(campaign.id, payload);
          } else if (!(await deletedHere(campaign.id))) {
            await localDataProvider.campaigns.create(campaign);
          }

          downloadedCount++;

          // 报告进度
          if (options.onProgress) {
            const progress = Math.round(70 + (downloadedCount / campaigns.length) * 20);
            options.onProgress({
              current: progress,
              total: 100,
              phase: 'downloading',
              message: t('progressTemplate', {
                current: downloadedCount,
                total: campaigns.length,
                message: t('downloadingChanges')
              })
            });
          }

        } catch (error) {
          debugLogger.error(`Failed to download campaign ${campaign.id}:`, error);
          errors.push(error instanceof Error ? error.message : 'Failed to download campaign');
        }
      }
    }

    return downloadedCount;
  }

  /**
   * 解决冲突
   */
  private async resolveConflicts(conflicts: CampaignConflict[], _options: CampaignSyncOptions, errors: string[] = []): Promise<number> {
    let resolvedCount = 0;

    for (const conflict of conflicts) {
      try {
        // 默认策略：version大的获胜
        const localVersion = conflict.localCampaign.version || 0;
        const remoteVersion = conflict.remoteCampaign.version || 0;

        if (localVersion >= remoteVersion) {
          // 本地版本更新，上传到云端
          const payload = this.prepareCampaignForUpload(conflict.localCampaign);
          await apiClient.request(`/user/sync/campaigns/${conflict.campaignId}`, {
            method: 'PUT',
            body: payload,
            suppressErrorToast: true,
          });
        } else {
          // 远程版本更新，下载到本地，合并数据（只更新本地数据库）
          const payload = this.convertCampaignToPayload(conflict.remoteCampaign);
          await localDataProvider.campaigns.update(conflict.campaignId, payload);
        }

        resolvedCount++;

      } catch (error) {
        debugLogger.error(`Failed to resolve conflict for campaign ${conflict.campaignId}:`, error);
        errors.push(error instanceof Error ? error.message : 'Failed to resolve campaign conflict');
      }
    }

    return resolvedCount;
  }

  /**
   * 将DbCampaign转换为API payload格式，并与本地数据合并
   * @param remote 远程数据
   * @param local 本地数据（可选）
   */
  private convertCampaignToPayload(remote: DbCampaign): CampaignUpdatePayload {
    // 如果没有本地数据，直接返回远程数据
    return {
      id: remote.id,
      name: remote.name,
      messageId: remote.messageId || undefined,
      contactIds: remote.contactIds,
      status: remote.status,
      scheduledAt: remote.scheduledAt,
      messageContent: remote.messageContent,
      messageMedia: remote.messageMedia,
      messageDelay: remote.messageDelay,
      failureReason: remote.failureReason,
      completedAt: remote.completedAt,
      failedAt: remote.failedAt,
      pausedAt: remote.pausedAt,
      resumedAt: remote.resumedAt,
      successCount: remote.successCount,
      failedCount: remote.failedCount,
      contactResults: remote.contactResults,
      version: remote.version,
    };
  }

  /**
   * 准备上传的campaign数据
   */
  private prepareCampaignForUpload(campaign: DbCampaign): any {
    return withoutLocalFiles({
      id: campaign.id?.toString(),
      name: campaign.name,
      messageId: campaign.messageId?.toString(),
      contactIds: campaign.contactIds,
      status: campaign.status,
      scheduledAt: campaign.scheduledAt?.toISOString(),
      completedAt: campaign.completedAt?.toISOString(),
      successCount: campaign.successCount || 0,
      failedCount: campaign.failedCount || 0,
      messageContent: campaign.messageContent,
      messageMedia: campaign.messageMedia,
      messageDelay: campaign.messageDelay || 2000,
      failureReason: campaign.failureReason,
      failedAt: campaign.failedAt?.toISOString(),
      pausedAt: campaign.pausedAt?.toISOString(),
      resumedAt: campaign.resumedAt?.toISOString(),
      contactResults: campaign.contactResults,
      updatedAt: new Date().toISOString(),
      version: (campaign.version || 1),
      createdAt: campaign.createdAt?.toISOString(),
    });
  }

  /**
   * 执行完整的双向同步 - 与其他同步管理器保持一致的接口
   */
  async syncAll(options: CampaignSyncOptions = {}): Promise<CampaignSyncResult> {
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
          debugLogger.error('Scheduled campaign sync failed:', error);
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
    debugLogger.log('Campaign sync interval stopped');
  }

  /**
   * 检查是否正在同步
   */
  get isSyncing(): boolean {
    return this.issyncing;
  }
}

export const campaignSyncManager = new CampaignSyncManager();
export default campaignSyncManager;
