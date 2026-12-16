import { useState, useEffect, useRef, useCallback } from 'react';
import { ThemeProvider } from './hooks/useTheme';
import { TranslationProvider, useTranslation } from './hooks/useTranslation';
import { NotificationProvider } from './contexts/NotificationContext';
import {
  initializeDatabase,
  closeUserDatabase,
  db,
  getCurrentDatabase,
} from './utils/database';
import { attachCrashLoggerToDB } from './utils/crashLogger';
import { contactService } from './services/contactService';
import { settingService } from './services/settingService';
import { timeBasedReplyService } from './services/timeBasedReplyService';
import whatsappService from './services/whatsapp';
import { authService } from './services/authService';
import { apiClient } from './services/apiClient';
import { hybridDataProvider, isRemoteDataProvider } from './services/dataProvider';
import { appStartupManager, type AppStartupState } from './services/appStartupManager';
import Layout from './components/Layout';
import TodoList from './pages/TodoList/index';
import Today from './pages/Today/index';
import Contacts from './pages/Contacts/index';
import BulkMessage from './pages/BulkMessage/index';
import Settings from './pages/Settings/index';
import KnowledgeBase from './pages/KnowledgeBase/index';
import AutoReply from './pages/AutoReply/index';
import MessageTemplates from './pages/MessageTemplates/index';
import LoadingScreen from './components/LoadingScreen';
import { PostMessage } from './types/whatsapp';
import { GetTodoBadgeCount } from './utils/functions';
import Workflows from './pages/Workflows/index';
import Credentials from './pages/Credentials/index';
import AIAnalysis from './pages/AIAnalysis/index';
import MediaLibrary from './pages/MediaLibrary/index';
import CallLogs from './pages/CallLogs/index';
import StatsHistory from './pages/StatsHistory/index';
import MessageStats from './pages/MessageStats/index';
import Plugins from './pages/Plugins/index';
import MessageForwarding from './pages/MessageForwarding/index';
import { createScheduledCampaignManager } from './services/scheduledCampaignManager';
import { translationUtil } from './utils/translation';
import { debugLogger } from './utils/debug';
import { websocketService } from './services/websocketService';
import { ExtensionPermissionProvider } from './contexts/ExtensionPermissionContext';
import {
  defaultExtensionOperations,
  defaultExtensionPages,
  normalizeExtensionPermissions,
  type ExtensionPermissionSet,
} from './config/extensionPermissions';

type PageType =
'dashboard' |
'contacts' |
'bulk-message' |
'stats-history' |
'message-stats' |
'message-templates' |
'message-forwarding' |
'settings' |
'knowledge-base' |
'auto-reply' |
'todolist' |
'workflow' |
'credentials' |
'ai-analysis' |
'media-library' |
'call-logs' |
'plugins' |
'default';

function AppContent(): JSX.Element {
  const [currentPage, setCurrentPage] = useState<PageType>('dashboard');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [totalContacts, setTotalContacts] = useState<number>(0);
  const [pagePermissions, setPagePermissions] = useState<Record<string, boolean>>(defaultExtensionPages);
  const [operationPermissions, setOperationPermissions] = useState<Record<string, boolean>>(defaultExtensionOperations);
  const [appStartupState, setAppStartupState] = useState<AppStartupState | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(true);
  const [syncedContacts, setSyncedContacts] = useState<number>(0);
  const [currentDbUserId, setCurrentDbUserId] = useState<string | null>(null);
  const appInitializedRef = useRef(false);
  const readyHandledRef = useRef(false);
  const readyHandlingRef = useRef(false);
  const handleWhatsAppReadyRef = useRef<((data?: any) => Promise<void>) | null>(null);
  const userInfoRetryTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const userInfoRetryDelayRef = useRef(5000);
  const contactSyncInProgressRef = useRef<Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> | null>(null);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const latestPermissionsRef = useRef<ExtensionPermissionSet>(normalizeExtensionPermissions());
  const { currentLanguage, t, loading: translationLoading } = useTranslation();

  // State for todo creation from message
  const [pendingTodoData, setPendingTodoData] = useState<{
    title: string;
    messageId: string;
    messageText: string;
    contactIds: string[];
  } | null>(null);

  // Sync WhatsApp contacts using the database utility
  const syncWhatsAppContacts = useCallback(async () => {
    if (contactSyncInProgressRef.current) {
      debugLogger.log('WhatsApp contacts sync already in progress, reusing current run');
      return contactSyncInProgressRef.current;
    }

    const runSync = async () => {
    // Clear any existing timeout
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = null;
    }

    // Show syncing overlay
    setIsSyncing(true);
    setSyncedContacts(0);

    // Notify layout that sync started
    window.dispatchEvent(new CustomEvent('contacts-sync-status', { detail: { syncing: true } }));

    // Set 120 second timeout
    const timeoutPromise = new Promise<{ syncedCount: number; addedCount: number; updatedCount: number }>((_, reject) => {
      syncTimeoutRef.current = setTimeout(() => {
        reject(new Error('Sync timeout after 120 seconds'));
      }, 120000);
    });

    try {
      // Get all contacts from WhatsApp
      const whatsappContacts = await whatsappService.getAllContacts();
      setTotalContacts(whatsappContacts.length);

      // Race between sync and timeout
      const result = await Promise.race([
        contactService.syncWhatsAppContacts(whatsappContacts),
        timeoutPromise
      ]);

      // Clear timeout on success
      if (syncTimeoutRef.current) {
        clearTimeout(syncTimeoutRef.current);
        syncTimeoutRef.current = null;
      }

      setSyncedContacts(whatsappContacts.length);

      // Notify layout that sync ended
      window.dispatchEvent(new CustomEvent('contacts-sync-status', { detail: { syncing: false } }));

      return result;
    } catch (error) {
      debugLogger.error('Failed to sync WhatsApp contacts:', error);

      // Notify layout that sync ended
      window.dispatchEvent(new CustomEvent('contacts-sync-status', { detail: { syncing: false } }));

      return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    } finally {
      // Hide syncing overlay
      setIsSyncing(false);

      // Clear timeout
      if (syncTimeoutRef.current) {
        clearTimeout(syncTimeoutRef.current);
        syncTimeoutRef.current = null;
      }
    }
    };

    contactSyncInProgressRef.current = runSync();
    try {
      return await contactSyncInProgressRef.current;
    } finally {
      contactSyncInProgressRef.current = null;
    }
  }, []);

  // Cancel sync operation - only close dialog, don't cancel sync
  const cancelSyncDialog = useCallback(() => {
    setIsSyncing(false);
  }, []);

  const getCurrentWhatsAppUser = useCallback(async (initialUser?: any) => {
    let currentUser = initialUser?.id ? initialUser : null;

    for (let attempt = 0; !currentUser?.id && attempt < 5; attempt += 1) {
      const status = await whatsappService.checkStatus();
      if (status?.ready && status.user?.id) {
        currentUser = status.user;
      }

      if (!currentUser?.id) {
        currentUser = await whatsappService.getCurrentUser(true);
      }

      if (!currentUser?.id && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    return currentUser?.id ? currentUser : null;
  }, []);

  const handleWhatsAppReady = useCallback(async (data?: any) => {
    if (readyHandledRef.current || readyHandlingRef.current) {
      debugLogger.log('WhatsApp startup already handled or in progress, skipping');
      return;
    }
    readyHandlingRef.current = true;
    debugLogger.log('WhatsApp service is ready, starting app initialization with startup manager');

    try {
      const currentUser = await getCurrentWhatsAppUser(data?.user);
      if (!currentUser) {
        debugLogger.warn('WhatsApp user data is unavailable after retrying');
        setIsLoading(false);
        if (!userInfoRetryTimeoutRef.current) {
          const retryDelay = userInfoRetryDelayRef.current;
          userInfoRetryDelayRef.current = Math.min(retryDelay * 2, 60000);
          userInfoRetryTimeoutRef.current = setTimeout(() => {
            userInfoRetryTimeoutRef.current = null;
            if (!readyHandledRef.current) {
              void handleWhatsAppReadyRef.current?.(data);
            }
          }, retryDelay);
        }
        return;
      }

      if (userInfoRetryTimeoutRef.current) {
        clearTimeout(userInfoRetryTimeoutRef.current);
        userInfoRetryTimeoutRef.current = null;
      }
      userInfoRetryDelayRef.current = 5000;

      apiClient.setUnauthorizedHandler(async () => {
        const latestUser = await getCurrentWhatsAppUser();
        if (!latestUser) {
          return false;
        }
        if (authService.isAuthenticated()) {
          try {
            const boundResult = await authService.bindWhatsApp(latestUser, currentLanguage);
            return Boolean(boundResult?.token);
          } catch {
            return false;
          }
        }
        const authResult = await authService.identify(latestUser, currentLanguage, true);
        return Boolean(authResult?.token);
      });

      // Initialize user-specific database
      const userId = currentUser.id;
      if (userId && userId !== currentDbUserId) {
        debugLogger.log(`Initializing database for user: ${userId}`);
        try {
          // Close previous user's database if different
          if (currentDbUserId) {
            await closeUserDatabase(currentDbUserId);
          }

          // Initialize new user's database with defaults
          await initializeDatabase(userId, { skipDefaults: false });
          setCurrentDbUserId(userId);

          // Attach crash logger to DB for fatal error persistence
          try {
            await attachCrashLoggerToDB(getCurrentDatabase());
          } catch (e) {
            debugLogger.warn('Failed to attach crash logger:', e);
          }
        } catch (dbError) {
          debugLogger.error('Failed to initialize user database:', dbError);
          throw dbError; // Re-throw error - no fallback to default database
        }
      }

      // Initialize the app with the startup manager.
      await appStartupManager.initialize(currentUser, currentLanguage, {
        enableSync: true,
        enablePermissionsUpdate: true,
        onProgress: (state) => {
          debugLogger.log('App startup progress:', state);
          setAppStartupState(state);

          // Stop loading when initialization completes.
          if (state.isInitialized) {
            setIsLoading(false);
          }
        },
        onPermissionsUpdate: (permissions) => {
          const normalizedPermissions = normalizeExtensionPermissions(permissions);
          debugLogger.log('Permissions updated:', normalizedPermissions);
          latestPermissionsRef.current = normalizedPermissions;
          setPagePermissions(normalizedPermissions.pages);
          setOperationPermissions(normalizedPermissions.operations);
        }
      });
      readyHandledRef.current = true;

      // Persist the token.
      const authState = authService.getState();
      if (authState?.lastIdentifyResult?.permissions) {
        const normalizedPermissions = normalizeExtensionPermissions(authState.lastIdentifyResult.permissions);
        latestPermissionsRef.current = normalizedPermissions;
        setPagePermissions(normalizedPermissions.pages);
        setOperationPermissions(normalizedPermissions.operations);
      }
      if (authState?.lastIdentifyResult?.token) {
        try {
          const token = authState.lastIdentifyResult.token;
          localStorage.setItem('wa-plus-auth-token', token);

          // Register close handler (connection is initialized in authService)
          websocketService.onClose(() => {
            debugLogger.log('WebSocket connection closed');
          });

        } catch (storageErr) {
          debugLogger.warn('Failed to persist auth token:', storageErr);
        }
      }

      // Notify the content script that app initialization is complete.
      const autoReplyEnabled = await settingService.getSetting('autoReplyEnabled', false);
      const autoReplyMessage = await settingService.getSetting('autoReplyMessage', '');
      const language = await settingService.getSetting('language', 'en');
      const { pendingCount, overdueCount } = await GetTodoBadgeCount();
      const timeBasedReplies = await timeBasedReplyService.getActiveTimeBasedReplies();
      const knowledgeEntries= await hybridDataProvider.knowledge.list();
      const btnConfig = await settingService.getSetting('chatButtonsConfig', {
        showSmartReplyBtn: true,
        showTranslateBtn: true,
        showScreenshotBtn: true,
        showQuickReplyBtn: true,
        showAIAnalysisBtn: true,
        showSettingsBtn: true
      });
      whatsappService.sendToContent('APP_READY', {
        language,
        autoReplyEnabled,
        autoReplyMessage,
        knowledgeEntries,
        pendingCount,
        overdueCount,
        timeBasedReplies,
        btnConfig,
        permissions: latestPermissionsRef.current,
      });

      // Synchronize WhatsApp contacts.
      await syncWhatsAppContacts();

    } catch (error) {
      debugLogger.error('App initialization failed:', error);
      setIsLoading(false);

      // Set default permissions so the app can continue running.
      latestPermissionsRef.current = normalizeExtensionPermissions();
      setPagePermissions(latestPermissionsRef.current.pages);
      setOperationPermissions(latestPermissionsRef.current.operations);
    } finally {
      readyHandlingRef.current = false;
    }

    createScheduledCampaignManager().start();
  }, [currentLanguage, getCurrentWhatsAppUser, syncWhatsAppContacts]);
  handleWhatsAppReadyRef.current = handleWhatsAppReady;

  const handleStatusChanged = useCallback(
    (status: { ready: boolean; user?: any }) => {
      if (status.ready) {
        debugLogger.log('WhatsApp status is ready');
        void handleWhatsAppReady({ user: status.user });
      }
    },
    [handleWhatsAppReady]
  );

  useEffect(() => {
    // Initialize app
    const initApp = async () => {
      // Prevent multiple initializations during StrictMode double mounting
      if (appInitializedRef.current) {
        debugLogger.log('App already initialized, skipping duplicate initApp call');
        return;
      }

      debugLogger.log('Starting app initialization...');
      appInitializedRef.current = true;

      try {
        // Set up WhatsApp service listeners
        whatsappService.on('ready', handleWhatsAppReady);
        whatsappService.on('status-changed', handleStatusChanged);

        // const connectionInfo = whatsappService.getConnectionInfo();
        // if (connectionInfo.ready) {
        //   await handleWhatsAppReady({
        //     user: connectionInfo.user,
        //     permissions: whatsappService.getPermissions?.(),
        //   });
        // }

        // Note: Database will be initialized after user info is received in handleWhatsAppReady
        setIsLoading(false);

        return () => {
          whatsappService.off('ready', handleWhatsAppReady);
          whatsappService.off('status-changed', handleStatusChanged);
          readyHandledRef.current = false;
        };
      } catch (error) {
        debugLogger.error('Failed to initialize app:', error);
        appInitializedRef.current = false; // Reset on error
        setIsLoading(false);
      }
    };

    initApp();
    // Fallback: try load page permissions from localStorage on mount
    try {
      const storedToken = localStorage.getItem('wa-plus-auth-token');
      if (storedToken) {
        apiClient.setAuthToken(storedToken);
      }
    } catch {}
    
    // Cleanup function for unmounting
    return () => {
      appInitializedRef.current = false;
      appStartupManager.cleanup();

      // Disconnect WebSocket
      websocketService.disconnect();

      if (userInfoRetryTimeoutRef.current) {
        clearTimeout(userInfoRetryTimeoutRef.current);
        userInfoRetryTimeoutRef.current = null;
      }

      // Clear sync timeout if exists
      if (syncTimeoutRef.current) {
        clearTimeout(syncTimeoutRef.current);
        syncTimeoutRef.current = null;
      }
    };
  }, [handleWhatsAppReady, handleStatusChanged]);

  // Periodic permission updates are handled by authService and appStartupManager.
  // Keep a fallback permission fetch in case startup manager initialization fails.
  useEffect(() => {
    if (!isRemoteDataProvider || appStartupState?.isInitialized) {
      return undefined;
    }

    let cancelled = false;

    const fetchPermissionsAsFallback = async () => {
      try {
        const result = await authService.getPermissions();
        if (!cancelled && result?.pages) {
          const normalizedPermissions = normalizeExtensionPermissions(result);
          latestPermissionsRef.current = normalizedPermissions;
          setPagePermissions(prev => {
            const same = JSON.stringify(prev) === JSON.stringify(normalizedPermissions.pages);
            return same ? prev : normalizedPermissions.pages;
          });
          setOperationPermissions(prev => {
            const same = JSON.stringify(prev) === JSON.stringify(normalizedPermissions.operations);
            return same ? prev : normalizedPermissions.operations;
          });
        }
      } catch (error) {
        debugLogger.warn('Fallback permissions fetch failed:', error);
      }
    };

    // Use the fallback permission fetch only while the startup manager is uninitialized.
    if (!appStartupState?.isInitialized) {
      const timeoutId = setTimeout(fetchPermissionsAsFallback, 5000); // Run the fallback after 5 seconds.
      return () => {
        cancelled = true;
        clearTimeout(timeoutId);
      };
    }

    return undefined;
  }, [appStartupState?.isInitialized]);

  useEffect(() => {
    const handlePermissionsUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<ExtensionPermissionSet>;
      const normalized = normalizeExtensionPermissions(customEvent?.detail);
      latestPermissionsRef.current = normalized;
      setPagePermissions(normalized.pages);
      setOperationPermissions(normalized.operations);
      whatsappService.sendToContent('APP_READY', {
        permissions: normalized,
      });
    };

    window.addEventListener('auth:permissions-updated', handlePermissionsUpdated);
    return () => {
      window.removeEventListener('auth:permissions-updated', handlePermissionsUpdated);
    };
  }, []);

  useEffect(() => {
    const handleDrawerOpened = (message: PostMessage) => {
      const page = message.payload?.page as PageType | undefined;
      if (page) {
        setCurrentPage(page);
      }
    };

    whatsappService.onMessage('DRAWER_OPENED', handleDrawerOpened);

    return () => {
      whatsappService.offMessage('DRAWER_OPENED', handleDrawerOpened);
    };
  }, []);

  // Handle opening todo modal with pre-filled data
  useEffect(() => {
    const handleOpenTodoModal = (message: PostMessage) => {
      const { title, messageId, messageText, contactIds = [] } = message.payload || {};
      debugLogger.log('[App] OPEN_TODO_LIST_WITH_CREATE received:', message.payload);

      if (title && messageId && messageText) {
        // Set pending todo data for the modal
        const todoData = {
          title,
          messageId,
          messageText,
          contactIds: Array.isArray(contactIds) ? contactIds : [contactIds]
        };
        debugLogger.log('[App] Setting pendingTodoData:', todoData);
        setPendingTodoData(todoData);
      }
    };

    whatsappService.onMessage('OPEN_TODO_LIST_WITH_CREATE', handleOpenTodoModal);

    return () => {
      whatsappService.offMessage('OPEN_TODO_LIST_WITH_CREATE', handleOpenTodoModal);
    };
  }, []);

  // Clear pending todo data callback
  const clearPendingTodoData = useCallback(() => {
    setPendingTodoData(null);
  }, []);

  const handleClose = () => {
    // Send message to content script to close drawer
    whatsappService.sendToContent('CLOSE_DRAWER', {});
  };

  const renderCurrentPage = (): JSX.Element => {
    switch (currentPage) {
      case 'dashboard':
        return <Today onPageChange={setCurrentPage} />;
      case 'contacts':
        return <Contacts onPageChange={setCurrentPage} />;
      case 'bulk-message':
        return <BulkMessage />;
      case 'stats-history':
        return <StatsHistory />;
      case 'message-stats':
        return <MessageStats onPageChange={setCurrentPage} />;
      case 'message-templates':
        return <MessageTemplates onPageChange={setCurrentPage} />;
      case 'message-forwarding':
        return <MessageForwarding />;
      case 'settings':
        return <Settings onPageChange={setCurrentPage} />;
      case 'knowledge-base':
        return <KnowledgeBase />;
      case 'auto-reply':
        return <AutoReply onPageChange={setCurrentPage} />;
      case 'todolist':
        return <TodoList
          pendingTodoData={pendingTodoData}
          onClearPendingData={clearPendingTodoData}
        />;
      case 'workflow':
        return <Workflows />;
      case 'credentials':
        return <Credentials />;
      case 'ai-analysis':
        return <AIAnalysis />;
      case 'media-library':
        return <MediaLibrary />;
      case 'call-logs':
        return <CallLogs />;
      case 'plugins':
        return <Plugins />;
      default:
        return <StatsHistory />; // Use statistics and history as the default view.
    }
  };

  // Wait for both app initialization and translation loading to complete
  if (isLoading || translationLoading) {
    return <LoadingScreen total={totalContacts} processPerSecond={50} />;
  }

  return (
    <div className="w-full h-screen overflow-hidden">
      {/* Syncing overlay */}
      {isSyncing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
          <div className="bg-white dark:bg-gray-800 rounded-lg p-8 shadow-xl max-w-md w-full mx-4 relative">
            {/* Close button */}
            <button
              onClick={cancelSyncDialog}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
              title={t('close') || 'Close'}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            <div className="flex flex-col items-center space-y-4 pt-2">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                {t('syncingContacts')}
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {syncedContacts > 0 ? t('syncedContactsCount', { count: syncedContacts }) : t('fetchingContactInfo')}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-500">
                {t('maxWaitTime', { seconds: 120 })}
              </p>
              <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                ({t('syncContinuesInBackground') || 'Sync continues in background'})
              </p>

              {/* Close button */}
              <button
                onClick={cancelSyncDialog}
                className="mt-4 px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 rounded-lg transition-colors text-sm font-medium"
              >
                {t('close') || 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ExtensionPermissionProvider
        pagePermissions={pagePermissions}
        operationPermissions={operationPermissions}
      >
        <Layout
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          onClose={handleClose}
          pagePermissions={pagePermissions}
        >
          {renderCurrentPage()}
        </Layout>
      </ExtensionPermissionProvider>
    </div>
  );
}

function App(): JSX.Element {
  const [isDatabaseReady, setIsDatabaseReady] = useState<boolean>(false);
  const [initError, setInitError] = useState<string | null>(null);

  // Phase 1: Initialize database BEFORE rendering providers
  useEffect(() => {
    const initDatabase = async () => {
      try {
        // Get userId from URL parameter
        const urlParams = new URLSearchParams(window.location.search);
        const userId = urlParams.get('userId');

        if (!userId) {
          debugLogger.warn('No userId found in URL parameters');
          setInitError('No userId found');
          return;
        }

        debugLogger.log('Phase 1: Initializing database for user:', userId);

        // Initialize database
        await initializeDatabase(userId, { skipDefaults: false });
        debugLogger.log('Database initialized successfully');

        // Attach crash logger to DB for fatal error persistence
        try {
          await attachCrashLoggerToDB(getCurrentDatabase());
        } catch (e) {
          debugLogger.warn('Failed to attach crash logger:', e);
        }

        // Initialize translation utility
        await translationUtil.initialize();
        debugLogger.log('Translation utility initialized');

        // Mark database as ready - this will trigger providers to render
        setIsDatabaseReady(true);
      } catch (error) {
        debugLogger.error('Database initialization failed:', error);
        setInitError('Database initialization failed: ' + (error as Error).message);
      }
    };

    initDatabase();
  }, []);

  // Show error screen if initialization failed
  if (initError) {
    return (
      <div className="w-full h-screen flex items-center justify-center bg-gray-100 dark:bg-gray-900">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-4">Initialization Error</h1>
          <p className="text-gray-600 dark:text-gray-400">{initError}</p>
        </div>
      </div>
    );
  }

  // Show loading screen until database is ready
  if (!isDatabaseReady) {
    return <LoadingScreen total={0} processPerSecond={50} />;
  }

  // Phase 2: Database ready, NOW render providers
  // Their useEffect will execute NOW, and database is already ready!
  return (
    <ThemeProvider>
      <TranslationProvider>
        <NotificationProvider>
          <AppContent />
        </NotificationProvider>
      </TranslationProvider>
    </ThemeProvider>
  );
}

export default App;
