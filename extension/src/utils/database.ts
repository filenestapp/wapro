import { databaseClosed, databaseCreated } from './database/created';
import {
  DbAction,
  DbAIAnalysisReport,
  DbAIPrompt,
  DbCallLog,
  DbCampaign,
  DbChatLastMessage,
  DbContact,
  DbCustomTag,
  DbExcludeMessageId,
  DbKnowledgeEntry,
  DbMedia,
  DbMediaTag,
  DbMessage,
  DbMessageIndexEntry,
  DbSetting,
  DbTimeBasedReply,
  DbTodo,
  DbTranslationCache,
} from '../types/whatsapp';
import { debugLogger } from './debug';
import { createDatabase, WAProDatabase } from './database/schema';
import { createLogger } from './database/logger';
import { createContactOps } from './database/operations/contacts';
import { createMessageOps } from './database/operations/messages';
import { createActionOps } from './database/operations/actions';
import { createCampaignOps } from './database/operations/campaigns';
import { createSettingOps } from './database/operations/settings';
import { createTodoOps } from './database/operations/todos';
import { createTimeBasedReplyOps } from './database/operations/timeBasedReplies';
import { createKnowledgeOps } from './database/operations/knowledge';
import { createCustomTagOps } from './database/operations/customTags';
import { createMediaTagOps } from './database/operations/mediaTags';
import { createTranslationCacheOps } from './database/operations/translationCache';
import { createAIAnalysisReportOps } from './database/operations/aiAnalysisReports';
import { createAIPromptOps } from './database/operations/aiPrompts';
import { createMediaOps } from './database/operations/media';
import { createCallLogOps } from './database/operations/callLogs';
import { createStatsOps } from './database/operations/stats';
import { createImportExportOps } from './database/operations/importExport';
import { excludeMessageIdsOperations } from './database/operations/excludeMessageIds';
import { chatLastMessagesOperations } from './database/operations/chatLastMessages';
import { createPluginOps } from './database/operations/plugins';
import { messageIndexOperations } from './database/operations/messageIndex';

// Import operation types for IDE support
import type { ContactOps } from './database/operations/contacts';
import type { MessageOps } from './database/operations/messages';
import type { ActionOps } from './database/operations/actions';
import type { CampaignOps } from './database/operations/campaigns';
import type { SettingOps } from './database/operations/settings';
import type { TodoOps } from './database/operations/todos';
import type { TimeBasedReplyOps } from './database/operations/timeBasedReplies';
import type { KnowledgeOps } from './database/operations/knowledge';
import type { CustomTagOps } from './database/operations/customTags';
import type { MediaTagOps } from './database/operations/mediaTags';
import type { TranslationCacheOps } from './database/operations/translationCache';
import type { AIAnalysisReportOps } from './database/operations/aiAnalysisReports';
import type { AIPromptOps } from './database/operations/aiPrompts';
import type { MediaOps } from './database/operations/media';
import type { CallLogOps } from './database/operations/callLogs';
import type { StatsOps } from './database/operations/stats';
import type { ImportExportOps } from './database/operations/importExport';
import type { ExcludeMessageIdsOps } from './database/operations/excludeMessageIds';
import type { ChatLastMessagesOps } from './database/operations/chatLastMessages';
import type { PluginOps } from './database/operations/plugins';
import type { MessageIndexOps } from './database/operations/messageIndex';

// Logger type inferred from createLogger return value
type Logger = ReturnType<typeof createLogger>;

/**
 * Database Utilities Interface
 * Provides type-safe IDE navigation and autocomplete for all database operations
 */
export interface DbUtils extends
  ContactOps,
  MessageOps,
  ActionOps,
  CampaignOps,
  SettingOps,
  TodoOps,
  TimeBasedReplyOps,
  KnowledgeOps,
  CustomTagOps,
  MediaTagOps,
  TranslationCacheOps,
  AIAnalysisReportOps,
  AIPromptOps,
  MediaOps,
  CallLogOps,
  StatsOps,
  ImportExportOps,
  PluginOps,
  MessageIndexOps {
  // Logger functions
  log: Logger['log'];
  recentLog: Logger['recentLog'];
  getLogs: Logger['getLogs'];

  // Special operations
  excludeMessageIds: ExcludeMessageIdsOps;
  chatLastMessages: ChatLastMessagesOps;
  messageIndex: typeof messageIndexOperations;
}

export type {
  DbContact,
  DbMessage,
  DbCampaign,
  DbSetting,
  DbTodo,
  DbTimeBasedReply,
  DbKnowledgeEntry,
  DbAction,
  DbCustomTag,
  DbMediaTag,
  DbTranslationCache,
  DbAIAnalysisReport,
  DbAIPrompt,
  DbMedia,
  DbCallLog,
  DbExcludeMessageId,
  DbChatLastMessage,
  DbMessageIndexEntry,
};
// Database instance cache for user-specific databases
const databaseInstances = new Map<string, WAProDatabase>();
const loggerInstances = new Map<string, ReturnType<typeof createLogger>>();

let currentDb: WAProDatabase | null = null;
let currentUserId: string | null = null;
let currentLogger: ReturnType<typeof createLogger> | null = null;

// Default database for backward compatibility
export const DEFAULT_USER_ID = 'default';
const databaseName = 'WAProDatabase';

/**
 * Get or create a user-specific database instance
 * @param userId - User identifier (WhatsApp user ID or custom identifier)
 * @returns Database instance for the specified user
 */
export const getDatabaseForUser = (userId: string): WAProDatabase => {
  const userDbName = `${databaseName}-${userId}`;

  if (!databaseInstances.has(userDbName)) {
    const db = createDatabase(userDbName);

    // Handle UpgradeError proactively for primary key changes
    db.on('versionchange', (event) => {
      debugLogger.log(`[Database] Version change detected: ${event.oldVersion} → ${event.newVersion}`);
    });

    databaseInstances.set(userDbName, db);
    databaseCreated(db);
  }

  return databaseInstances.get(userDbName)!;
};

/**
 * Get or create a logger for a specific user's database
 * @param userId - User identifier
 * @returns Logger instance with log, recentLog, and getLogs functions
 */
export const getLoggerForUser = (userId: string) => {
  const userDbName = `${databaseName}-${userId}`;

  if (!loggerInstances.has(userDbName)) {
    const db = getDatabaseForUser(userId);
    const logger = createLogger(db);
    loggerInstances.set(userDbName, logger);
  }

  return loggerInstances.get(userDbName)!;
};

/**
 * Get the current active database instance
 * @returns Current database or safe proxy if not initialized
 */
export const getCurrentDatabase = (): WAProDatabase => {
  if (!currentDb) {
    // Return a safe proxy that throws on access instead of at module load
    return new Proxy({} as WAProDatabase, {
      get(_target, prop) {
        throw new Error(`Database not initialized. Attempted to access '${String(prop)}' before initialization. Call initializeDatabase(userId) first.`);
      }
    });
  }
  return currentDb;
};

/**
 * Get the current active logger
 * @returns Current logger or safe proxy if not initialized
 */
export const getCurrentLogger = () => {
  if (!currentLogger) {
    // Return a safe proxy that throws on access instead of at module load
    return new Proxy({} as any, {
      get(_target, prop) {
        throw new Error(`Logger not initialized. Attempted to access '${String(prop)}' before initialization. Call initializeDatabase(userId) first.`);
      }
    });
  }
  return currentLogger;
};

/**
 * Switch to a specific user's database
 * @param userId - User identifier to switch to
 */
export const switchUserDatabase = (userId: string) => {
  currentUserId = userId;
  currentDb = getDatabaseForUser(userId);
  currentLogger = getLoggerForUser(userId);
};

/**
 * Close a specific user's database connection
 * @param userId - User identifier whose database to close
 */
export const closeUserDatabase = async (userId: string) => {
  const userDbName = `${databaseName}-${userId}`;
  const db = databaseInstances.get(userDbName);

  if (db) {
    await db.close();
    databaseClosed(db);
    databaseInstances.delete(userDbName);
    loggerInstances.delete(userDbName);

    // Reset current if we closed the active database
    if (currentUserId === userId) {
      currentDb = null;
      currentUserId = null;
      currentLogger = null;
    }
  }
};

/**
 * Close all database connections
 */
export const closeAllDatabases = async () => {
  const promises = Array.from(databaseInstances.values()).map(db => db.close());
  await Promise.all(promises);
  databaseInstances.forEach(databaseClosed);
  databaseInstances.clear();
  loggerInstances.clear();
  currentDb = null;
  currentUserId = null;
  currentLogger = null;
};

// Export lazy database instance for backward compatibility
// Will throw error if accessed before initialization
export const db = new Proxy({} as WAProDatabase, {
  get(_target, prop) {
    const currentDb = getCurrentDatabase();
    return currentDb[prop as keyof WAProDatabase];
  }
});

// Backward compatibility exports (use default database)
// These will be initialized after user database is ready
let logger: ReturnType<typeof createLogger> | null = null;
let deps: { db: WAProDatabase; log: import('./database/logger').LogFn } | null = null;

const initializeBackwardCompatibility = () => {
  if (!logger || !deps) {
    const currentDb = getCurrentDatabase();
    const currentLogger = getCurrentLogger();
    logger = currentLogger;
    deps = { db: currentDb, log: currentLogger.log };
  }
  return { logger, deps };
};

// Database utilities that automatically use the current user's database
// Creating a Proxy to dynamically delegate to current user's database
const createDynamicDbUtils = () => {
  const handler = {
    get: function(_target: any, prop: string) {
      const activeDb = getCurrentDatabase();
      const activeLogger = getCurrentLogger();
      const logFn = activeLogger.log;

      // Create dynamic operations for current user
      const deps = { db: activeDb, log: logFn };

      // Create operation groups
      const ops = {
        contacts: createContactOps(deps),
        messages: createMessageOps(deps),
        campaigns: createCampaignOps(deps),
        settings: createSettingOps(deps),
        todos: createTodoOps(deps),
        timeBasedReplies: createTimeBasedReplyOps(deps),
        knowledgeEntries: createKnowledgeOps(deps),
        actions: createActionOps(deps),
        customTags: createCustomTagOps(deps),
        mediaTags: createMediaTagOps(deps),
        translationCache: createTranslationCacheOps(deps),
        aiAnalysisReports: createAIAnalysisReportOps(deps),
        aiPrompts: createAIPromptOps(deps),
        media: createMediaOps(deps),
        callLogs: createCallLogOps(deps),
        stats: createStatsOps(deps),
        importExport: createImportExportOps(deps),
        plugins: createPluginOps(deps),
      };

      // Special operations (direct operations, not factory functions)
      const specialOps = {
        excludeMessageIds: excludeMessageIdsOperations,
        chatLastMessages: chatLastMessagesOperations,
        messageIndex: messageIndexOperations,
      };

      // Special case: operation group access
      if (prop in ops) {
        return (ops as any)[prop];
      }

      // Special case: special operations access
      if (prop in specialOps) {
        return (specialOps as any)[prop];
      }

      // Check if property exists in any operation group
      for (const groupName in ops) {
        const group = (ops as any)[groupName];
        if (prop in group) {
          return group[prop];
        }
      }

      // Handle special properties
      switch (prop) {
        case 'log':
          return logFn;
        case 'recentLog':
          return activeLogger.recentLog;
        case 'getLogs':
          return activeLogger.getLogs;
        case 'excludeMessageIds':
          return excludeMessageIdsOperations;
        case 'chatLastMessages':
          return chatLastMessagesOperations;
        default:
          return undefined;
      }
    }
  };

  return new Proxy({}, handler) as any;
};

/**
 * Get database utilities for the currently active user
 * @returns Database operations for current user with full type support
 */
export const getDbUtils = (): DbUtils => {
  const activeDb = getCurrentDatabase();
  const activeLogger = getCurrentLogger();
  const logFn = activeLogger.log;

  return {
    ...createActionOps({ db: activeDb, log: logFn }),
    ...createContactOps({ db: activeDb, log: logFn }),
    ...createMessageOps({ db: activeDb, log: logFn }),
    ...createCampaignOps({ db: activeDb, log: logFn }),
    ...createSettingOps({ db: activeDb, log: logFn }),
    ...createTodoOps({ db: activeDb, log: logFn }),
    ...createTimeBasedReplyOps({ db: activeDb, log: logFn }),
    ...createKnowledgeOps({ db: activeDb, log: logFn }),
    ...createCustomTagOps({ db: activeDb, log: logFn }),
    ...createMediaTagOps({ db: activeDb, log: logFn }),
    ...createTranslationCacheOps({ db: activeDb, log: logFn }),
    ...createAIAnalysisReportOps({ db: activeDb, log: logFn }),
    ...createAIPromptOps({ db: activeDb, log: logFn }),
    ...createMediaOps({ db: activeDb, log: logFn }),
    ...createCallLogOps({ db: activeDb, log: logFn }),
    ...createStatsOps({ db: activeDb, log: logFn }),
    ...createImportExportOps({ db: activeDb, log: logFn }),
    ...createPluginOps({ db: activeDb, log: logFn }),
    excludeMessageIds: excludeMessageIdsOperations,
    chatLastMessages: chatLastMessagesOperations,
    log: logFn,
    recentLog: activeLogger.recentLog,
    getLogs: activeLogger.getLogs,
  } as DbUtils;
};

// Export dynamic dbUtils that automatically use current user's database
// Cast to DbUtils interface for IDE support and type safety
export const dbUtils = createDynamicDbUtils() as DbUtils;

/**
 * Initialize database for a specific user
 * @param userId - User identifier for database isolation (required)
 * @param options - Initialization options
 */
export const initializeDatabase = async (
  userId: string,
  options?: {
    skipDefaults?: boolean;
    /** Settings of another account that a new database starts with. They are not uploaded, see settingsSyncManager.ts. */
    copied?: Record<string, unknown>;
  }
) => {
  try {
    if (!userId) {
      throw new Error('userId is required for database initialization');
    }

    // Switch to the user's database
    switchUserDatabase(userId);

    let db = getCurrentDatabase();
    let logger = getCurrentLogger();

    try {
      await db.open();
    } catch (openError: any) {
      // Handle UpgradeError when primary key changes are not supported
      // This happens when upgrading from version 30 with wrong primary key to version 32
      if (
        openError?.name === 'UpgradeError' &&
        (openError?.message?.includes('changing primary key') ||
         openError?.message?.includes('primary key'))
      ) {
        debugLogger.warn('[Database] Primary key conflict detected, recreating database...');

        // Close the failed connection
        try {
          await db.close();
        } catch (closeError) {
          // Ignore close errors
        }

        // Clear database cache and delete the old database
        const userDbName = `${databaseName}-${userId}`;
        databaseClosed(db);
        databaseInstances.delete(userDbName);
        loggerInstances.delete(userDbName);

        // Delete the old database
        try {
          await db.delete();
          debugLogger.log('[Database] Old database deleted successfully');
        } catch (deleteError: any) {
          debugLogger.error('[Database] Failed to delete old database:', deleteError);
        }

        // Create fresh database instance
        const freshDb = createDatabase(userDbName);
        databaseInstances.set(userDbName, freshDb);
        databaseCreated(freshDb);

        // Update current references
        currentDb = freshDb;
        const freshLogger = createLogger(freshDb);
        loggerInstances.set(userDbName, freshLogger);
        currentLogger = freshLogger;

        // Reinitialize backward compatibility with fresh instance
        initializeBackwardCompatibility();

        // Open the fresh database
        await freshDb.open();
        debugLogger.log('[Database] Fresh database opened successfully');

        // Update local references for the rest of the function
        db = freshDb;
        logger = freshLogger;
      } else {
        throw openError;
      }
    }

    // Initialize backward compatibility layer if not already done
    if (!logger || !deps) {
      initializeBackwardCompatibility();
    }

    let skipDefaults = options?.skipDefaults || false;
    if(!skipDefaults) {
      const currentLanguage = await db.settings.get('language');
      if (currentLanguage) {
        skipDefaults = true;
      }
    }
    // Skip default settings if requested
    if (!skipDefaults) {
      
      const defaultSettings = [
        { key: 'theme', value: 'system' },
        { key: 'language', value: 'en' },
        { key: 'autoSave', value: true },
        { key: 'notificationsEnabled', value: true },
        { key: 'messageDelay', value: 2000 },
        { key: 'batchSize', value: 100 },
        { key: 'syncBatchSize', value: 100 },
      ];

      for (const setting of defaultSettings) {
        try {
          // Use put instead of add to avoid "Key already exists" error
          await db.settings.put({
            ...setting,
            ...(options?.copied && setting.key in options.copied && { value: options.copied[setting.key], copied: true }),
            updatedAt: new Date(),
          });
        } catch (error: any) {
          debugLogger.warn(`[Database] Failed to add setting ${setting.key}:`, error);
        }
      }
    }

    await logger.log('info', `Database initialized successfully for user: ${userId}`);
  } catch (error: any) {
    debugLogger.error('Database initialization failed:', error);
    throw error;
  }
};

export default db;
