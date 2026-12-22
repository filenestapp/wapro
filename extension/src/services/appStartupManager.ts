import { StaleSignInError, authService } from './authService';
import { billingService } from './billingService';
import { debugLogger } from '../utils/debug';
import { setNetworkStatus, setSyncEnabled, getSyncStatus } from './dataProvider';
import { apiClient } from './apiClient';
import { syncQueue } from './dataProviders/syncQueue';
import { remoteDataProvider } from './dataProviders/remoteProvider';
import { localDataProvider } from './dataProviders/localProvider';
import { contactSyncManager } from './sync/contactSyncManager';
import { messageSyncManager } from './sync/messageSyncManager';
import { todoSyncManager } from './sync/todoSyncManager';
import { knowledgeSyncManager } from './sync/knowledgeSyncManager';
import { campaignSyncManager } from './sync/campaignSyncManager';
import { timeBasedReplySyncManager } from './sync/timeBasedReplySyncManager';
import { actionSyncManager } from './sync/actionSyncManager';
import { networkManager } from './networkManager';
import whatsappService from './whatsapp';
import { DbSyncQueue } from '../types/whatsapp';
import { customTagSyncManager } from './sync/customTagSyncManager';
import { aiPromptSyncManager } from './sync/aiPromptSyncManager';
import { aiAnalysisReportSyncManager } from './sync/aiAnalysisReportSyncManager';
import { mediaSyncManager } from './sync/mediaSyncManager';
import { isCloudSyncEnabled, isCloudSyncTurnedOn } from './syncTimeManager';
import { chatListSyncManager } from './sync/chatListSyncManager';
import { callLogSyncManager } from './sync/callLogSyncManager';
import { pluginSyncManager } from './sync/pluginSyncManager';
import workflowSchedulerService from './workflowSchedulerService';
import { mergeKnowledgeConfigByTitle } from './sync/knowledgeConfigMerge';
import { syncUserSettings as synchronizeUserSettings } from './sync/settingsSyncManager';
import type { ExtensionPermissionSet } from '../config/extensionPermissions';

const PUBLIC_CONFIG_SYNC_INTERVAL_MS = 10 * 60 * 1000;

interface PendingSeat {
  externalId: string;
  locale?: string;
  generation: number;
}

// A missing response (including a browser abort) is not a credential rejection.
function isTemporaryBindFailure(error: unknown): boolean {
  const failure = error as { status?: number; code?: string | number } | null;
  if (failure?.code === 'SEAT_LIMIT_REACHED' || failure?.code === 'EMAIL_VERIFICATION_REQUIRED') return false;
  const status = failure?.status ?? Number(failure?.code);
  // Only a definitive client rejection should enter the existing denial path.
  return !(status >= 400 && status < 500) || status === 408 || status === 429;
}

export type ModuleSyncStatus = 'succeeded' | 'failed' | 'skipped';

export interface ModuleSyncResult {
  status: ModuleSyncStatus;
}

export type SyncModuleKey =
  | 'contacts'
  | 'messages'
  | 'todos'
  | 'knowledge'
  | 'campaigns'
  | 'timeBasedReplies'
  | 'actions'
  | 'customTags'
  | 'aiPrompts'
  | 'aiAnalysisReports'
  | 'media'
  | 'chatList'
  | 'callLogs'
  | 'plugins'
  | 'settings';

export interface SyncModuleOutcome {
  module: SyncModuleKey;
  status: ModuleSyncStatus;
}

export type SyncRunOutcome = 'succeeded' | 'partial' | 'failed' | 'not_run';

export interface ManualSyncResult {
  ran: boolean;
  outcome: SyncRunOutcome;
  modules: SyncModuleOutcome[];
  succeededModules: SyncModuleKey[];
  failedModules: SyncModuleKey[];
  skippedModules: SyncModuleKey[];
  sessionChanged?: boolean;
}

interface AppStartupState {
  isInitialized: boolean;
  authStatus: 'pending' | 'online' | 'offline';
  syncStatus: 'idle' | 'syncing' | 'completed' | 'failed';
  permissionsStatus: 'pending' | 'active' | 'failed';
  networkStatus: 'online' | 'offline';
}

interface StartupOptions {
  enableSync?: boolean;
  enablePermissionsUpdate?: boolean;
  onProgress?: (state: AppStartupState) => void;
  onPermissionsUpdate?: (permissions: ExtensionPermissionSet) => void;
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

class AppStartupManager {
  private state: AppStartupState = {
    isInitialized: false,
    authStatus: 'pending',
    syncStatus: 'idle',
    permissionsStatus: 'pending',
    networkStatus: 'online'
  };

  private options: StartupOptions = {};
  private pendingSeat?: PendingSeat;
  private startupGeneration = 0;
  private publicConfigSyncInterval: NodeJS.Timeout | null = null;
  private publicConfigSyncInProgress = false;
  private startupCleanupTasks: Array<() => void> = [];
  private lastSyncResult: ManualSyncResult | null = null;

  /**
   * 初始化App - 主启动流程
   */
  async initialize(currentUser: any, locale?: string, options: StartupOptions = {}): Promise<void> {
    this.cleanupStartupListeners();
    const startup = this.startupGeneration;
    this.sessionChangedSinceStartup = false;
    this.options = options;
    this.watchSessionChanges();

    debugLogger.log('AppStartupManager: Starting initialization...');

    // 设置初始状态
    this.updateState({
      isInitialized: false,
      authStatus: 'pending',
      syncStatus: 'idle',
      permissionsStatus: 'pending'
    });

    try {

      // Restore the commercial seat before considering guest identification.
      await this.handleAuthentication(currentUser, locale);
      if (startup !== this.startupGeneration) return;

      // Rebuilding the queue can immediately send pending writes.
      if (this.state.authStatus === 'online') {
        const generation = authService.getSessionGeneration();
        await this.rebuildSyncQueue();
        if (startup !== this.startupGeneration || !this.isCurrentSession(generation)) return;
        await this.handleOnlineInitialization();
      } else {
        // Stay local until the commercial session has been validated.
        await this.handleOfflineInitialization();
      }

      if (startup !== this.startupGeneration) return;
      // Local startup is complete even if the API is unavailable.
      this.updateState({ isInitialized: true });

      debugLogger.log('AppStartupManager: Initialization completed');

    } catch (error) {
      debugLogger.error('AppStartupManager: Initialization failed:', error);
      throw error;
    }
  }

  private async handleAuthentication(currentUser: any, locale?: string, retry?: PendingSeat): Promise<void> {
    const startup = this.startupGeneration;
    const current = () => startup === this.startupGeneration && !this.sessionChangedSinceStartup;
    try {
      debugLogger.log('AppStartupManager: Attempting authentication...');
      if (retry || authService.restoreSession(currentUser.id)) {
        const generation = authService.getSessionGeneration();
        try {
          const boundResult = await authService.bindWhatsApp(currentUser, locale, {
            resume: Boolean(retry),
            isCurrent: () => current() && this.pendingSeat === retry,
          });
          if (boundResult?.token) {
            this.pendingSeat = undefined;
            this.updateState({
              authStatus: 'online',
              networkStatus: 'online',
            });
            debugLogger.log('AppStartupManager: Restored commercial session and bound WhatsApp seat');
            return;
          }
        } catch (bindError: any) {
          if (!current() || bindError instanceof StaleSignInError || generation !== authService.getSessionGeneration() ||
              (retry && retry !== this.pendingSeat)) {
            // A newer sign-in replaced this session while it was binding: leave that one alone.
            if (retry === this.pendingSeat) this.pendingSeat = undefined;
            debugLogger.warn('AppStartupManager: Stored session was replaced during restore');
            return;
          }
          if (isTemporaryBindFailure(bindError)) {
            authService.keepSessionOffline(currentUser.id);
            this.pendingSeat = retry ?? { externalId: currentUser.id, locale, generation };
            this.updateState({ authStatus: 'offline', networkStatus: 'offline' });
            return;
          }
          this.pendingSeat = undefined;
          if (bindError?.code === 'SEAT_LIMIT_REACHED') {
            debugLogger.warn('AppStartupManager: WhatsApp seat limit reached during session restore');
          } else {
            debugLogger.warn('AppStartupManager: Stored session bind failed, falling back to identify:', bindError);
            authService.logout({ startupManaged: true });
          }
        }
      }

      const identifyResult = await authService.identify(currentUser, locale, false, current);

      if (identifyResult.token) {
        this.updateState({
          authStatus: 'online',
          networkStatus: 'online'
        });
        debugLogger.log('AppStartupManager: Online authentication successful');
      } else {
        throw new Error('Guest or offline mode active');
      }
    } catch (error) {
      if (!current() || error instanceof StaleSignInError) return;
      debugLogger.warn('AppStartupManager: Unauthenticated/offline mode active:', error);
      this.updateState({
        authStatus: 'offline',
        networkStatus: authService.getState().isOnline ? 'online' : 'offline'
      });

      // Disable cloud sync when running in guest/offline Free mode
      setNetworkStatus(false);
    }
  }

  /**
   * 处理在线模式初始化
   */
  private async handleOnlineInitialization(): Promise<void> {
    debugLogger.log('AppStartupManager: Starting online initialization...');

    const generation = authService.getSessionGeneration();
    const isAuthenticated = authService.isAuthenticated();
    const cloudSyncEnabled = isAuthenticated && (await isCloudSyncTurnedOn());
    // Refresh subscription snapshot & 24h entitlement lease. Sync waits for it, because the plan
    // may have ended since the last run.
    const planRefresh = billingService.getSubscription().catch(() => null);
    if (cloudSyncEnabled) await planRefresh;
    if (generation !== authService.getSessionGeneration() || this.sessionChangedSinceStartup) return;
    debugLogger.log(`AppStartupManager: Cloud sync is ${cloudSyncEnabled ? 'enabled' : 'disabled'} (authenticated=${isAuthenticated})`);

    // 启用同步功能 - 只有在云同步开启时才启用
    if (this.options.enableSync !== false && cloudSyncEnabled) {
      setNetworkStatus(true);
      setSyncEnabled(true);
    } else {
      debugLogger.log('AppStartupManager: Skipping sync initialization (cloud sync disabled)');
      setNetworkStatus(false);
      setSyncEnabled(false);
    }

    // 双向同步数据，保证本地和云端数据一致 - 只有在云同步开启时才执行
    if (this.options.enableSync !== false && cloudSyncEnabled) {
      callLogSyncManager.setDeviceLogFetcher((count) => whatsappService.request('GET_CALL_LOGS', { count }));
      // The public config and the timers also run without the plan; the timers check it themselves.
      if (await isCloudSyncEnabled()) await this.performBidirectionalSync();
      await this.syncPublicConfig(true);
      this.startPublicConfigSync();
      chatListSyncManager.startInterval();
      callLogSyncManager.startInterval();
    } else {
      this.stopPublicConfigSync();
      chatListSyncManager.stopInterval();
      callLogSyncManager.setDeviceLogFetcher(null);
      callLogSyncManager.stopInterval();
    }

    // 启动权限定时更新 - Always enabled for auth and permission checks
    if (this.options.enablePermissionsUpdate !== false) {
      this.startPermissionsMonitoring();
    }

    // 启动网络状态监控
    this.startNetworkMonitoring();

    // Start workflow scheduler
    if (this.options.enableSync !== false) {
      await workflowSchedulerService.start();
      debugLogger.log('AppStartupManager: Workflow scheduler started');
    }
  }

  /**
   * Follows sign-out after startup: cloud sync stops at once. A sign-in in a panel that started
   * as a guest cannot start sync in place. A manual account change requires a panel restart.
   * A startup recovery may finish the original initialization after authenticating the seat.
   */
  private watchSessionChanges(): void {
    if (typeof window === 'undefined') return;
    const onSessionChanged = (event: Event) => {
      // Startup itself decides the first state; only later changes are followed here.
      if (!this.state.isInitialized || (event as CustomEvent).detail?.startupManaged) return;
      this.pendingSeat = undefined;
      // From now on this panel's sync state belongs to a session that is gone: no recovery path
      // may start sync again before the panel restarts.
      this.sessionChangedSinceStartup = true;
      if (!(event as CustomEvent).detail?.isAuthenticated && this.state.authStatus === 'online') {
        this.updateState({ authStatus: 'offline' });
        setNetworkStatus(false);
        setSyncEnabled(false);
        this.stopPublicConfigSync();
        chatListSyncManager.stopInterval();
        callLogSyncManager.setDeviceLogFetcher(null);
        callLogSyncManager.stopInterval();
      }
    };
    this.addStartupWindowListener('auth:session-changed', onSessionChanged);
  }

  // Set once the user signs in or out in this panel after startup.
  private sessionChangedSinceStartup = false;

  // Whether the given session (see authService.getSessionGeneration) is still the signed-in one.
  private isCurrentSession(generation: number): boolean {
    return authService.isAuthenticated() && authService.getSessionGeneration() === generation;
  }

  // Signed in, but this panel started as a guest: cloud sync starts after the panel restarts.
  needsRestartForSync(): boolean {
    return authService.isAuthenticated() && (this.sessionChangedSinceStartup || this.state.authStatus !== 'online');
  }

  /**
   * 处理离线模式初始化
   */
  private async handleOfflineInitialization(): Promise<void> {
    debugLogger.log('AppStartupManager: Starting offline initialization...');

    // 禁用远程同步
    setNetworkStatus(false);
    setSyncEnabled(false);
    this.stopPublicConfigSync();
    chatListSyncManager.stopInterval();
    callLogSyncManager.setDeviceLogFetcher(null);
    callLogSyncManager.stopInterval();

    // 启动网络恢复检测
    this.startNetworkRecoveryMonitoring();

    this.updateState({
      syncStatus: 'completed', // 离线模式下认为同步已完成
      permissionsStatus: 'failed' // 权限更新失败
    });
  }

  private getPublicConfigStorageKey(): string {
    const userAuth = authService.getState().userAuth;
    const tenantId = userAuth?.tenant?.id ?? 'default';
    const userId = userAuth?.user?.id ?? 'default';
    return `wa_plus_public_config_last_updated_at_${tenantId}_${userId}`;
  }

  private startPublicConfigSync(): void {
    this.stopPublicConfigSync();

    this.publicConfigSyncInterval = setInterval(() => {
      void this.syncPublicConfig();
    }, PUBLIC_CONFIG_SYNC_INTERVAL_MS);
  }

  private stopPublicConfigSync(): void {
    if (this.publicConfigSyncInterval) {
      clearInterval(this.publicConfigSyncInterval);
      this.publicConfigSyncInterval = null;
    }
  }

  private addStartupWindowListener(type: string, listener: EventListener): void {
    window.addEventListener(type, listener);
    this.startupCleanupTasks.push(() => window.removeEventListener(type, listener));
  }

  private cleanupStartupListeners(): void {
    this.startupGeneration++;
    this.pendingSeat = undefined;
    while (this.startupCleanupTasks.length > 0) {
      const cleanup = this.startupCleanupTasks.pop();
      cleanup?.();
    }
  }

  private async syncPublicConfig(force = false): Promise<boolean> {
    if (this.publicConfigSyncInProgress || this.state.authStatus !== 'online' || this.state.networkStatus !== 'online') {
      return false;
    }

    const cloudSyncEnabled = await isCloudSyncTurnedOn();
    if (!cloudSyncEnabled) {
      this.stopPublicConfigSync();
      return false;
    }

    const userAuth = authService.getState().userAuth;
    if (!authService.isAuthenticated() || !userAuth?.token) {
      return false;
    }

    this.publicConfigSyncInProgress = true;

    try {
      const response = await apiClient.request<PublicConfigSyncPayload>(
        '/user/sync/public-config',
        { skipWebSocket: true, suppressErrorToast: true }
      );

      const config = response.data;
      if (!config?.enabled) {
        debugLogger.log('AppStartupManager: Public config disabled or not applicable');
        return false;
      }

      const storageKey = this.getPublicConfigStorageKey();
      const updatedAt = config.updatedAt || '';
      const lastUpdatedAt = localStorage.getItem(storageKey) || '';
      if (!force && updatedAt && updatedAt === lastUpdatedAt) {
        debugLogger.log('AppStartupManager: Public config already up to date');
        return true;
      }

      await this.applyPublicConfig(config);
      if (updatedAt) {
        localStorage.setItem(storageKey, updatedAt);
      }

      debugLogger.log('AppStartupManager: Public config synced successfully');
      return true;
    } catch (error) {
      debugLogger.warn('AppStartupManager: Public config sync failed:', error);
      return false;
    } finally {
      this.publicConfigSyncInProgress = false;
    }
  }

  private async applyPublicConfig(config: PublicConfigSyncPayload): Promise<void> {
    const messageTemplates = this.normalizeMessageTemplates(this.toArray(config.messageTemplates));
    const knowledgeBase = this.normalizeKnowledgeBase(this.toArray(config.knowledgeBase));
    const tasks = this.normalizeTasks(this.toArray(config.tasks));
    const flows = this.normalizeFlows(this.toArray(config.flows));
    const plugins = this.normalizePlugins(this.toArray(config.plugins));

    await this.upsertMessageTemplates(messageTemplates);
    await this.upsertKnowledgeBase(knowledgeBase);
    await this.upsertTasks(tasks);
    await this.upsertFlows(flows);
    await this.upsertPlugins(plugins);

    debugLogger.log('AppStartupManager: Public config applied', {
      messageTemplates: messageTemplates.length,
      knowledgeBase: knowledgeBase.length,
      tasks: tasks.length,
      flows: flows.length,
      plugins: plugins.length,
    });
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
        answer: item.answerType === 'workflow'
          ? (item.answer || item.workflowId || '')
          : (item.answer || item.content || ''),
        answerType: item.answerType || (item.workflowId ? 'workflow' : 'text'),
        workflowId: item.workflowId,
        tags: this.normalizeStringArray(item.tags),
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
        contactIds: this.normalizeStringArray(item.contactIds),
        dueDate: item.dueDate,
        autoExecute: item.autoExecute === true,
        executionConfig: this.parseMaybeJson(item.executionConfig),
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
        action: this.parseMaybeJson(item.action) || '',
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
      .filter(item => item && (item.id || item.pluginId || item.name) && item.webhookUrl)
      .map(item => ({
        id: item.id || item.pluginId || item.name,
        name: item.name || item.pluginId || 'Untitled plugin',
        icon: item.icon || 'Puzzle',
        webhookUrl: item.webhookUrl,
        credentialId: item.credentialId,
        scope: item.scope || 'individual',
        position: item.position || 'below-name',
        enabled: item.enabled !== false,
        version: item.version,
      }));
  }

  private toArray(value: any): any[] {
    if (Array.isArray(value)) {
      return value;
    }

    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }

    return [];
  }

  private parseMaybeJson(value: any): any {
    if (typeof value !== 'string') {
      return value;
    }

    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  private normalizeStringArray(value: any): string[] {
    if (Array.isArray(value)) {
      return value.map(item => String(item).trim()).filter(Boolean);
    }

    const parsed = this.parseMaybeJson(value);
    if (Array.isArray(parsed)) {
      return parsed.map(item => String(item).trim()).filter(Boolean);
    }

    if (typeof value === 'string' && value.includes(',')) {
      return value.split(',').map(item => item.trim()).filter(Boolean);
    }

    return [];
  }

  private async upsertMessageTemplates(items: any[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const existingIds = new Set((await localDataProvider.messages.list()).map(item => String(item.id)));
    for (const item of items) {
      if (item.id && existingIds.has(String(item.id))) {
        await localDataProvider.messages.update(String(item.id), item);
        continue;
      }

      const created = await localDataProvider.messages.create(item);
      if (created?.id) {
        existingIds.add(String(created.id));
      }
    }
  }

  private async upsertKnowledgeBase(items: any[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const localKnowledge = await localDataProvider.knowledge.list();
    const mergedKnowledge = mergeKnowledgeConfigByTitle(items, localKnowledge);
    const existingIds = new Set(localKnowledge.map(item => String(item.id)));

    for (const item of mergedKnowledge.entries) {
      if (item.id && existingIds.has(String(item.id))) {
        await localDataProvider.knowledge.update(String(item.id), item);
        continue;
      }

      const created = await localDataProvider.knowledge.create(item);
      if (created?.id) {
        existingIds.add(String(created.id));
      }
    }

    for (const duplicateId of mergedKnowledge.duplicateLocalIds) {
      await localDataProvider.knowledge.delete(duplicateId);
    }

    debugLogger.log('AppStartupManager: Public knowledge configuration applied by title', {
      updatedOrAdded: mergedKnowledge.entries.length,
      removedDuplicateLocalEntries: mergedKnowledge.duplicateLocalIds.length,
      skippedDuplicatePublicEntries: mergedKnowledge.skippedDuplicateTitles,
    });
  }

  private async upsertTasks(items: any[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const existingIds = new Set((await localDataProvider.todos.list()).map(item => String(item.id)));
    for (const item of items) {
      if (item.id && existingIds.has(String(item.id))) {
        await localDataProvider.todos.update(String(item.id), item);
        continue;
      }

      const created = await localDataProvider.todos.create(item);
      if (created?.id) {
        existingIds.add(String(created.id));
      }
    }
  }

  private async upsertFlows(items: any[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const existingIds = new Set((await localDataProvider.actions.list()).map(item => String(item.id)));
    for (const item of items) {
      if (item.id && existingIds.has(String(item.id))) {
        await localDataProvider.actions.update(String(item.id), item);
        continue;
      }

      const created = await localDataProvider.actions.create(item);
      if (created?.id) {
        existingIds.add(String(created.id));
      }
    }
  }

  private async upsertPlugins(items: any[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const existingIds = new Set((await localDataProvider.plugins.list()).map(item => String(item.id)));
    for (const item of items) {
      if (item.id && existingIds.has(String(item.id))) {
        await localDataProvider.plugins.update(String(item.id), item);
        continue;
      }

      const created = await localDataProvider.plugins.create(item);
      if (created?.id) {
        existingIds.add(String(created.id));
      }
    }
  }

  private buildSyncResult(
    ran: boolean,
    modules: SyncModuleOutcome[],
    sessionChanged = false,
  ): ManualSyncResult {
    const succeededModules: SyncModuleKey[] = [];
    const failedModules: SyncModuleKey[] = [];
    const skippedModules: SyncModuleKey[] = [];

    for (const entry of modules) {
      if (entry.status === 'succeeded') {
        succeededModules.push(entry.module);
      } else if (entry.status === 'failed') {
        failedModules.push(entry.module);
      } else {
        skippedModules.push(entry.module);
      }
    }

    let outcome: SyncRunOutcome;
    if (!ran) {
      outcome = 'not_run';
    } else if (modules.length > 0 && failedModules.length === 0 && skippedModules.length === 0) {
      outcome = 'succeeded';
    } else if (succeededModules.length === 0) {
      outcome = 'failed';
    } else {
      outcome = 'partial';
    }

    return {
      ran,
      outcome,
      modules,
      succeededModules,
      failedModules,
      skippedModules,
      ...(sessionChanged ? { sessionChanged: true } : {}),
    };
  }

  private async runModuleSync(
    module: SyncModuleKey,
    label: string,
    syncFn: () => Promise<ModuleSyncResult>,
  ): Promise<SyncModuleOutcome> {
    try {
      const result = await syncFn();
      const status: ModuleSyncStatus =
        result && (result.status === 'succeeded' || result.status === 'failed' || result.status === 'skipped')
          ? result.status
          : 'failed';
      if (status === 'failed') {
        debugLogger.warn(`AppStartupManager: ${label} sync failed`);
      } else if (status === 'skipped') {
        debugLogger.log(`AppStartupManager: ${label} sync skipped`);
      } else {
        debugLogger.log(`AppStartupManager: ${label} sync completed`);
      }
      return { module, status };
    } catch (error) {
      debugLogger.warn(`AppStartupManager: ${label} sync failed:`, error);
      return { module, status: 'failed' };
    }
  }

  /**
   * 执行双向数据同步
   */
  private async performBidirectionalSync(generation?: number): Promise<ManualSyncResult> {
    this.updateState({ syncStatus: 'syncing' });

    try {
      debugLogger.log('AppStartupManager: Starting bidirectional sync...');
      const contactsOutcome = await this.syncContacts();
      // The session changed during the contact sync: the other modules are not started for it.
      if (generation !== undefined && !this.isCurrentSession(generation)) {
        this.updateState({ syncStatus: 'idle' });
        const result = this.buildSyncResult(false, [contactsOutcome], true);
        this.lastSyncResult = result;
        return result;
      }
      // Run all sync operations in parallel.
      const parallelModules: Array<{ module: SyncModuleKey; run: () => Promise<SyncModuleOutcome> }> = [
        { module: 'messages', run: () => this.syncMessages() },
        { module: 'todos', run: () => this.syncTodos() },
        { module: 'knowledge', run: () => this.syncKnowledge() },
        { module: 'campaigns', run: () => this.syncCampaigns() },
        { module: 'timeBasedReplies', run: () => this.syncTimeBasedReplies() },
        { module: 'actions', run: () => this.syncActions() },
        { module: 'customTags', run: () => this.syncCustomTags() },
        { module: 'aiPrompts', run: () => this.syncAIPrompts() },
        { module: 'aiAnalysisReports', run: () => this.syncAIAnalysisReports() },
        { module: 'media', run: () => this.syncMedia() },
        { module: 'chatList', run: () => this.syncChatList() },
        { module: 'callLogs', run: () => this.syncCallLogs() },
        { module: 'plugins', run: () => this.syncPlugins() },
        { module: 'settings', run: () => this.syncUserSettings() },
      ];

      const settled = await Promise.allSettled(parallelModules.map((entry) => entry.run()));
      const outcomes: SyncModuleOutcome[] = [
        contactsOutcome,
        ...settled.map((entry, index): SyncModuleOutcome =>
          entry.status === 'fulfilled'
            ? entry.value
            : { module: parallelModules[index].module, status: 'failed' }
        ),
      ];

      if (generation !== undefined && !this.isCurrentSession(generation)) {
        this.updateState({ syncStatus: 'idle' });
        const result = this.buildSyncResult(false, outcomes, true);
        this.lastSyncResult = result;
        return result;
      }

      const result = this.buildSyncResult(true, outcomes);
      this.lastSyncResult = result;
      this.updateState({ syncStatus: result.outcome === 'succeeded' ? 'completed' : 'failed' });
      debugLogger.log('AppStartupManager: Bidirectional sync completed', {
        outcome: result.outcome,
        failed: result.failedModules,
        skipped: result.skippedModules,
      });
      return result;

    } catch (error) {
      debugLogger.error('AppStartupManager: Sync failed:', error);
      this.updateState({ syncStatus: 'failed' });
      const result = this.buildSyncResult(true, []);
      this.lastSyncResult = result;
      return result;
    }
  }

  /**
   * 同步联系人数据
   */
  private async syncContacts(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('contacts', 'Contacts', () => contactSyncManager.syncAll());
  }

  /**
   * 同步消息模板数据
   */
  private async syncMessages(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('messages', 'Messages', () => messageSyncManager.syncAll());
  }

  /**
   * 同步待办事项数据
   */
  private async syncTodos(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('todos', 'Todos', () => todoSyncManager.syncAll());
  }

  /**
   * 同步知识库数据
   */
  private async syncKnowledge(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('knowledge', 'Knowledge', () => knowledgeSyncManager.syncAll());
  }

  /**
   * 同步营销活动数据
   */
  private async syncCampaigns(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('campaigns', 'Campaigns', () => campaignSyncManager.syncAll());
  }

  /**
   * 同步定时回复数据
   */
  private async syncTimeBasedReplies(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('timeBasedReplies', 'TimeBasedReplies', () => timeBasedReplySyncManager.syncAll());
  }

  /**
   * 同步 Actions 数据（只从云端单向同步）
   */
  private async syncActions(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('actions', 'Actions', () => actionSyncManager.syncAll());
  }

  /**
   * 同步自定义标签数据
   */
  private async syncCustomTags(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('customTags', 'CustomTags', () => customTagSyncManager.syncAll());
  }

  /**
   * 同步AI Prompt数据
   */
  private async syncAIPrompts(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('aiPrompts', 'AI Prompts', () => aiPromptSyncManager.syncAll());
  }

  /**
   * 同步AI Analysis Report数据
   */
  private async syncAIAnalysisReports(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('aiAnalysisReports', 'AI Analysis Reports', () => aiAnalysisReportSyncManager.syncAll());
  }

  /**
   * 同步媒体和媒体标签数据
   */
  private async syncMedia(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('media', 'Media', () => mediaSyncManager.syncAll());
  }

  private async syncChatList(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('chatList', 'ChatList', () => chatListSyncManager.syncAll());
  }

  private async syncCallLogs(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('callLogs', 'CallLogs', () => callLogSyncManager.syncRecentFromDevice(50));
  }

  /**
   * 同步插件数据
   */
  private async syncPlugins(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('plugins', 'Plugins', () => pluginSyncManager.syncAll());
  }

  /**
   * Synchronize user preferences after authentication and database setup.
   */
  private async syncUserSettings(): Promise<SyncModuleOutcome> {
    return this.runModuleSync('settings', 'User settings', () => synchronizeUserSettings());
  }

  /**
   * 启动权限监控
   */
  private startPermissionsMonitoring(): void {
    debugLogger.log('AppStartupManager: Starting permissions monitoring...');

    // authService 已经内置了权限定时更新机制
    // 我们只需要监听权限更新事件
    if (typeof window !== 'undefined') {
      const handlePermissionsUpdate = async () => {
        try {
          const permissions = await authService.getPermissions();
          this.updateState({ permissionsStatus: 'active' });

          if (this.options.onPermissionsUpdate) {
            this.options.onPermissionsUpdate(permissions);
          }
        } catch (error) {
          debugLogger.warn('AppStartupManager: Permissions update failed:', error);
          this.updateState({ permissionsStatus: 'failed' });
        }
      };

      // 立即执行一次权限获取
      handlePermissionsUpdate();

      const handlePermissionEvent = (event: Event) => {
        const permissions = (event as CustomEvent<ExtensionPermissionSet>).detail;
        if (permissions && this.options.onPermissionsUpdate) {
          this.options.onPermissionsUpdate(permissions);
        }
      };

      // 监听网络恢复事件，重新获取权限
      this.addStartupWindowListener('auth:network-recovered', handlePermissionsUpdate);
      this.addStartupWindowListener('auth:permissions-updated', handlePermissionEvent as EventListener);
    }
  }

  /**
   * 启动网络状态监控
   */
  private startNetworkMonitoring(): void {
    // 监听网络恢复事件
    if (typeof window !== 'undefined') {
      const handleNetworkRecovered = () => {
        debugLogger.log('AppStartupManager: Network recovered, checking auth status');

        // 网络恢复时，如果之前是离线状态，尝试重新认证
        // (not after a sign-in/out in this panel: sync starts again only after a restart)
        if (this.state.authStatus === 'offline' && !this.sessionChangedSinceStartup) {
          this.handleNetworkRecovery();
        }
      };

      this.addStartupWindowListener('network:recovered', handleNetworkRecovered);
    }

    // networkManager 已经在初始化时自动启动了网络监控
    // 这里只需要设置初始状态
    const networkState = networkManager.getNetworkState();
    this.updateState({
      networkStatus: networkState.isOnline ? 'online' : 'offline'
    });
  }

  private startNetworkRecoveryMonitoring(): void {
    if (typeof window === 'undefined') return;
    let running = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => !stopped && !this.sessionChangedSinceStartup && this.state.authStatus === 'offline';
    const needsRetry = () => current() && (this.pendingSeat !== undefined || this.state.networkStatus === 'offline');

    const recover = async () => {
      if (!current() || running) return;
      const pending = this.pendingSeat;
      if (pending && pending.generation !== authService.getSessionGeneration()) return;
      running = true;
      clearTimeout(timer);
      try {
        const user = await whatsappService.getCurrentUser(Boolean(pending));
        if (!current() || !user?.id) return;
        if (pending && user.id !== pending.externalId) {
          stopped = true;
          this.pendingSeat = undefined;
          authService.keepSessionOffline(user.id);
          return;
        }
        await this.handleAuthentication(user, pending?.locale, pending);
        // A rejected token may fall back to guest recovery. Never rebind a mismatched seat.
        if (pending && !this.pendingSeat && this.state.authStatus === 'offline' && authService.isAuthenticated()) {
          stopped = true;
        }
        if (stopped || this.sessionChangedSinceStartup || this.state.authStatus !== 'online') return;
        const generation = authService.getSessionGeneration();
        await this.rebuildSyncQueue();
        if (!stopped && !this.sessionChangedSinceStartup && this.isCurrentSession(generation)) {
          await this.handleOnlineInitialization();
        }
      } catch (error) {
        debugLogger.warn('AppStartupManager: Network recovery initialization failed:', error);
      } finally {
        running = false;
        if (needsRetry()) timer = setTimeout(recover, 30_000);
      }
    };

    // A local API restart does not generate a browser online event.
    if (needsRetry()) timer = setTimeout(recover, 30_000);
    this.addStartupWindowListener('auth:network-recovered', recover);
    this.addStartupWindowListener('online', recover);
    this.startupCleanupTasks.push(() => {
      stopped = true;
      clearTimeout(timer);
    });
  }

  /**
   * 更新状态并触发回调
   */
  private updateState(updates: Partial<AppStartupState>): void {
    this.state = { ...this.state, ...updates };

    if (this.options.onProgress) {
      this.options.onProgress(this.state);
    }
  }

  /**
   * 获取当前状态
   */
  getState(): AppStartupState {
    return { ...this.state };
  }

  /**
   * 获取同步队列状态
   */
  getSyncQueueStatus() {
    return {
      sync: getSyncStatus(),
      queue: syncQueue.getQueueStatus()
    };
  }

  getLastSyncResult(): ManualSyncResult | null {
    return this.lastSyncResult
      ? {
          ...this.lastSyncResult,
          modules: [...this.lastSyncResult.modules],
          succeededModules: [...this.lastSyncResult.succeededModules],
          failedModules: [...this.lastSyncResult.failedModules],
          skippedModules: [...this.lastSyncResult.skippedModules],
        }
      : null;
  }

  /**
   * 手动触发数据同步并返回每个模块的结果
   */
  async triggerSyncWithResult(generation: number = authService.getSessionGeneration()): Promise<ManualSyncResult> {
    if (this.sessionChangedSinceStartup) return this.buildSyncResult(false, [], true);
    if (!authService.isAuthenticated()) {
      debugLogger.warn('AppStartupManager: Cannot sync - user not authenticated');
      return this.buildSyncResult(false, []);
    }
    // 检查云同步是否启用
    const cloudSyncEnabled = await isCloudSyncEnabled();
    if (!cloudSyncEnabled) {
      debugLogger.warn('AppStartupManager: Cannot sync - cloud sync is disabled');
      return this.buildSyncResult(false, []);
    }
    if (!this.isCurrentSession(generation)) {
      return this.buildSyncResult(false, [], true);
    }

    if (this.state.authStatus === 'online' && this.state.networkStatus === 'online') {
      setNetworkStatus(true);
      setSyncEnabled(true);
      callLogSyncManager.setDeviceLogFetcher((count) => whatsappService.request('GET_CALL_LOGS', { count }));
      const result = await this.performBidirectionalSync(generation);
      // Signed out (or another account) while syncing: do not restart the periodic syncs.
      if (!this.isCurrentSession(generation)) {
        return this.buildSyncResult(false, result?.modules ?? [], true);
      }
      chatListSyncManager.startInterval();
      callLogSyncManager.startInterval();
      return result;
    }
    debugLogger.warn('AppStartupManager: Cannot sync in offline mode');
    return this.buildSyncResult(false, []);
  }

  /**
   * 手动触发数据同步
   */
  // Returns whether a sync actually ran (false: not signed in, cloud sync off, or offline).
  // generation: the session this sync is for; it stops between stages if that session ends.
  async triggerSync(generation: number = authService.getSessionGeneration()): Promise<boolean> {
    const result = await this.triggerSyncWithResult(generation);
    return result.ran;
  }

  /**
   * 处理网络恢复后的重新初始化
   */
  private async handleNetworkRecovery(): Promise<void> {
    debugLogger.log('AppStartupManager: Handling network recovery...');

    // 检查云同步是否启用
    const cloudSyncEnabled = await isCloudSyncTurnedOn();
    if (!cloudSyncEnabled) {
      debugLogger.log('AppStartupManager: Skipping network recovery - cloud sync is disabled');
      return;
    }

    try {
      const currentUser = await whatsappService.getCurrentUser(false);
      if (currentUser) {
        // 重新尝试认证 - Auth is always allowed
        await this.handleAuthentication(currentUser);

        if (this.state.authStatus === 'online') {
          // 切换回在线模式
          await this.handleOnlineInitialization();
          debugLogger.log('AppStartupManager: Successfully recovered to online mode');
        }
      }
    } catch (error) {
      debugLogger.warn('AppStartupManager: Network recovery failed:', error);
    }
  }

  /**
   * 重建同步队列
   * 从数据库恢复未完成的同步操作
   */
  private async rebuildSyncQueue(): Promise<void> {
    debugLogger.log('AppStartupManager: Rebuilding sync queue...');

    if (!authService.isAuthenticated()) {
      debugLogger.log('AppStartupManager: Skipping sync queue rebuild - user not authenticated');
      return;
    }

    // 检查云同步是否启用
    const cloudSyncEnabled = await isCloudSyncTurnedOn();
    if (!cloudSyncEnabled) {
      debugLogger.log('AppStartupManager: Skipping sync queue rebuild - cloud sync is disabled');
      return;
    }

    // The plan may have ended since the last run. Read it before anything is sent.
    const generation = authService.getSessionGeneration();
    await billingService.getSubscription().catch(() => null);
    if (!this.isCurrentSession(generation)) return;

    try {
      await syncQueue.rebuildOperationsFromDatabase((item: DbSyncQueue) => {
        // 根据 operationType 和 entityType 重建 operation 函数
        const { operationType, entityType, payload } = item;

        // Contact operations
        if (entityType === 'contact') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.contacts.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.contacts.update(payload.id, payload.payload, payload.contactInfo);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.contacts.delete(payload.id);
          }

          if (operationType === 'sync' && payload?.id) {
            return () => remoteDataProvider.contacts.syncWhatsAppContacts(payload.contacts, payload.options);
          }
        }

        if (entityType === 'contacts') {
          if (operationType === 'sync' && Array.isArray(payload?.contacts)) {
            return () => remoteDataProvider.contacts.syncWhatsAppContacts(payload.contacts, payload.options);
          }
        }

        // Knowledge operations
        if (entityType === 'knowledge') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.knowledge.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.knowledge.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.knowledge.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.entries) {
            return () => remoteDataProvider.knowledge.bulkUpsert(payload.entries);
          }
        }

        // Message operations
        if (entityType === 'message') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.messages.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.messages.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.messages.delete(payload.id);
          }

          if (operationType === 'bulkUpsert' && payload?.messages) {
            return () => remoteDataProvider.messages.bulkUpsert(payload.messages);
          }
        }



        // Todo operations
        if (entityType === 'todo') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.todos.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.todos.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.todos.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.todos) {
            return () => remoteDataProvider.todos.bulkUpsert(payload.todos);
          }
        }



        // Campaign operations
        if (entityType === 'campaign') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.campaigns.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.campaigns.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.campaigns.delete(payload.id);
          }
          if (operationType === 'start' && payload?.id) {
            return () => remoteDataProvider.campaigns.start(payload.id);
          }
          if (operationType === 'pause' && payload?.id) {
            return () => remoteDataProvider.campaigns.pause(payload.id);
          }
          if (operationType === 'resume' && payload?.id) {
            return () => remoteDataProvider.campaigns.resume(payload.id);
          }
          if (operationType === 'cancel' && payload?.id) {
            return () => remoteDataProvider.campaigns.cancel(payload.id);
          }

          if (operationType === 'bulkUpsert' && payload?.campaigns) {
            return () => remoteDataProvider.campaigns.bulkUpsert(payload.campaigns);
          }
        }



        // Setting operations
        if (entityType === 'setting') {
          if (operationType === 'set' && payload?.key && payload?.value !== undefined) {
            return () => remoteDataProvider.settings.set(payload.key, payload.value);
          }
          if (operationType === 'delete' && payload?.key) {
            return () => remoteDataProvider.settings.delete(payload.key);
          }

          if (operationType === 'bulkUpsert' && payload?.settings) {
            return () => remoteDataProvider.settings.bulkUpsert(payload.settings);
          }
        }



        // TimeBasedReply operations
        if (entityType === 'timeBasedReply') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.timeBasedReplies.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.timeBasedReplies.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.timeBasedReplies.delete(payload.id);
          }

          if (operationType === 'bulkUpsert' && payload?.replies) {
            return () => remoteDataProvider.timeBasedReplies.bulkUpsert(payload.replies);
          }
        }



        // Action operations
        if (entityType === 'action') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.actions.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.actions.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.actions.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.actions) {
            return () => remoteDataProvider.actions.bulkUpsert(payload.actions);
          }
        }



        // ChatMessage operations
        if (entityType === 'chatMessage') {
          if (operationType === 'syncToCloud' && payload) {
            return () => remoteDataProvider.chatMessages.syncToCloud(payload);
          }
        }

        // Media operations
        if (entityType === 'media') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.media.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.media.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.media.delete(payload.id);
          }
          if (operationType === 'incrementUsageCount' && payload?.id && payload?.usedCount !== undefined) {
            return () => remoteDataProvider.media.update(payload.id, { usedCount: payload.usedCount });
          }
          if (operationType === 'bulkUpsert' && payload?.media) {
            return () => remoteDataProvider.media.bulkUpsert(payload.media);
          }
        }

        // Media Tags operations
        if (entityType === 'mediaTag') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.mediaTags.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.mediaTags.update(payload.id, payload.payload);
          }
          if (operationType === 'upsert' && payload?.id && payload?.finalTag) {
            return () => remoteDataProvider.mediaTags.upsert(payload.id, payload.finalTag);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.mediaTags.delete(payload.id);
          }
          if (operationType === 'incrementUsage' && payload?.id && payload?.usageCount !== undefined) {
            return () => remoteDataProvider.mediaTags.update(payload.id, { usageCount: payload.usageCount });
          }
          if (operationType === 'bulkUpsert' && payload?.tags) {
            return () => remoteDataProvider.mediaTags.bulkUpsert(payload.tags);
          }
        }

        // Custom Tags operations
        if (entityType === 'customTag') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.customTags.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.customTags.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.customTags.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.tags) {
            return () => remoteDataProvider.customTags.bulkUpsert(payload.tags);
          }
        }

        // AI Analysis Reports operations
        if (entityType === 'aiAnalysisReport') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.aiAnalysisReports.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.aiAnalysisReports.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.aiAnalysisReports.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.reports) {
            return () => remoteDataProvider.aiAnalysisReports.bulkUpsert(payload.reports);
          }
        }

        // AI Prompts operations
        if (entityType === 'aiPrompt') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.aiPrompts.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.aiPrompts.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.aiPrompts.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.prompts) {
            return () => remoteDataProvider.aiPrompts.bulkUpsert(payload.prompts);
          }
        }

        // Call Logs operations
        if (entityType === 'callLogs') {
          if (operationType === 'bulkUpsert' && payload?.logs) {
            return () => remoteDataProvider.callLogs.bulkUpsert(payload.logs);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.callLogs.delete(payload.id);
          }
        }

        // Plugin operations
        if (entityType === 'plugin') {
          if (operationType === 'create' && payload) {
            return () => remoteDataProvider.plugins.create(payload);
          }
          if (operationType === 'update' && payload?.id && payload?.payload) {
            return () => remoteDataProvider.plugins.update(payload.id, payload.payload);
          }
          if (operationType === 'delete' && payload?.id) {
            return () => remoteDataProvider.plugins.delete(payload.id);
          }
          if (operationType === 'bulkUpsert' && payload?.plugins) {
            return () => remoteDataProvider.plugins.bulkUpsert(payload.plugins);
          }
        }

        // 无法重建的操作
        debugLogger.warn(`AppStartupManager: Cannot rebuild operation ${operationType} ${entityType}`, item);
        return null;
      });

      debugLogger.log('AppStartupManager: Sync queue rebuilt successfully');
    } catch (error) {
      debugLogger.error('AppStartupManager: Failed to rebuild sync queue:', error);
    }
  }

  /**
   * 清理资源
   */
  cleanup(): void {
    this.stopPublicConfigSync();
    chatListSyncManager.stopInterval();
    this.cleanupStartupListeners();
    authService.cleanup();
    networkManager.cleanup();
    workflowSchedulerService.stop();
    debugLogger.log('AppStartupManager: Cleanup completed');
  }
}

// 导出单例实例
export const appStartupManager = new AppStartupManager();
export type { AppStartupState, StartupOptions };
