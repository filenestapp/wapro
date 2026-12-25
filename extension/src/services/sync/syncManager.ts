import { startTimer } from '../access';
import type { WAContact } from '../../types/whatsapp';
import { debugLogger } from '../../utils/debug';
import { authService, type IdentifyUserResponse } from '../authService';
import { getDataProvider, useRemoteDataProvider, useLocalDataProvider } from '../dataProvider';
import { localDataProvider } from '../dataProviders/localProvider';
import { dbUtils } from '../../utils/database';
import campaignSyncManager from './campaignSyncManager';
import incrementalSyncManager from './incrementalSyncManager';
import { t, translationUtil } from '../../utils/translation';
import { isCloudSyncEnabled } from '../syncTimeManager';
import { apiClient } from '../apiClient';
import { mergeKnowledgeConfigByTitle } from './knowledgeConfigMerge';
import { syncUserSettings as synchronizeUserSettings } from './settingsSyncManager';

const PUBLIC_CONFIG_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const PUBLIC_CONFIG_LAST_UPDATED_KEY = 'wa_plus_public_config_last_updated_at';

export interface SyncSettings {
  enabled: boolean;
  autoSync: boolean;
  syncInterval: number; // 分钟
  conflictResolution: 'server' | 'client' | 'manual';
  lastSyncTimestamp: Date | null;
  incrementalSync: boolean; // 是否启用增量同步
  language: string; // 界面语言
  batchSize: number; // 批量同步大小
}

export interface SyncStatus {
  isActive: boolean;
  isOnline: boolean;
  lastSync: Date | null;
  nextSync: Date | null;
  hasPermissions: boolean;
  syncEnabled: boolean;
}

export interface SyncProgress {
  phase: 'initializing' | 'syncing_contacts' | 'syncing_messages' | 'syncing_todos' | 'syncing_knowledge' | 'syncing_campaigns' | 'syncing_settings' | 'syncing_timebased_replies' | 'syncing_public_config' | 'completed' | 'error';
  current: number;
  total: number;
  message: string;
}

interface PublicConfigSyncPayload {
  enabled: boolean;
  messageTemplates?: any[];
  knowledgeBase?: any[];
  tasks?: any[];
  flows?: any[];
  plugins?: any[];
  updatedAt?: string;
}

class SyncManager {
  private userAuth: IdentifyUserResponse | null = null;
  private syncSettings: SyncSettings;
  private syncInterval: NodeJS.Timeout | null = null;
  private publicConfigSyncInterval: NodeJS.Timeout | null = null;
  private permissionRefreshInterval: NodeJS.Timeout | null = null;
  private isOnline: boolean = navigator.onLine;
  private syncInProgress: boolean = false;
  private publicConfigSyncInProgress: boolean = false;
  private progressCallback: ((progress: SyncProgress) => void) | null = null;

  constructor() {
    this.syncSettings = this.loadSyncSettings();
    this.initializeEventListeners();
  }

  private loadSyncSettings(): SyncSettings {
    const stored = localStorage.getItem('wa_plus_sync_settings');
    if (stored) {
      const parsed = JSON.parse(stored);
      const settings = {
        ...parsed,
        lastSyncTimestamp: parsed.lastSyncTimestamp ? new Date(parsed.lastSyncTimestamp) : null,
        // 默认值填充
        incrementalSync: parsed.incrementalSync !== undefined ? parsed.incrementalSync : true,
        language: parsed.language || 'zh-CN',
        batchSize: parsed.batchSize || 50,
      };

      // 设置同步界面语言将通过主系统管理
      return settings;
    }

    const defaultSettings = {
      enabled: true,
      autoSync: true,
      syncInterval: 5, // 5分钟
      conflictResolution: 'server' as const,
      lastSyncTimestamp: null,
      incrementalSync: true,
      language: 'zh-CN',
      batchSize: 50,
    };

    // 语言设置将通过主系统管理
    return defaultSettings;
  }

  private saveSyncSettings() {
    localStorage.setItem('wa_plus_sync_settings', JSON.stringify(this.syncSettings));
  }

  private initializeEventListeners() {
    // 网络状态变化监听
    window.addEventListener('online', () => {
      this.isOnline = true;
      this.onNetworkStatusChange();
    });

    window.addEventListener('offline', () => {
      this.isOnline = false;
      this.onNetworkStatusChange();
    });

    // 页面可见性变化监听（用于暂停/恢复同步）
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.syncSettings.enabled) {
        this.startAutoSync();
      } else {
        this.stopAutoSync();
      }
    });
  }

  private onNetworkStatusChange() {
    if (this.isOnline && this.syncSettings.enabled && this.userAuth) {
      // 网络恢复，尝试同步
      this.performFullSync();
    } else if (!this.isOnline) {
      // 网络断开，切换到本地模式
      useLocalDataProvider();
    }
  }

  // Initialize sync for the active user.
  async initializeUser(_currentUser: WAContact, _locale?: string): Promise<boolean> {
    try {

      // Check if cloud sync is enabled
      const cloudSyncEnabled = await isCloudSyncEnabled();
      if (!cloudSyncEnabled) {
        debugLogger.log('Cloud sync is disabled, using local mode');
        useLocalDataProvider();
        return false;
      }

      if (!this.isOnline) {
        // 离线模式，使用本地数据
        useLocalDataProvider();
        return false;
      }

      // 用户身份识别 - Always allow this API call regardless of cloud sync status
      this.userAuth = authService.getState().userAuth;

      if(!this.userAuth){
        return false;
      }

      // 检查权限 - Always allow this API call regardless of cloud sync status
      if (!this.hasCloudSyncPermission()) {
        debugLogger.log('用户无云端同步权限，使用本地模式');
        useLocalDataProvider();
        return false;
      }

      // 启用远程数据提供者
      useRemoteDataProvider();

      // 开始权限刷新定时器（每分钟检查一次）
      this.startPermissionRefresh();

      // 执行首次同步
      if (this.syncSettings.enabled) {
        if (this.syncSettings.autoSync) {
          await this.performFullSync();
          this.startAutoSync();
        } else {
          await this.performPublicConfigSync();
        }
        this.startPublicConfigSync();
      }

      return true;
    } catch (error) {
      debugLogger.error('用户初始化失败:', error);
      // 降级到本地模式
      useLocalDataProvider();
      return false;
    }
  }

  private hasCloudSyncPermission(): boolean {
    return this.userAuth?.permissions?.pages?.contacts === true ||
           this.userAuth?.permissions?.pages?.messages === true ||
           this.userAuth?.permissions?.pages?.knowledge === true ||
           this.userAuth?.permissions?.pages?.todos === true ||
           this.userAuth?.permissions?.pages?.campaigns === true;
  }

  private startPermissionRefresh() {
    if (this.permissionRefreshInterval) {
      clearInterval(this.permissionRefreshInterval);
    }

    this.permissionRefreshInterval = startTimer('cloud', async () => {
      try {
        if (this.isOnline && this.userAuth) {
          const newPermissions = await authService.getPermissions();
          this.userAuth.permissions = newPermissions;

          // 如果权限被撤销，切换到本地模式
          if (!this.hasCloudSyncPermission()) {
            debugLogger.log('云端同步权限被撤销，切换到本地模式');
            this.stopSync();
            useLocalDataProvider();
          }
        }
      } catch (error) {
        debugLogger.error('权限刷新失败:', error);
      }
    }, 60000); // 每分钟检查一次
  }

  // 开始自动同步
  private startAutoSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
    }

    if (!this.syncSettings.autoSync || !this.syncSettings.enabled || !this.userAuth) {
      return;
    }

    this.syncInterval = startTimer('cloud', () => {
      if (!this.syncInProgress && this.isOnline && this.hasCloudSyncPermission()) {
        this.performIncrementalSync();
      }
    }, this.syncSettings.syncInterval * 60 * 1000);
  }

  private stopAutoSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
  }

  private startPublicConfigSync() {
    if (this.publicConfigSyncInterval) {
      clearInterval(this.publicConfigSyncInterval);
    }

    if (!this.syncSettings.enabled || !this.userAuth) {
      return;
    }

    this.publicConfigSyncInterval = startTimer('cloud', () => {
      if (!this.publicConfigSyncInProgress && this.isOnline) {
        this.performPublicConfigSync();
      }
    }, PUBLIC_CONFIG_SYNC_INTERVAL_MS);
  }

  private stopPublicConfigSync() {
    if (this.publicConfigSyncInterval) {
      clearInterval(this.publicConfigSyncInterval);
      this.publicConfigSyncInterval = null;
    }
  }

  // 执行完整同步
  async performFullSync(): Promise<boolean> {
    if (this.syncInProgress || !this.isOnline || !this.userAuth) {
      return false;
    }

    // Check if cloud sync is enabled
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping sync');
      return false;
    }

    this.syncInProgress = true;

    try {
      this.reportProgress({
        phase: 'initializing',
        current: 0,
        total: 100,
        message: t('syncInitializing'),
      });

      // 同步联系人
      if (this.userAuth.permissions?.pages?.contacts) {
        this.reportProgress({
          phase: 'syncing_contacts',
          current: 20,
          total: 100,
          message: t('syncingContacts'),
        });
        await this.syncContacts();
      }

      // 同步消息模板
      if (this.userAuth.permissions?.pages?.messages) {
        this.reportProgress({
          phase: 'syncing_messages',
          current: 40,
          total: 100,
          message: t('syncingMessages'),
        });
        await this.syncMessages();
      }

      // 同步待办事项
      if (this.userAuth.permissions?.pages?.todos) {
        this.reportProgress({
          phase: 'syncing_todos',
          current: 60,
          total: 100,
          message: t('syncingTodos'),
        });
        await this.syncTodos();
      }

      // 同步知识库
      if (this.userAuth.permissions?.pages?.knowledge) {
        this.reportProgress({
          phase: 'syncing_knowledge',
          current: 70,
          total: 100,
          message: t('syncingKnowledge'),
        });
        await this.syncKnowledge();
      }

      // 同步campaigns
      if (this.userAuth.permissions?.pages?.campaigns) {
        this.reportProgress({
          phase: 'syncing_campaigns',
          current: 80,
          total: 100,
          message: t('syncingCampaigns'),
        });
        await this.syncCampaigns();
      }

      // 同步settings
      this.reportProgress({
        phase: 'syncing_settings',
        current: 85,
        total: 100,
        message: t('syncingSettings'),
      });
      await this.syncUserSettings();

      // 同步timeBasedReplies
      this.reportProgress({
        phase: 'syncing_timebased_replies',
        current: 95,
        total: 100,
        message: t('syncingTimeBasedReplies'),
      });
      await this.syncTimeBasedReplies();

      this.reportProgress({
        phase: 'syncing_public_config',
        current: 98,
        total: 100,
        message: 'Syncing public config',
      });
      await this.performPublicConfigSync(true);

      this.syncSettings.lastSyncTimestamp = new Date();
      this.saveSyncSettings();

      this.reportProgress({
        phase: 'completed',
        current: 100,
        total: 100,
        message: t('syncCompleted'),
      });

      return true;
    } catch (error) {
      debugLogger.error('同步失败:', error);
      this.reportProgress({
        phase: 'error',
        current: 0,
        total: 100,
        message: t('syncError') + ': ' + (error instanceof Error ? error.message : t('serverError')),
      });
      return false;
    } finally {
      this.syncInProgress = false;
    }
  }

  // 执行增量同步
  private async performIncrementalSync(): Promise<boolean> {
    if (!this.syncSettings.incrementalSync || !this.syncSettings.lastSyncTimestamp) {
      return this.performFullSync();
    }

    // Check if cloud sync is enabled
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping incremental sync');
      return false;
    }

    try {
      debugLogger.log('执行增量同步...');

      const result = await incrementalSyncManager.performIncrementalSync({
        batchSize: this.syncSettings.batchSize,
        onProgress: (progress) => {
          this.reportProgress({
            phase: progress.phase === 'checking' ? 'initializing' :
                   progress.phase === 'uploading' ? 'syncing_contacts' :
                   progress.phase === 'downloading' ? 'syncing_contacts' :
                   progress.phase === 'resolving' ? 'syncing_contacts' : 'completed',
            current: progress.current,
            total: progress.total,
            message: progress.message,
          });
        }
      });

      debugLogger.log('增量同步结果:', result);

      this.syncSettings.lastSyncTimestamp = result.lastSyncTimestamp;
      this.saveSyncSettings();

      return true;
    } catch (error) {
      debugLogger.error('增量同步失败:', error);
      return false;
    }
  }

  private async syncContacts() {
    // 获取WhatsApp联系人并同步
    try {
      // 这里应该调用WhatsApp API获取联系人
      // 为了演示，我们直接从本地获取
      const localContacts = await dbUtils.getContacts();
      const waContacts = localContacts.map(contact => contact.contactInfo).filter(Boolean) as WAContact[];

      // 使用远程数据提供者的同步功能
      const provider = getDataProvider();
      await provider.contacts.syncWhatsAppContacts(waContacts, {
        onProgress: (progress) => {
          this.reportProgress({
            phase: 'syncing_contacts',
            current: Math.round(20 + (progress.current / progress.total) * 20),
            total: 100,
            message: t('progressTemplate', {
              current: progress.current,
              total: progress.total,
              message: t('syncingContactsBatch')
            }),
          });
        }
      });
    } catch (error) {
      debugLogger.error('联系人同步失败:', error);
      throw error;
    }
  }

  private async syncMessages() {
    try {
      const provider = getDataProvider();
      await provider.messages.list(); // 触发远程数据加载和本地同步
    } catch (error) {
      debugLogger.error('消息模板同步失败:', error);
      throw error;
    }
  }

  private async syncTodos() {
    try {
      const provider = getDataProvider();
      await provider.todos.list(); // 触发远程数据加载和本地同步
    } catch (error) {
      debugLogger.error('待办事项同步失败:', error);
      throw error;
    }
  }

  private async syncKnowledge() {
    try {
      const provider = getDataProvider();
      await provider.knowledge.list(); // 触发远程数据加载和本地同步
    } catch (error) {
      debugLogger.error('知识库同步失败:', error);
      throw error;
    }
  }

  private async syncCampaigns() {
    try {
      const result = await campaignSyncManager.performSync({
        onProgress: (progress) => {
          this.reportProgress({
            phase: 'syncing_campaigns',
            current: Math.round(80 + (progress.current / progress.total) * 10),
            total: 100,
            message: t('syncingCampaigns') + ': ' + progress.message,
          });
        }
      });
      if (result?.status !== 'succeeded') {
        throw new Error(
          result?.status === 'skipped'
            ? 'Campaign sync is already in progress'
            : 'Campaign sync failed'
        );
      }
    } catch (error) {
      debugLogger.error('营销活动同步失败:', error);
      throw error;
    }
  }

  private async syncUserSettings() {
    try {
      await synchronizeUserSettings();
    } catch (error) {
      debugLogger.error('Settings synchronization failed:', error);
      throw error;
    }
  }

  private async syncTimeBasedReplies() {
    try {
      const provider = getDataProvider();
      await provider.timeBasedReplies.list(); // 触发远程数据加载和本地同步
    } catch (error) {
      debugLogger.error('定时回复同步失败:', error);
      throw error;
    }
  }

  private async performPublicConfigSync(force: boolean = false): Promise<boolean> {
    if (this.publicConfigSyncInProgress || !this.isOnline || !this.userAuth) {
      return false;
    }

    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.log('Cloud sync is disabled, skipping public config sync');
      return false;
    }

    this.publicConfigSyncInProgress = true;

    try {
      const response = await apiClient.request<PublicConfigSyncPayload>(
        '/user/sync/public-config',
        { skipWebSocket: true }
      );
      const config = response.data;
      if (!config?.enabled) {
        debugLogger.log('[SyncManager] Public config is disabled or not applicable');
        return false;
      }

      const updatedAt = config.updatedAt || '';
      const lastUpdatedAt = localStorage.getItem(PUBLIC_CONFIG_LAST_UPDATED_KEY) || '';
      if (!force && updatedAt && lastUpdatedAt === updatedAt) {
        debugLogger.log('[SyncManager] Public config already up to date');
        return true;
      }

      const result = await this.applyPublicConfig(config);
      if (updatedAt) {
        localStorage.setItem(PUBLIC_CONFIG_LAST_UPDATED_KEY, updatedAt);
      }

      debugLogger.log('[SyncManager] Public config synced', result);
      return true;
    } catch (error) {
      debugLogger.error('[SyncManager] Public config sync failed:', error);
      return false;
    } finally {
      this.publicConfigSyncInProgress = false;
    }
  }

  private async applyPublicConfig(config: PublicConfigSyncPayload): Promise<Record<string, number>> {
    const result: Record<string, number> = {
      messageTemplates: 0,
      knowledgeBase: 0,
      tasks: 0,
      flows: 0,
      plugins: 0,
    };

    const messageTemplates = this.normalizeMessageTemplates(config.messageTemplates || []);
    if (messageTemplates.length > 0) {
      await localDataProvider.messages.bulkUpsert(messageTemplates);
      result.messageTemplates = messageTemplates.length;
    }

    const knowledgeBase = this.normalizeKnowledgeBase(config.knowledgeBase || []);
    if (knowledgeBase.length > 0) {
      const localKnowledge = await localDataProvider.knowledge.list();
      const mergedKnowledge = mergeKnowledgeConfigByTitle(knowledgeBase, localKnowledge);
      await localDataProvider.knowledge.bulkUpsert(mergedKnowledge.entries);

      for (const duplicateId of mergedKnowledge.duplicateLocalIds) {
        await localDataProvider.knowledge.delete(duplicateId);
      }

      result.knowledgeBase = mergedKnowledge.entries.length;
      debugLogger.log('[SyncManager] Public knowledge configuration applied by title', {
        updatedOrAdded: mergedKnowledge.entries.length,
        removedDuplicateLocalEntries: mergedKnowledge.duplicateLocalIds.length,
        skippedDuplicatePublicEntries: mergedKnowledge.skippedDuplicateTitles,
      });
    }

    const tasks = this.normalizeTasks(config.tasks || []);
    if (tasks.length > 0) {
      await localDataProvider.todos.bulkUpsert(tasks);
      result.tasks = tasks.length;
    }

    const flows = this.normalizeFlows(config.flows || []);
    if (flows.length > 0) {
      await localDataProvider.actions.bulkUpsert(flows);
      result.flows = flows.length;
    }

    const plugins = this.normalizePlugins(config.plugins || []);
    if (plugins.length > 0) {
      await localDataProvider.plugins.bulkUpsert(plugins);
      result.plugins = plugins.length;
    }

    return result;
  }

  private normalizeMessageTemplates(items: any[]): any[] {
    return items
      .filter(item => item && (item.template || item.content))
      .map(item => ({
        id: item.id || item.messageId,
        template: item.template || item.subject || 'Untitled template',
        subject: item.subject || item.template,
        content: item.content || '',
        isActive: item.isActive !== false,
        workflowId: item.workflowId,
        version: item.version,
      }));
  }

  private normalizeKnowledgeBase(items: any[]): any[] {
    return items
      .filter(item => item && (item.title || item.answer))
      .map(item => ({
        id: item.id || item.entryId,
        title: item.title || 'Untitled knowledge',
        answer: item.answer || item.content || '',
        answerType: item.answerType || 'text',
        workflowId: item.workflowId,
        tags: Array.isArray(item.tags) ? item.tags : [],
        version: item.version,
      }));
  }

  private normalizeTasks(items: any[]): any[] {
    return items
      .filter(item => item && item.title)
      .map(item => ({
        id: item.id || item.todoId,
        title: item.title,
        completed: item.completed === true,
        contactIds: Array.isArray(item.contactIds) ? item.contactIds : [],
        dueDate: item.dueDate,
        autoExecute: item.autoExecute === true,
        executionConfig: item.executionConfig,
        executed: item.executed,
        executedAt: item.executedAt,
        executionError: item.executionError,
        messageId: item.messageId,
        version: item.version,
      }));
  }

  private normalizeFlows(items: any[]): any[] {
    return items
      .filter(item => item && (item.id || item.actionId || item.name))
      .map(item => ({
        id: item.id || item.actionId || item.name,
        name: item.name || item.actionId || 'Untitled flow',
        action: item.action || '',
        checked: item.checked ?? 0,
        icon: item.icon || 'workflow',
        label: item.label || 'frontend',
        description: item.description || '',
        isDefault: item.isDefault === true,
        priority: item.priority ?? 0,
        version: item.version,
      }));
  }

  private normalizePlugins(items: any[]): any[] {
    return items
      .filter(item => item && (item.id || item.pluginId || item.name) && item.actionId)
      .map(item => ({
        id: item.id || item.pluginId || item.name,
        name: item.name || item.pluginId || 'Untitled plugin',
        icon: item.icon || 'plugin',
        actionId: item.actionId,
        syncActionId: item.syncActionId,
        scope: item.scope || 'all',
        position: item.position || 'right-of-name',
        enabled: item.enabled !== false,
        version: item.version,
      }));
  }

  private reportProgress(progress: SyncProgress) {
    if (this.progressCallback) {
      this.progressCallback(progress);
    }
    debugLogger.log(`同步进度: ${progress.phase} - ${progress.message} (${progress.current}/${progress.total})`);
  }

  // 公共方法

  getSyncStatus(): SyncStatus {
    return {
      isActive: this.syncInProgress,
      isOnline: this.isOnline,
      lastSync: this.syncSettings.lastSyncTimestamp,
      nextSync: this.syncInterval ? new Date(Date.now() + this.syncSettings.syncInterval * 60 * 1000) : null,
      hasPermissions: this.hasCloudSyncPermission(),
      syncEnabled: this.syncSettings.enabled,
    };
  }

  getSyncSettings(): SyncSettings {
    return { ...this.syncSettings };
  }

  async updateSyncSettings(settings: Partial<SyncSettings>) {
    this.syncSettings = { ...this.syncSettings, ...settings };

    // 如果语言设置发生变化，更新国际化
    if (settings.language) {
      await translationUtil.setLanguage(settings.language);
    }

    this.saveSyncSettings();

    // 重新启动自动同步
    if (this.syncSettings.enabled && this.syncSettings.autoSync) {
      this.startAutoSync();
    } else {
      this.stopAutoSync();
    }

    if (this.syncSettings.enabled) {
      this.startPublicConfigSync();
    } else {
      this.stopPublicConfigSync();
    }
  }

  setProgressCallback(callback: (progress: SyncProgress) => void) {
    this.progressCallback = callback;
  }

  async manualSync(): Promise<boolean> {
    return this.syncSettings.incrementalSync && this.syncSettings.lastSyncTimestamp
      ? this.performIncrementalSync()
      : this.performFullSync();
  }

  async forceFullSync(): Promise<boolean> {
    return this.performFullSync();
  }

  async forceIncrementalSync(): Promise<boolean> {
    if (!this.syncSettings.lastSyncTimestamp) {
      throw new Error('No previous sync found, cannot perform incremental sync');
    }
    return this.performIncrementalSync();
  }

  resetSyncHistory() {
    this.syncSettings.lastSyncTimestamp = null;
    incrementalSyncManager.resetSyncTimestamps();
    this.saveSyncSettings();
  }

  stopSync() {
    this.stopAutoSync();
    this.stopPublicConfigSync();
    this.syncInProgress = false;
    this.publicConfigSyncInProgress = false;
  }

  // 清理资源
  destroy() {
    this.stopAutoSync();
    this.stopPublicConfigSync();
    if (this.permissionRefreshInterval) {
      clearInterval(this.permissionRefreshInterval);
    }
    this.syncInProgress = false;
    this.publicConfigSyncInProgress = false;
    this.progressCallback = null;
  }
}

// 单例模式
export const syncManager = new SyncManager();
export default syncManager;
