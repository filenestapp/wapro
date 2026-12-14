import type { DbContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { t } from '../../utils/translation';
import { apiClient } from '../apiClient';
import { getDataProvider } from '../dataProvider';

export interface IncrementalSyncOptions {
  batchSize?: number;
  onProgress?: (progress: IncrementalSyncProgress) => void;
  dataTypes?: SyncDataType[];
}

export interface IncrementalSyncProgress {
  current: number;
  total: number;
  phase: 'checking' | 'uploading' | 'downloading' | 'resolving' | 'completed';
  dataType: SyncDataType;
  message: string;
}

export interface IncrementalSyncResult {
  uploaded: Record<SyncDataType, number>;
  downloaded: Record<SyncDataType, number>;
  conflicts: Record<SyncDataType, number>;
  errors: string[];
  lastSyncTimestamp: Date;
}

export type SyncDataType = 'contacts' | 'messages' | 'todos' | 'knowledge' | 'campaigns' | 'settings' | 'timeBasedReplies';

interface ChangeSet<T> {
  toUpload: T[];
  toDownload: T[];
  conflicts: DataConflict<T>[];
}

interface DataConflict<T> {
  id: string;
  local: T;
  remote: T;
  conflictType: 'version' | 'timestamp' | 'content';
  resolveStrategy?: 'local' | 'remote' | 'merge';
}

interface SyncMetadata {
  id: string;
  updatedAt: string;
  version?: number;
  checksum?: string;
}

class IncrementalSyncManager {
  private isLoading = false;
  private lastSyncTimestamps: Record<SyncDataType, Date> = {
    contacts: new Date(0),
    messages: new Date(0),
    todos: new Date(0),
    knowledge: new Date(0),
    campaigns: new Date(0),
    settings: new Date(0),
    timeBasedReplies: new Date(0),
  };

  constructor() {
    this.loadSyncTimestamps();
  }

  /**
   * 执行增量同步
   */
  async performIncrementalSync(options: IncrementalSyncOptions = {}): Promise<IncrementalSyncResult> {
    if (this.isLoading) {
      throw new Error('Incremental sync already in progress');
    }

    this.isLoading = true;
    const result: IncrementalSyncResult = {
      uploaded: { contacts: 0, messages: 0, todos: 0, knowledge: 0, campaigns: 0, settings: 0, timeBasedReplies: 0 },
      downloaded: { contacts: 0, messages: 0, todos: 0, knowledge: 0, campaigns: 0, settings: 0, timeBasedReplies: 0 },
      conflicts: { contacts: 0, messages: 0, todos: 0, knowledge: 0, campaigns: 0, settings: 0, timeBasedReplies: 0 },
      errors: [],
      lastSyncTimestamp: new Date(),
    };

    try {
      const dataTypes = options.dataTypes || ['contacts', 'messages', 'todos', 'knowledge', 'campaigns'];
      const totalSteps = dataTypes.length;

      for (let i = 0; i < dataTypes.length; i++) {
        const dataType = dataTypes[i];
        const baseProgress = (i / totalSteps) * 100;

        try {
          options.onProgress?.({
            current: Math.round(baseProgress),
            total: 100,
            phase: 'checking',
            dataType,
            message: t('checkingChanges'),
          });

          const syncResult = await this.syncDataType(dataType, {
            ...options,
            onProgress: (progress) => {
              options.onProgress?.({
                current: Math.round(baseProgress + (progress.current / progress.total) * (100 / totalSteps)),
                total: 100,
                phase: progress.phase,
                dataType: progress.dataType,
                message: progress.message,
              });
            }
          });

          result.uploaded[dataType] = syncResult.uploaded;
          result.downloaded[dataType] = syncResult.downloaded;
          result.conflicts[dataType] = syncResult.conflicts;

          // 更新同步时间戳
          this.lastSyncTimestamps[dataType] = new Date();

        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : `Unknown error syncing ${dataType}`;
          result.errors.push(errorMessage);
          debugLogger.error(`Failed to sync ${dataType}:`, error);
        }
      }

      this.saveSyncTimestamps();

      options.onProgress?.({
        current: 100,
        total: 100,
        phase: 'completed',
        dataType: 'contacts', // placeholder
        message: t('completed'),
      });

      return result;

    } finally {
      this.isLoading = false;
    }
  }

  /**
   * 同步特定数据类型
   */
  private async syncDataType(
    dataType: SyncDataType,
    options: IncrementalSyncOptions
  ): Promise<{ uploaded: number; downloaded: number; conflicts: number }> {
    const lastSync = this.lastSyncTimestamps[dataType];

    // 1. 获取本地变更
    const localChanges = await this.getLocalChanges(dataType, lastSync);

    // 2. 获取远程变更
    const remoteChanges = await this.getRemoteChanges(dataType, lastSync);

    // 3. 分析变更冲突
    const changeSet = this.analyzeChanges(localChanges, remoteChanges);

    let uploaded = 0;
    let downloaded = 0;
    let conflicts = 0;

    // 4. 上传本地变更
    if (changeSet.toUpload.length > 0) {
      options.onProgress?.({
        current: 25,
        total: 100,
        phase: 'uploading',
        dataType,
        message: t('foundChanges', { count: changeSet.toUpload.length }),
      });

      uploaded = await this.uploadChanges(dataType, changeSet.toUpload, options);
    }

    // 5. 下载远程变更
    if (changeSet.toDownload.length > 0) {
      options.onProgress?.({
        current: 60,
        total: 100,
        phase: 'downloading',
        dataType,
        message: t('downloadingChanges'),
      });

      downloaded = await this.downloadChanges(dataType, changeSet.toDownload, options);
    }

    // 6. 解决冲突
    if (changeSet.conflicts.length > 0) {
      options.onProgress?.({
        current: 85,
        total: 100,
        phase: 'resolving',
        dataType,
        message: t('resolvingConflicts'),
      });

      conflicts = await this.resolveConflicts(dataType, changeSet.conflicts, options);
    }

    return { uploaded, downloaded, conflicts };
  }

  /**
   * 获取本地变更
   */
  private async getLocalChanges(dataType: SyncDataType, since: Date): Promise<SyncMetadata[]> {
    const dataProvider = getDataProvider();
    let data: any[] = [];

    try {
      switch (dataType) {
        case 'contacts':
          data = await dataProvider.contacts.list();
          break;
        case 'messages':
          data = await dataProvider.messages.list();
          break;
        case 'todos':
          data = await dataProvider.todos.list();
          break;
        case 'knowledge':
          data = await dataProvider.knowledge.list();
          break;
        case 'campaigns':
          data = await dataProvider.campaigns.list();
          break;
      }

      // 筛选出自上次同步以来的变更
      return data
        .filter(item => {
          const updatedAt = item.updatedAt ? new Date(item.updatedAt) : new Date(0);
          return updatedAt > since;
        })
        .map(item => ({
          id: item.id?.toString() || '',
          updatedAt: item.updatedAt?.toISOString() || new Date().toISOString(),
          version: item.cloudVersion || 1,
          checksum: this.generateChecksum(item),
        }));

    } catch (error) {
      debugLogger.error(`Failed to get local ${dataType} changes:`, error);
      return [];
    }
  }

  /**
   * 获取远程变更
   */
  private async getRemoteChanges(dataType: SyncDataType, since: Date): Promise<SyncMetadata[]> {
    try {
      const response = await apiClient.request<{ changes: SyncMetadata[] }>(
        `/sync/${dataType}/changes?since=${since.toISOString()}`
      );

      return response.data?.changes || [];

    } catch (error) {
      debugLogger.error(`Failed to get remote ${dataType} changes:`, error);
      return [];
    }
  }

  /**
   * 分析变更和冲突
   */
  private analyzeChanges<T extends SyncMetadata>(
    localChanges: T[],
    remoteChanges: T[]
  ): ChangeSet<T> {
    const result: ChangeSet<T> = {
      toUpload: [],
      toDownload: [],
      conflicts: []
    };

    const remoteMap = new Map<string, T>();
    remoteChanges.forEach(item => remoteMap.set(item.id, item));

    const localMap = new Map<string, T>();
    localChanges.forEach(item => localMap.set(item.id, item));

    // 分析本地变更
    localChanges.forEach(localItem => {
      const remoteItem = remoteMap.get(localItem.id);

      if (!remoteItem) {
        // 仅本地有，需要上传
        result.toUpload.push(localItem);
      } else {
        // 检查冲突
        const conflict = this.detectConflict(localItem, remoteItem);
        if (conflict) {
          result.conflicts.push(conflict as DataConflict<T>);
        }
      }
    });

    // 分析远程变更（本地没有的）
    remoteChanges.forEach(remoteItem => {
      if (!localMap.has(remoteItem.id)) {
        result.toDownload.push(remoteItem);
      }
    });

    return result;
  }

  /**
   * 检测冲突
   */
  private detectConflict(local: SyncMetadata, remote: SyncMetadata): DataConflict<SyncMetadata> | null {
    // 版本冲突
    if (local.version && remote.version && local.version !== remote.version) {
      return {
        id: local.id,
        local,
        remote,
        conflictType: 'version',
        resolveStrategy: this.getConflictStrategy(local, remote)
      };
    }

    // 时间戳冲突
    const localTime = new Date(local.updatedAt).getTime();
    const remoteTime = new Date(remote.updatedAt).getTime();

    if (Math.abs(localTime - remoteTime) > 1000) { // 1秒容错
      return {
        id: local.id,
        local,
        remote,
        conflictType: 'timestamp',
        resolveStrategy: localTime >= remoteTime ? 'local' : 'remote'
      };
    }

    // 内容校验和冲突
    if (local.checksum && remote.checksum && local.checksum !== remote.checksum) {
      return {
        id: local.id,
        local,
        remote,
        conflictType: 'content',
        resolveStrategy: 'remote' // 默认远程优先
      };
    }

    return null;
  }

  /**
   * 获取冲突解决策略
   */
  private getConflictStrategy(local: SyncMetadata, remote: SyncMetadata): 'local' | 'remote' | 'merge' {
    const localTime = new Date(local.updatedAt).getTime();
    const remoteTime = new Date(remote.updatedAt).getTime();

    // 时间新的优先
    return localTime >= remoteTime ? 'local' : 'remote';
  }

  /**
   * 上传变更
   */
  private async uploadChanges(
    dataType: SyncDataType,
    changes: SyncMetadata[],
    options: IncrementalSyncOptions
  ): Promise<number> {
    const batchSize = options.batchSize || 20;
    let uploadedCount = 0;

    for (let i = 0; i < changes.length; i += batchSize) {
      const batch = changes.slice(i, i + batchSize);

      try {
        await apiClient.request(`/sync/${dataType}/upload`, {
          method: 'POST',
          body: { changes: batch }
        });

        uploadedCount += batch.length;

        // 报告进度
        const progress = (uploadedCount / changes.length) * 100;
        options.onProgress?.({
          current: Math.round(25 + progress * 0.35), // 25-60% 区间
          total: 100,
          phase: 'uploading',
          dataType,
          message: t('progressTemplate', {
            current: uploadedCount,
            total: changes.length,
            message: t('uploadingChanges')
          }),
        });

      } catch (error) {
        debugLogger.error(`Failed to upload ${dataType} batch:`, error);
      }
    }

    return uploadedCount;
  }

  /**
   * 下载变更
   */
  private async downloadChanges(
    dataType: SyncDataType,
    changes: SyncMetadata[],
    options: IncrementalSyncOptions
  ): Promise<number> {
    let downloadedCount = 0;
    const dataProvider = getDataProvider();

    for (const change of changes) {
      try {
        // 获取完整数据
        const response = await apiClient.request(`/sync/${dataType}/${change.id}`);
        const data = response.data;

        // 保存到本地
        switch (dataType) {
          case 'contacts': {
            const contactData = data as Partial<DbContact>;
            if (contactData.id) {
              await dataProvider.contacts.update(contactData.id, contactData.customData || {});
            } else {
              await dataProvider.contacts.create(contactData);
            }
            break;
          }
          case 'messages': {
            const messageData = data as any;
            if (messageData.id) {
              await dataProvider.messages.update(messageData.id, messageData);
            } else {
              await dataProvider.messages.create(messageData);
            }
            break;
          }
          case 'todos': {
            const todoData = data as any;
            if (todoData.id) {
              await dataProvider.todos.update(todoData.id, todoData);
            } else {
              await dataProvider.todos.create(todoData);
            }
            break;
          }
          case 'knowledge': {
            const knowledgeData = data as any;
            if (knowledgeData.id) {
              await dataProvider.knowledge.update(knowledgeData.id, knowledgeData);
            } else {
              await dataProvider.knowledge.create(knowledgeData);
            }
            break;
          }
          case 'campaigns': {
            const campaignData = data as any;
            if (campaignData.id) {
              await dataProvider.campaigns.update(campaignData.id, campaignData);
            } else {
              await dataProvider.campaigns.create(campaignData);
            }
            break;
          }
          case 'settings': {
            const settingData = data as any;
            await dataProvider.settings.set(settingData.key, settingData.value);
            break;
          }
        }

        downloadedCount++;

        // 报告进度
        const progress = (downloadedCount / changes.length) * 100;
        options.onProgress?.({
          current: Math.round(60 + progress * 0.25), // 60-85% 区间
          total: 100,
          phase: 'downloading',
          dataType,
          message: t('progressTemplate', {
            current: downloadedCount,
            total: changes.length,
            message: t('downloadingChanges')
          }),
        });

      } catch (error) {
        debugLogger.error(`Failed to download ${dataType} item ${change.id}:`, error);
      }
    }

    return downloadedCount;
  }

  /**
   * 解决冲突
   */
  private async resolveConflicts<T extends SyncMetadata>(
    dataType: SyncDataType,
    conflicts: DataConflict<T>[],
    options: IncrementalSyncOptions
  ): Promise<number> {
    let resolvedCount = 0;

    for (const conflict of conflicts) {
      try {
        switch (conflict.resolveStrategy) {
          case 'local':
            // 上传本地版本
            await this.uploadChanges(dataType, [conflict.local], options);
            break;
          case 'remote':
            // 下载远程版本
            await this.downloadChanges(dataType, [conflict.remote], options);
            break;
          case 'merge':
            // TODO: 实现合并逻辑
            debugLogger.warn(`Merge strategy not implemented for ${dataType}`);
            // 暂时使用远程版本
            await this.downloadChanges(dataType, [conflict.remote], options);
            break;
        }

        resolvedCount++;

      } catch (error) {
        debugLogger.error(`Failed to resolve ${dataType} conflict for ${conflict.id}:`, error);
      }
    }

    return resolvedCount;
  }

  /**
   * 生成数据校验和
   */
  private generateChecksum(data: any): string {
    // 简单的哈希函数，用于检测内容变更
    const str = JSON.stringify(data);
    let hash = 0;

    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }

    return hash.toString(16);
  }

  /**
   * 加载同步时间戳
   */
  private loadSyncTimestamps() {
    try {
      const stored = localStorage.getItem('wa_plus_incremental_sync_timestamps');
      if (stored) {
        const parsed = JSON.parse(stored);
        Object.keys(this.lastSyncTimestamps).forEach(key => {
          if (parsed[key]) {
            this.lastSyncTimestamps[key as SyncDataType] = new Date(parsed[key]);
          }
        });
      }
    } catch (error) {
      debugLogger.error('Failed to load sync timestamps:', error);
    }
  }

  /**
   * 保存同步时间戳
   */
  private saveSyncTimestamps() {
    try {
      const toSave: Record<string, string> = {};
      Object.entries(this.lastSyncTimestamps).forEach(([key, value]) => {
        toSave[key] = value.toISOString();
      });
      localStorage.setItem('wa_plus_incremental_sync_timestamps', JSON.stringify(toSave));
    } catch (error) {
      debugLogger.error('Failed to save sync timestamps:', error);
    }
  }

  /**
   * 获取最后同步时间
   */
  getLastSyncTime(dataType: SyncDataType): Date {
    return this.lastSyncTimestamps[dataType];
  }

  /**
   * 重置同步时间戳
   */
  resetSyncTimestamps(dataTypes?: SyncDataType[]) {
    const types = dataTypes || Object.keys(this.lastSyncTimestamps) as SyncDataType[];
    types.forEach(type => {
      this.lastSyncTimestamps[type] = new Date(0);
    });
    this.saveSyncTimestamps();
  }

  /**
   * 检查是否正在同步
   */
  get isSyncing(): boolean {
    return this.isLoading;
  }
}

export const incrementalSyncManager = new IncrementalSyncManager();
export default incrementalSyncManager;