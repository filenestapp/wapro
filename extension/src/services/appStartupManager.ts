import { ACCESS_EVENT, getConnection, getCover, isLeaving, isUndecided, mayUseCloud, setConnection, startTimer } from './access';
import { readOwner } from './accountDatabase';
import { switchAccount } from './accountSwitch';
import { StaleSignInError, authService } from './authService';
import { rereadPlan } from './billingService';
import { getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { setNetworkStatus, setSyncEnabled, getSyncStatus } from './dataProvider';
import { apiClient } from './apiClient';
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
import { ACCOUNT_REPLACED_EVENT, SIGN_IN_LOST_EVENT, getOpenNumber } from './auth/sessionStore';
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
import { tagLinks } from './tagLinks';
import { currentAccount, watchAccount } from './currentAccount';
import { noteLeft } from './missedCampaigns';
import { applyShared, applySharedKnowledge, withOwnIds, sharedFlows, sharedPlugins, sharedTemplates } from './sync/sharedContent';
import { readGiven, writeGiven } from './sync/sharedNotes';
import { applyPublicTodo, newContent } from './sync/publicTodos';
import { askForSeat, bindResult, openSignIn, seatQuestion, type SeatQuestion } from './auth/seatRefusal';
import { CHOICES_WAIT_MS, forgetChoices, noteChoicesFailed } from '../utils/groupSync';
import { syncUserSettings as synchronizeUserSettings } from './sync/settingsSyncManager';
import type { ExtensionPermissionSet } from '../config/extensionPermissions';
import type { WAContact } from '../types/whatsapp';

/** What tags need before they are compared with WhatsApp. */
const TAG_MODULES: SyncModuleKey[] = ['contacts', 'customTags', 'settings'];
const PUBLIC_CONFIG_SYNC_INTERVAL_MS = 10 * 60 * 1000;

// The pauses between the tries to reach the server.
const FIRST_RETRY_MS = 30_000;
const LAST_RETRY_MS = 5 * 60_000;

/** How a try to connect the account to the number ended. `replaced`: something newer decides. */
type ConnectAnswer = 'connected' | 'waiting' | 'asked' | 'covered' | 'ended' | 'replaced';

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
  // What the person is asked about a further seat, see isWaitingForSeat.
  private question?: SeatQuestion;
  private monitoring = false;
  // The next try to connect the account, how many there were, and those that wait for the answer.
  private retry?: ReturnType<typeof setTimeout>;
  private retries = 0;
  private connecting = 0;
  private trying?: Promise<void>;
  private visitorRetry?: ReturnType<typeof setTimeout>;
  private recovering = false;
  // The account that this panel has synced for.
  private syncedAccount?: string;
  // The start is choosing the account. Who else changes it meanwhile leaves going online to the start.
  private choosingAccount = false;
  private givingUp?: Promise<void>;
  private startupGeneration = 0;
  private publicConfigSyncInterval: NodeJS.Timeout | null = null;
  private publicConfigSync: { forced: boolean; read: Promise<boolean> } | null = null;
  private startupCleanupTasks: Array<() => void> = [];
  private lastSyncResult: ManualSyncResult | null = null;
  /** Whether this session has read the contacts, tags and settings from the cloud. */
  private isTagAccount: (() => boolean) | null = null;

  /**
   * 初始化App - 主启动流程
   */
  async initialize(currentUser: any, locale?: string, options: StartupOptions = {}): Promise<void> {
    this.cleanupStartupListeners();
    const startup = this.startupGeneration;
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
        this.syncedAccount = authService.isAuthenticated() ? currentAccount() : undefined;
        await this.rebuildSyncQueue();
        if (startup !== this.startupGeneration) return;
        if (this.isCurrentSession(generation) && mayUseCloud()) await this.handleOnlineInitialization();
        else this.forgetSkippedSync();
      } else {
        // Stay local until the commercial session has been validated.
        await this.handleOfflineInitialization();
      }
      // Also if somebody signed out meanwhile and the rest was left out.
      if (startup === this.startupGeneration && options.enableSync !== false) this.startTagLinks();

      if (startup !== this.startupGeneration) return;
      // Local startup is complete even if the API is unavailable.
      this.updateState({ isInitialized: true });
      for (const type of ['online', 'auth:network-recovered', 'network:recovered']) {
        this.addStartupWindowListener(type, () => void this.recover());
      }
      this.watchForRecovery();
      // Somebody signed in or out while the panel was starting.
      this.followSession();

      debugLogger.log('AppStartupManager: Initialization completed');

    } catch (error) {
      debugLogger.error('AppStartupManager: Initialization failed:', error);
      throw error;
    }
  }

  /** Chooses the account of the start: the saved one, else a visitor. `restored`: it is loaded already. */
  private async handleAuthentication(currentUser: any, locale?: string, restored = false): Promise<void> {
    const startup = this.startupGeneration;
    const current = () => startup === this.startupGeneration;
    try {
      debugLogger.log('AppStartupManager: Attempting authentication...');
      // Another tab may have connected the first account since the database was opened.
      if (!restored) await readOwner();
      if (!current()) return;
      if (restored || authService.restoreSession(currentUser.id, true)) {
        const account = authService.getAccountName();
        const answer = await this.connect(currentUser, locale, { startupManaged: true, isCurrent: current });
        if (!current() || answer !== 'ended') return;
        if (authService.returnToFormerSession()) {
          // Only the new sign-in is over. The one before it still belongs to this number.
          openSignIn('authSignInAgain', { account });
          await this.handleAuthentication(currentUser, locale, true);
          return;
        }
        authService.logout({ startupManaged: true, refused: true });
        if (restored) openSignIn('authSignInAgain', { account });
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
   * One try to connect the signed-in account to the number, the same for the start, a later try and an ended token.
   * `ended` leaves it to the caller what comes instead of the sign-in, everything else is done here.
   */
  private async connect(user: WAContact, locale: string | undefined, options: { startupManaged?: boolean; isCurrent?: () => boolean } = {}): Promise<ConnectAnswer> {
    const generation = authService.getSessionGeneration();
    const isCurrent = options.isCurrent ?? (() => true);
    this.connecting += 1;
    try {
      await authService.bindWhatsApp(user, locale, { ...options, isCurrent });
      if (isLeaving()) {
        void switchAccount();
        return 'replaced';
      }
      this.retries = 0;
      this.updateState({ authStatus: 'online', networkStatus: 'online' });
      debugLogger.log('AppStartupManager: The account is connected to the number');
      return 'connected';
    } catch (error) {
      // A newer sign-in or start decides, or something is being sent, which every answer would interrupt.
      if (generation !== authService.getSessionGeneration() || !isCurrent()) return 'replaced';
      if (error instanceof StaleSignInError) {
        // Another tab ended or replaced it, maybe before the browser has told this one.
        void this.giveUpSignIn(user, locale);
        return 'replaced';
      }
      const answer = bindResult(error);
      debugLogger.warn(`AppStartupManager: The account is not connected to the number (${answer}):`, error);
      if (answer === 'ended') return 'ended';
      if (answer === 'asked') {
        this.waitForSeat(seatQuestion(error, user)!);
        return 'asked';
      }
      if (answer === 'temporary') authService.keepSessionOffline(user.id);
      this.updateState({ authStatus: 'offline', networkStatus: answer === 'temporary' ? 'offline' : 'online' });
      return answer === 'temporary' ? 'waiting' : 'covered';
    } finally {
      this.connecting -= 1;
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
    // Refresh subscription snapshot & 24h entitlement lease. Sync waits a few seconds for it,
    // because the plan may have ended since the last run.
    const planRefresh = rereadPlan();
    if (cloudSyncEnabled) await planRefresh;
    if (generation !== authService.getSessionGeneration()) return;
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
      this.startTagLinks();
    }
  }

  /** Also after a start without a connection: it waits by itself until the cloud can be read. */
  private startTagLinks(): void {
    tagLinks.start({
      isRead: async () => (await isCloudSyncEnabled() ? Boolean(this.isTagAccount?.()) || this.readTags() : !isUndecided()),
      read: async () => (await isCloudSyncEnabled() ? this.readTags() : !isUndecided()),
    });
  }

  /**
   * Stays local until the person has answered. The dialog binds the number, and the work goes on, or signs out.
   * `shown`: the dialog shows the question already.
   */
  waitForSeat(question: SeatQuestion, shown = false): void {
    clearTimeout(this.retry);
    this.question = question;
    setConnection('asked');
    authService.keepSessionOffline(question.externalId);
    authService.stopPermissionsUpdate();
    websocketService.disconnect();
    this.updateState({ authStatus: 'offline', networkStatus: 'online' });
    this.stopSync();
    if (!shown) askForSeat(question);
  }

  /** Opens the question again that was closed without an answer. */
  askAgain(): void {
    if (this.question && this.isWaitingForSeat()) askForSeat(this.question);
  }

  isWaitingForSeat(): boolean {
    return authService.isAuthenticated() && getConnection() === 'asked';
  }

  /** Tries again later until the account is connected: after 30 seconds, then after longer pauses up to 5 minutes. */
  keepConnecting(): void {
    clearTimeout(this.retry);
    if (!this.waitsForConnection() || (getCover() && getCover() !== 'CONNECTING')) return;
    this.retry = setTimeout(() => {
      this.retries += 1;
      void this.tryToConnect();
    }, Math.min(FIRST_RETRY_MS * 2 ** this.retries, LAST_RETRY_MS));
  }

  // The person decides about the question, and the start tries by itself.
  private waitsForConnection(): boolean {
    return authService.isAuthenticated() && authService.isWaitingForNumber() && !this.isWaitingForSeat() && !this.choosingAccount && !isLeaving();
  }

  /** Tries now: by the timer, because the network is back, or because the person asked for it. */
  tryToConnect(): Promise<void> {
    this.trying ??= this.connectOnce()
      .catch(error => debugLogger.warn('AppStartupManager: Connecting failed:', error))
      .finally(() => { this.trying = undefined; });
    return this.trying;
  }

  private async connectOnce(): Promise<void> {
    clearTimeout(this.retry);
    const startup = this.startupGeneration;
    const generation = authService.getSessionGeneration();
    const sameSession = () => startup === this.startupGeneration && this.isCurrentSession(generation);
    // Connecting starts a new session, which would end what is being sent. A cover has stopped it already.
    const covered = getCover() !== null;
    const isSending = () => isDispatching() && !covered;
    const mayConnect = () => sameSession() && this.waitsForConnection() && !isSending();
    const { question } = this;
    // The question of the dialog decides as well when it comes first.
    const mayAnswer = () => sameSession() && !this.choosingAccount && !isSending() && this.question === question;
    if (isSending()) this.retries = 0;
    const number = getOpenNumber();
    if (number && mayConnect() && !this.connecting) {
      // The name and the picture may come later. Another number in WhatsApp is not the one of this panel.
      const found = await whatsappService.getCurrentUser(true).catch(() => null);
      if (mayConnect() && (!found?.id || found.id === number)) {
        const user = (found ?? { id: number }) as WAContact;
        const answer = await this.connect(user, undefined, { startupManaged: true, isCurrent: mayAnswer });
        if (startup !== this.startupGeneration) return;
        if (answer === 'connected') return this.goOnline();
        if (answer === 'ended') {
          await this.endSignIn(user);
          // Without a former account the panel goes on as after a start: as a visitor.
          if (startup === this.startupGeneration && !authService.isAuthenticated()) await this.recover();
          return;
        }
      }
    }
    if (sameSession()) this.keepConnecting();
  }

  // The person has to sign in again. The former account of the number goes on meanwhile.
  private endSignIn(user: { id: string }, locale?: string): Promise<void> {
    openSignIn('authSignInAgain', { account: authService.getAccountName() });
    return this.giveUpSignIn(user, locale);
  }

  /** The server has refused the token of a request. Returns whether the request can be sent again. */
  async renewSignIn(user: WAContact, locale?: string): Promise<boolean> {
    // The answer of the person decides, not another try.
    if (this.isWaitingForSeat() || getCover()) return false;
    const answer = await this.connect(user, locale);
    if (answer === 'ended') void this.endSignIn(user, locale);
    if (answer === 'waiting') {
      this.stopSync();
      this.keepConnecting();
    }
    return answer === 'connected';
  }

  /**
   * The person or the server said no to a new sign-in, or another tab ended or replaced it: the account that is saved
   * for the number goes on as after a start, also in a panel where somebody signed in meanwhile. Without one the panel
   * is signed out.
   */
  giveUpSignIn(currentUser: { id: string }, locale?: string): Promise<void> {
    const run = this.returnToFormerAccount(currentUser, locale)
      .catch(error => debugLogger.warn('AppStartupManager: Going back to the former account failed:', error));
    this.givingUp = run;
    return run;
  }

  private async returnToFormerAccount(currentUser: { id: string }, locale?: string): Promise<void> {
    clearTimeout(this.retry);
    this.retries = 0;
    if (authService.stopIfChangedElsewhere()) return;
    if (!authService.returnToFormerSession()) {
      authService.logout({ refused: true });
      // A start that was still connecting it goes on as a visitor.
      this.updateState({ authStatus: 'offline' });
      return;
    }
    const startup = this.startupGeneration;
    this.updateState({ authStatus: 'offline' });
    this.stopSync();
    await this.handleAuthentication(currentUser, locale, true);
    // The start goes on by itself.
    if (this.choosingAccount || startup !== this.startupGeneration) return;
    if (this.state.authStatus === 'online') await this.goOnline();
    else this.watchForRecovery();
  }

  /** What the start left out until the account is connected to the number. */
  private async goOnline(): Promise<void> {
    const startup = this.startupGeneration;
    const generation = authService.getSessionGeneration();
    this.updateState({ authStatus: 'online', networkStatus: 'online' });
    this.syncedAccount = currentAccount();
    await this.rebuildSyncQueue();
    // It counted the wait as an outage, and would be asked again only within a minute.
    await networkManager.checkNetworkStatus();
    if (startup !== this.startupGeneration) return;
    if (this.isCurrentSession(generation) && mayUseCloud()) return this.handleOnlineInitialization();
    this.forgetSkippedSync();
    this.followSession();
  }

  // The same account may be connected again meanwhile, and its sync has not started.
  private forgetSkippedSync(): void {
    if (this.syncedAccount === currentAccount()) this.syncedAccount = undefined;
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
   * Follows what the person does after the start. After a sign-out the sync stops at once. After a sign-in it starts as
   * soon as the account is connected to the number.
   */
  private watchSessionChanges(): void {
    if (typeof window === 'undefined') return;
    const onSessionChanged = (event: Event) => {
      // The start and the later tries go on by themselves.
      if (!this.state.isInitialized || (event as CustomEvent).detail?.startupManaged) return;
      this.retries = 0;
      clearTimeout(this.retry);
      this.followSession();
    };
    this.addStartupWindowListener('auth:session-changed', onSessionChanged);
    this.addStartupWindowListener(SIGN_IN_LOST_EVENT, () => {
      const number = getOpenNumber();
      if (number) void this.giveUpSignIn({ id: number });
    });
    this.addStartupWindowListener(ACCOUNT_REPLACED_EVENT, () => void switchAccount());
    let covered = getCover() !== null;
    this.addStartupWindowListener(ACCESS_EVENT, () => {
      if (covered === (getCover() !== null)) return;
      covered = !covered;
      if (!covered) return;
      void noteLeft();
      clearTimeout(this.retry);
      websocketService.disconnect();
      this.updateState({ authStatus: 'offline' });
      this.stopSync();
    });
  }

  private followSession(): void {
    if (this.followSignIn() || this.state.authStatus !== 'online') return;
    this.updateState({ authStatus: 'offline' });
    this.stopSync();
  }

  /** Goes online with the account that is connected to the number now. False without one. */
  private followSignIn(): boolean {
    if (!authService.isAuthenticated() || !mayUseCloud()) return false;
    // Only the token is new.
    if (this.state.authStatus === 'online' && this.syncedAccount === currentAccount()) return true;
    this.stopSync();
    void this.goOnline().catch(error => debugLogger.warn('AppStartupManager: Going online failed:', error));
    return true;
  }

  // Whether the given session (see authService.getSessionGeneration) is still the signed-in one.
  private isCurrentSession(generation: number): boolean {
    return authService.isAuthenticated() && authService.getSessionGeneration() === generation;
  }

  /**
   * 处理离线模式初始化
   */
  private async handleOfflineInitialization(): Promise<void> {
    debugLogger.log('AppStartupManager: Starting offline initialization...');

    // 禁用远程同步
    this.stopSync();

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

    this.publicConfigSyncInterval = startTimer('cloud', () => {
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
    this.question = undefined;
    this.syncedAccount = undefined;
    this.monitoring = false;
    this.retries = 0;
    clearTimeout(this.retry);
    clearTimeout(this.visitorRetry);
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

  /** Also when the first sync has failed. */
  private async readTags(): Promise<boolean> {
    const isAccountNow = watchAccount();
    // Reading the contacts can take long. The tags and links come last, or what was switched off meanwhile would go on.
    if ((await this.syncContacts()).status !== 'succeeded') return false;
    const outcomes = await Promise.all([this.syncCustomTags(), this.syncUserSettings()]);
    if (!outcomes.every(({ status }) => status === 'succeeded') || !isAccountNow()) return false;
    this.isTagAccount = isAccountNow;
    return true;
  }

  /**
   * 执行双向数据同步
   */
  private async performBidirectionalSync(generation?: number): Promise<ManualSyncResult> {
    const isAccountNow = watchAccount();
    this.isTagAccount = null;
    this.updateState({ syncStatus: 'syncing' });

    try {
      debugLogger.log('AppStartupManager: Starting bidirectional sync...');
      // The settings go first: they say which groups may be uploaded, with their last message or their chat.
      // Contacts and personal chats do not wait long for that.
      forgetChoices();
      let settingsOutcome: SyncModuleOutcome | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settings = this.syncUserSettings().then(outcome => (settingsOutcome = outcome));
      await Promise.race([settings, new Promise(resolve => { timer = setTimeout(resolve, CHOICES_WAIT_MS); })]);
      clearTimeout(timer);
      if (!settingsOutcome) noteChoicesFailed();
      // The session changed meanwhile: the other modules are not started for it.
      const stopped = (...outcomes: SyncModuleOutcome[]) => {
        if (generation === undefined || this.isCurrentSession(generation)) return null;
        this.updateState({ syncStatus: 'idle' });
        return (this.lastSyncResult = this.buildSyncResult(false, outcomes, true));
      };
      const stoppedEarly = stopped(...(settingsOutcome ? [settingsOutcome] : []));
      if (stoppedEarly) return stoppedEarly;
      const contactsOutcome = await this.syncContacts();
      const stoppedLater = stopped(contactsOutcome, ...(settingsOutcome ? [settingsOutcome] : []));
      if (stoppedLater) return stoppedLater;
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
      ];

      const settled = await Promise.allSettled(parallelModules.map((entry) => entry.run()));
      const outcomes: SyncModuleOutcome[] = [
        contactsOutcome,
        ...settled.map((entry, index): SyncModuleOutcome =>
          entry.status === 'fulfilled'
            ? entry.value
            : { module: parallelModules[index].module, status: 'failed' }
        ),
        await settings,
      ];

      if (generation !== undefined && !this.isCurrentSession(generation)) {
        this.updateState({ syncStatus: 'idle' });
        const result = this.buildSyncResult(false, outcomes, true);
        this.lastSyncResult = result;
        return result;
      }

      const result = this.buildSyncResult(true, outcomes);
      this.lastSyncResult = result;
      if (TAG_MODULES.every(module => result.succeededModules.includes(module))) this.isTagAccount = isAccountNow;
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
    // networkManager 已经在初始化时自动启动了网络监控
    // 这里只需要设置初始状态
    const networkState = networkManager.getNetworkState();
    this.updateState({
      networkStatus: networkState.isOnline ? 'online' : 'offline'
    });
  }

  /**
   * Goes on once the server can be reached again. A signed-in account has its own timer (keepConnecting), a visitor is
   * identified every 30 seconds. A local API restart does not generate a browser online event.
   */
  private watchForRecovery(): void {
    if (typeof window === 'undefined') return;
    this.keepConnecting();
    clearTimeout(this.visitorRetry);
    if (!authService.isAuthenticated() && this.state.authStatus === 'offline' && this.state.networkStatus === 'offline') {
      this.visitorRetry = setTimeout(() => void this.recover(), FIRST_RETRY_MS);
    }
  }

  private async recover(): Promise<void> {
    if (authService.isAuthenticated()) {
      if (this.waitsForConnection() && !getCover()) await this.tryToConnect();
      return;
    }
    if (this.recovering || this.choosingAccount || this.state.authStatus !== 'offline') return;
    this.recovering = true;
    clearTimeout(this.visitorRetry);
    const startup = this.startupGeneration;
    const generation = authService.getSessionGeneration();
    const current = () => startup === this.startupGeneration && generation === authService.getSessionGeneration();
    try {
      const user = await whatsappService.getCurrentUser(false);
      if (!current() || !user?.id) return;
      await this.handleAuthentication(user);
      if (startup === this.startupGeneration && this.getState().authStatus === 'online') await this.goOnline();
    } catch (error) {
      debugLogger.warn('AppStartupManager: Network recovery initialization failed:', error);
    } finally {
      this.recovering = false;
      if (startup === this.startupGeneration) this.watchForRecovery();
    }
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
    tagLinks.stop();
    debugLogger.log('AppStartupManager: Cleanup completed');
  }
}

// 导出单例实例
export const appStartupManager = new AppStartupManager();
export type { AppStartupState, StartupOptions };
