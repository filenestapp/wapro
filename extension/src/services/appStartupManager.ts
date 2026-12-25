import { StaleSignInError, authService } from './authService';
import { rereadPlan } from './billingService';
import { getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { setNetworkStatus, setSyncEnabled, getSyncStatus } from './dataProvider';
import { apiClient, type APIError } from './apiClient';
import { isDispatching } from './bulkDispatchSession';
import { syncQueue } from './dataProviders/syncQueue';
import { localDataProvider } from './dataProviders/localProvider';
import { contactSyncManager } from './sync/contactSyncManager';
import { messageSyncManager } from './sync/messageSyncManager';
import { todoSyncManager } from './sync/todoSyncManager';
import { knowledgeSyncManager } from './sync/knowledgeSyncManager';
import { campaignSyncManager } from './sync/campaignSyncManager';
import { timeBasedReplySyncManager } from './sync/timeBasedReplySyncManager';
import { actionSyncManager } from './sync/actionSyncManager';
import { websocketService } from './websocketService';
import { SIGN_IN_LOST_EVENT, getOpenNumber, readSession } from './auth/sessionStore';
import { networkManager } from './networkManager';
import whatsappService from './whatsapp';
import { customTagSyncManager } from './sync/customTagSyncManager';
import { aiPromptSyncManager } from './sync/aiPromptSyncManager';
import { aiAnalysisReportSyncManager } from './sync/aiAnalysisReportSyncManager';
import { mediaSyncManager } from './sync/mediaSyncManager';
import { isCloudSyncEnabled, isCloudSyncTurnedOn } from './syncTimeManager';
import { chatListSyncManager } from './sync/chatListSyncManager';
import { callLogSyncManager } from './sync/callLogSyncManager';
import { pluginSyncManager } from './sync/pluginSyncManager';
import workflowSchedulerService from './workflowSchedulerService';
import { currentAccount, watchAccount } from './currentAccount';
import { rememberAccount } from './lastAccount';
import { applyShared, applySharedKnowledge, withOwnIds, sharedFlows, sharedPlugins, sharedTemplates } from './sync/sharedContent';
import { readGiven, writeGiven } from './sync/sharedNotes';
import { applyPublicTodo, newContent } from './sync/publicTodos';
import { askForSeat, isTemporaryBindFailure, openSignIn, seatQuestion, seatRefusalKey, type SeatQuestion } from './auth/seatRefusal';
import { syncUserSettings as synchronizeUserSettings } from './sync/settingsSyncManager';
import type { ExtensionPermissionSet } from '../config/extensionPermissions';
import type { WAContact } from '../types/whatsapp';

const PUBLIC_CONFIG_SYNC_INTERVAL_MS = 10 * 60 * 1000;

interface PendingSeat {
  externalId: string;
  locale?: string;
  generation: number;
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
  /** Whether the content shared by the workspace was read. Only set after a sync that ran. */
  sharedContentRead?: boolean;
}

/** The shared content was read. The detail tells whether something was stored: `{ changed: boolean }`. */
export const SHARED_CONTENT_EVENT = 'sync:shared-content';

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
  // The session (see authService.getSessionGeneration) whose person is asked about a further seat.
  private askedGeneration?: number;
  private monitoring = false;
  private connecting?: ReturnType<typeof setTimeout>;
  private stopNetworkRecovery?: () => void;
  // The start is choosing the account. Who else changes it meanwhile leaves going online to the start.
  private choosingAccount = false;
  private givingUp?: Promise<void>;
  private startupGeneration = 0;
  private publicConfigSyncInterval: NodeJS.Timeout | null = null;
  private publicConfigSync: { forced: boolean; read: Promise<boolean> } | null = null;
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
      this.choosingAccount = true;
      try {
        await this.handleAuthentication(currentUser, locale);
        await this.givingUp;
      } finally {
        if (startup === this.startupGeneration) this.choosingAccount = false;
      }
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

  private async handleAuthentication(currentUser: any, locale?: string, retry?: PendingSeat, restored = false): Promise<void> {
    const startup = this.startupGeneration;
    const current = () => startup === this.startupGeneration && !this.sessionChangedSinceStartup;
    try {
      debugLogger.log('AppStartupManager: Attempting authentication...');
      if (retry || restored || authService.restoreSession(currentUser.id, true)) {
        const generation = authService.getSessionGeneration();
        try {
          const boundResult = await authService.bindWhatsApp(currentUser, locale, {
            resume: Boolean(retry),
            startupManaged: true,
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
            // Another tab has saved another account for the number: the next try goes on with that one.
            if (current() && generation === authService.getSessionGeneration() && !authService.isStillSaved()) {
              this.updateState({ authStatus: 'offline', networkStatus: 'offline' });
            }
            return;
          }
          if (isTemporaryBindFailure(bindError)) {
            authService.keepSessionOffline(currentUser.id);
            this.pendingSeat = retry ?? { externalId: currentUser.id, locale, generation };
            this.updateState({ authStatus: 'offline', networkStatus: 'offline' });
            return;
          }
          this.pendingSeat = undefined;
          const question = seatQuestion(bindError, currentUser);
          if (question) {
            this.waitForSeat(question);
            return;
          }
          const noticeKey = seatRefusalKey(bindError);
          const params = { account: authService.getAccountName() };
          if (authService.returnToFormerSession()) {
            // Only the new sign-in was refused. The one before it still works with this number.
            // The upgrade dialog has closed together with the new one, so a text says it.
            openSignIn(noticeKey ?? (bindError?.code === 'SEAT_LIMIT_REACHED' ? 'authNoFreeSeat' : 'authSignInAgain'), params);
            await this.handleAuthentication(currentUser, locale, undefined, true);
            // A full workspace of the former one leaves it saved but not in use.
            const formerIsFull = !authService.isAuthenticated() && readSession(currentUser.id) !== null;
            if (current() && bindError?.code === 'SEAT_LIMIT_REACHED' && formerIsFull) openSignIn('authSeatsFull', params);
            return;
          }
          if (bindError?.code === 'SEAT_LIMIT_REACHED') {
            debugLogger.warn('AppStartupManager: WhatsApp seat limit reached during session restore');
          } else {
            debugLogger.warn('AppStartupManager: Stored session bind failed, falling back to identify:', bindError);
            authService.logout({ startupManaged: true, refused: true });
            if (noticeKey || restored) openSignIn(noticeKey ?? 'authSignInAgain', params);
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
    if (isAuthenticated) await rememberAccount();
    const cloudSyncEnabled = isAuthenticated && (await isCloudSyncTurnedOn());
    // Refresh subscription snapshot & 24h entitlement lease. Sync waits a few seconds for it,
    // because the plan may have ended since the last run.
    const planRefresh = rereadPlan();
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

    // Going online again goes on with the listeners of the first time.
    if (!this.monitoring) {
      this.monitoring = true;
      // 启动权限定时更新 - Always enabled for auth and permission checks
      if (this.options.enablePermissionsUpdate !== false) {
        this.startPermissionsMonitoring();
      }

      // 启动网络状态监控
      this.startNetworkMonitoring();
    }

    // Start workflow scheduler
    if (this.options.enableSync !== false) {
      await workflowSchedulerService.start();
      debugLogger.log('AppStartupManager: Workflow scheduler started');
    }
  }

  /** Stays local until the person has answered. The dialog binds the number, and the work goes on, or signs out. */
  waitForSeat(question: SeatQuestion): void {
    clearTimeout(this.connecting);
    this.askedGeneration = authService.getSessionGeneration();
    authService.keepSessionOffline(question.externalId);
    authService.stopPermissionsUpdate();
    websocketService.disconnect();
    this.updateState({ authStatus: 'offline', networkStatus: 'online' });
    this.stopSync();
    askForSeat(question);
  }

  /**
   * Connects a sign-in of this panel to the number later, when the dialog could not. Tries every 30 seconds until there
   * is an answer, another session or a new start of the panel.
   */
  keepConnecting(): void {
    clearTimeout(this.connecting);
    const startup = this.startupGeneration;
    const generation = authService.getSessionGeneration();
    const sameSession = () => startup === this.startupGeneration && this.isCurrentSession(generation);
    // The start tries by itself while it has a pending seat.
    const waits = () => sameSession() && authService.isWaitingForNumber() && !this.pendingSeat;
    // Connecting starts a new session, which would end what is being sent.
    const mayConnect = () => waits() && !isDispatching();
    if (!waits()) return;
    this.connecting = setTimeout(async () => {
      const number = getOpenNumber();
      const found = await whatsappService.getCurrentUser(true).catch(() => null);
      if (number && mayConnect()) {
        // The name and the picture may come later.
        const user = (found && found.id === number ? found : { id: number }) as WAContact;
        try {
          await authService.bindWhatsApp(user, undefined, { isCurrent: mayConnect, background: true });
        } catch (error) {
          if (!sameSession()) return;
          // Every answer would interrupt what was started meanwhile. The next try gets it again.
          if (isDispatching()) return this.keepConnecting();
          if (error instanceof StaleSignInError) {
            // Another tab ended it, before the browser has told this one.
            void this.giveUpSignIn(user);
            return;
          }
          const question = seatQuestion(error, user);
          if (question) {
            this.waitForSeat(question);
            return;
          }
          if (!isTemporaryBindFailure(error)) this.explainRefusal(error as APIError, user);
        }
      }
      if (sameSession()) this.keepConnecting();
    }, 30_000);
  }

  private explainRefusal(error: APIError, user: WAContact): void {
    // The email dialog opens by itself.
    if (error.code === 'EMAIL_VERIFICATION_REQUIRED') return;
    if (error.code === 'SEAT_LIMIT_REACHED') {
      error.dispatchErrorEvent({ includeApiError: false });
      return;
    }
    const noticeKey = seatRefusalKey(error);
    if (noticeKey || error.status === 401 || error.status === 403) {
      // As at the start: this account cannot be used with the open number, or its sign-in is over.
      openSignIn(noticeKey ?? 'authSignInAgain', { account: authService.getAccountName() });
      void this.giveUpSignIn(user);
    } else {
      // The server may also answer like this to an error of its own, so the person stays signed in.
      error.dispatchErrorEvent();
    }
  }

  /**
   * The person or the server said no to a new sign-in, or another tab ended it: the former account of the number goes
   * on as after a start, also in a panel where somebody signed in meanwhile. Without one the panel is signed out.
   */
  giveUpSignIn(currentUser: { id: string }, locale?: string): Promise<void> {
    const run = this.returnToFormerAccount(currentUser, locale)
      .catch(error => debugLogger.warn('AppStartupManager: Going back to the former account failed:', error));
    this.givingUp = run;
    return run;
  }

  private async returnToFormerAccount(currentUser: { id: string }, locale?: string): Promise<void> {
    if (!authService.returnToFormerSession()) {
      authService.logout({ refused: true });
      // A start that was still connecting it goes on as a visitor.
      this.updateState({ authStatus: 'offline' });
      return;
    }
    const startup = this.startupGeneration;
    // It may be connecting right now, and belongs to the sign-in that has ended.
    this.stopNetworkRecovery?.();
    this.askedGeneration = undefined;
    this.pendingSeat = undefined;
    this.sessionChangedSinceStartup = false;
    this.updateState({ authStatus: 'offline' });
    this.stopSync();
    await this.handleAuthentication(currentUser, locale, undefined, true);
    if (this.choosingAccount || startup !== this.startupGeneration) return;
    if (this.state.authStatus === 'offline') this.startNetworkRecoveryMonitoring();
    else if (this.state.authStatus === 'online') await this.continueOnline();
  }

  isWaitingForSeat(): boolean {
    return this.askedGeneration !== undefined && this.askedGeneration === authService.getSessionGeneration();
  }

  // What the start left out until the account is connected to the number.
  private async continueOnline(stopped: () => boolean = () => false): Promise<void> {
    const startup = this.startupGeneration;
    const generation = authService.getSessionGeneration();
    await this.rebuildSyncQueue();
    // It counted the wait as an outage, and would be asked again only within a minute.
    await networkManager.checkNetworkStatus();
    if (startup === this.startupGeneration && !stopped() && !this.sessionChangedSinceStartup && this.isCurrentSession(generation)) {
      await this.handleOnlineInitialization();
    }
  }

  private stopSync(): void {
    setNetworkStatus(false);
    setSyncEnabled(false);
    this.stopPublicConfigSync();
    chatListSyncManager.stopInterval();
    callLogSyncManager.setDeviceLogFetcher(null);
    callLogSyncManager.stopInterval();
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
      const asked = this.askedGeneration !== undefined;
      this.askedGeneration = undefined;
      if (asked && !this.sessionChangedSinceStartup && authService.isAuthenticated() && authService.isNumberConfirmed()) {
        // The person said yes: the start goes on with the same account.
        this.updateState({ authStatus: 'online', networkStatus: 'online' });
        void this.continueOnline().catch(error => debugLogger.warn('AppStartupManager: Going online failed:', error));
        return;
      }
      this.pendingSeat = undefined;
      // From now on this panel's sync state belongs to a session that is gone: no recovery path
      // may start sync again before the panel restarts.
      this.sessionChangedSinceStartup = true;
      void rememberAccount();
      if (!(event as CustomEvent).detail?.isAuthenticated && this.state.authStatus === 'online') {
        this.updateState({ authStatus: 'offline' });
        this.stopSync();
      }
    };
    this.addStartupWindowListener('auth:session-changed', onSessionChanged);
    this.addStartupWindowListener(SIGN_IN_LOST_EVENT, () => {
      const number = getOpenNumber();
      if (number) void this.giveUpSignIn({ id: number });
    });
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
    this.stopSync();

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
    this.askedGeneration = undefined;
    this.monitoring = false;
    clearTimeout(this.connecting);
    while (this.startupCleanupTasks.length > 0) {
      const cleanup = this.startupCleanupTasks.pop();
      cleanup?.();
    }
  }

  // Returns whether the shared content was read. A call during another one waits for that one, but
  // with force it is always applied, also when it did not change since the last time.
  private async syncPublicConfig(force = false): Promise<boolean> {
    while (this.publicConfigSync) {
      const { forced, read } = this.publicConfigSync;
      if (forced || !force) return read;
      await read;
    }
    const read = this.readPublicConfig(force).finally(() => { this.publicConfigSync = null; });
    this.publicConfigSync = { forced: force, read };
    return read;
  }

  private async readPublicConfig(force: boolean): Promise<boolean> {
    if (this.state.authStatus !== 'online' || this.state.networkStatus !== 'online' || !authService.isNumberConfirmed()) {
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

    const sameAccount = watchAccount();
    const isCurrent = () => sameAccount() && authService.isNumberConfirmed();
    const storageKey = this.getPublicConfigStorageKey();
    const notify = (changed: boolean) => window.dispatchEvent(new CustomEvent(SHARED_CONTENT_EVENT, { detail: { changed } }));
    try {
      const response = await apiClient.request<PublicConfigSyncPayload>(
        '/user/sync/public-config',
        { skipWebSocket: true, suppressErrorToast: true }
      );

      if (!isCurrent()) return false;

      const config = response.data;
      if (!config?.enabled) {
        debugLogger.log('AppStartupManager: Public config disabled or not applicable');
        notify(false);
        return true;
      }

      const updatedAt = config.updatedAt || '';
      const lastUpdatedAt = localStorage.getItem(storageKey) || '';
      if (!force && updatedAt && updatedAt === lastUpdatedAt) {
        debugLogger.log('AppStartupManager: Public config already up to date');
        notify(false);
        return true;
      }

      await this.applyPublicConfig(config, isCurrent);
      if (updatedAt) {
        localStorage.setItem(storageKey, updatedAt);
      }
      notify(true);

      debugLogger.log('AppStartupManager: Public config synced successfully');
      return true;
    } catch (error) {
      debugLogger.warn('AppStartupManager: Public config sync failed:', error);
      return false;
    }
  }

  private async applyPublicConfig(config: PublicConfigSyncPayload, isCurrent: () => boolean): Promise<void> {
    const messageTemplates = withOwnIds(this.normalizeMessageTemplates(this.toArray(config.messageTemplates)), item => item.template);
    const knowledgeBase = this.normalizeKnowledgeBase(this.toArray(config.knowledgeBase));
    const tasks = withOwnIds(this.normalizeTasks(this.toArray(config.tasks)), item => item.title);
    const flows = withOwnIds(this.normalizeFlows(this.toArray(config.flows)), item => item.name);
    const plugins = withOwnIds(this.normalizePlugins(this.toArray(config.plugins)), item => item.name);

    const steps = [
      () => this.upsertMessageTemplates(messageTemplates),
      () => this.upsertKnowledgeBase(knowledgeBase),
      () => this.upsertTasks(tasks, config.updatedAt),
      // Adds the built-in Flows first when there are none.
      async () => { if (flows.length > 0) await localDataProvider.actions.list(); },
      () => this.upsertFlows(flows),
      () => this.upsertPlugins(plugins),
    ];
    for (const step of steps) {
      if (!isCurrent()) throw new Error('The workspace or account changed while the shared content was applied');
      await step();
    }
    if (!isCurrent()) throw new Error('The workspace or account changed while the shared content was applied');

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
      .filter(item => item && String(item.title ?? '').trim())
      .map(item => ({
        id: item.id || item.todoId,
        // As the cloud stores it, or it would differ at every start.
        title: String(item.title).trim(),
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
      .filter(item => item && (item.id || item.pluginId || item.name) && item.actionId)
      .map(item => ({
        id: item.id || item.pluginId || item.name,
        name: item.name || item.pluginId || 'Untitled plugin',
        icon: item.icon || 'Puzzle',
        actionId: item.actionId,
        syncActionId: item.syncActionId,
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
    await applyShared(sharedTemplates, items, item => localDataProvider.messages.create(item), () => messageSyncManager.syncAll());
  }

  private async upsertKnowledgeBase(items: any[]): Promise<void> {
    const result = await applySharedKnowledge(items, () => knowledgeSyncManager.syncAll());
    debugLogger.log('AppStartupManager: Public knowledge configuration applied by title', result);
  }

  private async upsertTasks(items: any[], sharedAt = ''): Promise<void> {
    const database = getCurrentDatabase();
    const account = currentAccount();
    const { given } = await readGiven('todos');
    // What the user deleted stays deleted, until it is removed from the shared configuration and shared again.
    const isDeleted = async (item: any) => given[item.id] === 'given' && !(await database.todos.get(item.id));
    const isNew = async (item: any) => {
      const existing = await database.todos.get(item.id);
      return existing ? !!newContent(item, existing) : given[item.id] !== 'given';
    };

    const isCurrent = watchAccount();
    if ((await Promise.all(items.map(isNew))).some(Boolean)) {
      // First take over what the user did on other devices. This waits a few seconds at most, and without an
      // answer the next sync keeps the state of the cloud (see publicTodos.ts).
      await todoSyncManager.isUpToDate();
      const sharedAgainAt = Date.parse(sharedAt) || Date.now();
      for (const item of items) {
        if (!isCurrent()) throw new Error('The workspace or account changed while the shared to-dos were applied');
        if (!(await isDeleted(item))) await applyPublicTodo(item, given[item.id] === 'removed' ? sharedAgainAt : undefined);
      }
    }
    await writeGiven(database, account, 'todos', {
      ...Object.fromEntries(Object.keys(given).map(id => [id, 'removed'])),
      ...Object.fromEntries(items.map(item => [item.id, 'given'])),
    });
  }

  private async upsertFlows(items: any[]): Promise<void> {
    await applyShared(sharedFlows, items, item => localDataProvider.actions.create(item), () => actionSyncManager.syncAll());
  }

  private async upsertPlugins(items: any[]): Promise<void> {
    await applyShared(sharedPlugins, items, item => localDataProvider.plugins.create(item), () => pluginSyncManager.syncAll());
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
        // (not after a sign-in/out in this panel: sync starts again only after a restart;
        // nor while the person is asked: the answer decides)
        if (this.state.authStatus === 'offline' && !this.sessionChangedSinceStartup && !this.isWaitingForSeat()) {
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
    this.stopNetworkRecovery?.();
    let running = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => !stopped && !this.sessionChangedSinceStartup && !this.isWaitingForSeat() && this.state.authStatus === 'offline';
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
        if (pending && !this.pendingSeat && this.state.authStatus === 'offline' && authService.isAuthenticated() && authService.isStillSaved()) {
          stopped = true;
        }
        if (stopped || this.sessionChangedSinceStartup || this.state.authStatus !== 'online') return;
        await this.continueOnline(() => stopped);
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
    this.stopNetworkRecovery = () => {
      stopped = true;
      clearTimeout(timer);
    };
    this.startupCleanupTasks.push(this.stopNetworkRecovery);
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
      // Cloud Sync may have been off at startup, then nothing has read the shared content yet.
      const sharedContentRead = await this.syncPublicConfig(true);
      if (!this.isCurrentSession(generation)) {
        return this.buildSyncResult(false, result?.modules ?? [], true);
      }
      this.startPublicConfigSync();
      return { ...result, sharedContentRead };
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
      // The former account may be connecting just now. If that fails, it is tried again by itself.
      await this.givingUp;
      const goesOnAlready = this.state.authStatus !== 'offline' || this.sessionChangedSinceStartup || this.isWaitingForSeat() || this.pendingSeat;
      if (currentUser && !goesOnAlready) {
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

    // The plan may have ended since the last run. Ask before anything is sent, but do
    // not hold up startup when the answer is slow.
    const generation = authService.getSessionGeneration();
    await rereadPlan();
    if (!this.isCurrentSession(generation)) return;

    try {
      await syncQueue.rebuildOperationsFromDatabase();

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
