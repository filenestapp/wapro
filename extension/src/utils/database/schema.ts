import Dexie, { Table } from 'dexie';
import type {
  DbAction,
  DbAIAnalysisReport,
  DbAIPrompt,
  DbCallLog,
  DbCampaign,
  DbChatLastMessage,
  DbContact,
  DbContactDailyStats,
  DbCustomTag,
  DbExcludeMessageId,
  DbGlobalDailyStats,
  DbKnowledgeEntry,
  DbKnowledgeTranslation,
  DbLog,
  DbMedia,
  DbMediaTag,
  DbMessage,
  DbMessageForwardRule,
  DbMessageIndexEntry,
  DbPlugin,
  DbSetting,
  DbSyncQueue,
  DbTimeBasedReply,
  DbTodo,
  DbTranslationCache,
} from '../../types/whatsapp';
import { registerHooks } from './hooks';

/** `null` removes a table. */
type StoreSchema = Record<string, string | null>;

const baseStores: StoreSchema = {
  contacts: 'id, contactInfo, customData, createdAt, updatedAt, isActive',
  messages: 'id, template, subject, content, isActive, createdAt, updatedAt',
  campaigns:
    'id, name, messageId, contactIds, status, scheduledAt, completedAt, createdAt, updatedAt, successCount, failedCount, contactResults, pausedAt, resumedAt, messageContent, messageMedia, messageDelay, failureReason, failedAt',
  settings: 'key, value, updatedAt',
  logs: 'id, type, message, data, timestamp',
  todos: 'id, title, completed, contactIds, dueDate, createdAt, updatedAt, messageId',
  timeBasedReplies: 'id, name, startTime, endTime, message, daysOfWeek, enabled, createdAt, updatedAt',
  knowledgeEntries: 'id, title, answer, tags, createdAt, updatedAt',
  actions: 'id, actionId, name, action, icon, label, description, priority, isActive, createdAt, updatedAt',
  syncQueue: 'id, operationType, entityType, entityId, timestamp, retryCount, lastError, payload',
  customTags: 'id, name, color, createdAt, updatedAt',
};

const versionPatches: Record<number, StoreSchema> = {
  12: {
    translationCache: 'cacheKey, targetLanguage, timestamp, expiresAt',
  },
  13: {
    knowledgeTranslations: 'languageCode, translatedAt, createdAt, updatedAt',
  },
  14: {
    credentials: 'id, name, type, description, createdAt, updatedAt',
  },
  15: {
    aiAnalysisReports:
      'id, title, description, promptId, promptName, promptType, contacts, messageCount, results, contactDetails, status, error, createdAt, updatedAt, version',
    aiPrompts:
      'id, name, content, type, description, isBuiltIn, isActive, usageCount, createdAt, updatedAt, version',
  },
  16: {
    media: 'id, name, type, mimeType, size, tags, usedCount, createdAt, updatedAt',
  },
  17: {
    knowledgeEntries: 'id, title, answer, answerType, workflowId, tags, createdAt, updatedAt',
  },
  18: {
    media: 'id, name, type, mimeType, size, tags, usedCount, createdAt, updatedAt, chatId, messageId',
  },
  19: {
    callLogs: 'id, remote, from, to, fromMe, timestamp',
  },
  20: {
    callLogs: 'id, remote, from, to, fromMe, timestamp, callOutcome, callDuration, isVideoCall, version',
  },
  21: {
    callLogs:
      'id, remote, from, to, fromMe, type, timestamp, callOutcome, callDuration, isVideoCall, callCreator, callParticipants, viewMode, messageRangeIndex, rowId, isMdHistoryMsg, isCallLink, star, ephemeralDuration, version, deleted, updatedAt',
  },
  22: {
    mediaTags: 'id, name, color, createdAt, updatedAt, usageCount',
  },
  23: {
    excludeMessageIds: 'id, messageId, timestamp, createdAt',
  },
  24: {
    chatLastMessages: 'chatId, lastMessageId, lastMessageTimestamp, updatedAt',
  },
  25: {
    plugins: 'id, name, webhookUrl, credentialId, scope, position, enabled, icon, createdAt, updatedAt',
  },
  26: {
    contactDailyStats: '++id, contactId, date, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, lastMessageId, createdAt, updatedAt',
  },
  27: {
    globalDailyStats: '++id, date, activeContacts, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, createdAt, updatedAt',
  },
  28: {
    // Add compound index [contactId+date] for contactDailyStats
    // ++id is auto-increment primary key
    // [contactId+date] is compound index for efficient queries
    contactDailyStats: '++id, [contactId+date], contactId, date, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, lastMessageId, createdAt, updatedAt',
  },
  29: {
    // Force reapply schema for contactDailyStats with compound index
    // This version clears existing data to ensure consistency
    contactDailyStats: '++id, [contactId+date], contactId, date, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, lastMessageId, createdAt, updatedAt',
    // NOTE: globalDailyStats is intentionally excluded here to trigger deletion
    // It will be recreated in version 30 with a new primary key (&date instead of ++id)
  },
  30: {
    // Use date as primary key for globalDailyStats (one record per day)
    // This avoids primary key type change issues
    globalDailyStats: '&date, activeContacts, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, createdAt, updatedAt',
  },
  31: {
    // Message index for read receipt tracking
    // messageId is primary key for fast lookups
    // campaignId index for cleanup operations
    // timestamp for automatic cleanup of old entries
    messageIndex: '&messageId, campaignId, timestamp, contactId, messageIndex, mediaIndex, createdAt',
  },
  32: {
    // Remove globalDailyStats completely (will be recreated in version 33)
    // This is necessary because version 30 had conflicting primary key definitions
  },
  33: {
    // Recreate globalDailyStats with correct primary key
    globalDailyStats: '&date, activeContacts, receivedCount, repliedCount, replyRate, avgResponseTime, slowResponseCount, createdAt, updatedAt',
  },
  34: {
    // Add messageId field to todos for linking to messages
    todos: 'id, title, completed, contactIds, dueDate, createdAt, updatedAt, messageId',
  },
  35: {
    messageForwardRules: 'id, enabled, sourceChatId, targetChatId, senderId, updatedAt',
  },
  36: {
    chatUploads: '[account+chatId], account, chatId',
  },
  37: {
    chatMedia: '[account+messageId], [account+retryAt]',
  },
  38: {
    // Keys of external systems are kept on the server, and plugins name an integration action.
    credentials: null,
    plugins: 'id, name, actionId, scope, position, enabled, icon, createdAt, updatedAt',
  },
};

/**
 * How far the messages of one chat are uploaded for one account. It describes what this device did, so
 * it is not part of any sync.
 */
export interface DbChatUpload {
  /** Workspace and user, for example "3/7". */
  account: string;
  chatId: string;
  /** The newest uploaded message. Older ones may be missing: see backfill and missedSince. */
  cursorId?: string;
  cursorTime?: number;
  /** The chat preview at the last finished run. Another preview means that there is something new. */
  preview?: string;
  /** Failures in a row. From the third on, the next try waits for retryAt. */
  failures?: number;
  retryAt?: number;
  /** The chat preview when WhatsApp last showed no messages of the chat. Another preview ends the wait. */
  emptyPreview?: string;
  /** The rest of the history: from oldestId back to the time until. */
  backfill?: { oldestId: string; until: number; failures?: number; retryAt?: number };
  /** A message from this time arrived late and may be missing before the cursor. */
  missedSince?: number;
  /** Counts these messages, to notice one that arrives during an upload. */
  missedCount?: number;
  /** IDs of messages that the server can never store. */
  refused?: string[];
}

/** The file of one media message in the cloud, for one account. Like DbChatUpload, not part of any sync. */
export interface DbChatMedia {
  account: string;
  messageId: string;
  /** The contact, while there is no link. */
  chatId?: string;
  /** The uploaded file. */
  link?: string;
  /** The size of the file, once WhatsApp has told it. */
  bytes?: number;
  /** How often fetching the file failed. */
  failures?: number;
  /** When to fetch the file. Only set while there is no link and the file is not too large. */
  retryAt?: number;
}

const applyDatabaseSchema = (db: WAProDatabase) => {
  let stores = { ...baseStores };
  db.version(11).stores(stores);

  Object.keys(versionPatches)
    .map(version => Number(version))
    .sort((a, b) => a - b)
    .forEach(version => {
      stores = { ...stores, ...versionPatches[version] };

      // Special handling for version 29: explicitly remove globalDailyStats to prepare for primary key change
      if (version === 29) {
        // Remove globalDailyStats from stores before applying
        const { globalDailyStats, ...storesWithoutGlobalStats } = stores;
        db.version(version).stores(storesWithoutGlobalStats).upgrade(async (trans: any) => {
          // Clear old contactDailyStats data that has incompatible schema
          const contactStatsCount = await trans.table('contactDailyStats').count();
          if (contactStatsCount > 0) {
            await trans.table('contactDailyStats').clear();
            console.log(`[Database] Version 29: Cleared ${contactStatsCount} old contactDailyStats records`);
          }
          console.log(`[Database] Version 29: Removed globalDailyStats table (preparing for primary key change in version 30)`);
        });
      }
      // Version 32: Remove globalDailyStats (it has wrong primary key from version 30)
      else if (version === 32) {
        // Remove globalDailyStats from stores to delete it
        const { globalDailyStats, ...storesWithoutGlobalStats } = stores;
        db.version(version).stores(storesWithoutGlobalStats).upgrade(async () => {
          console.log(`[Database] Version 32: Removed globalDailyStats table with old primary key`);
        });
      }
      // Version 33: Recreate globalDailyStats with correct primary key
      else if (version === 33) {
        // Just apply stores - globalDailyStats will be created with &date primary key
        db.version(version).stores(stores);
      }
      else {
        // For other versions, just apply stores
        db.version(version).stores(stores);
      }
    });

  // Log final database version
  db.on('versionchange', (event) => {
    console.log(`[Database] Upgrading from version ${event.oldVersion} to ${event.newVersion}`);
  });
};

export class WAProDatabase extends Dexie {
  contacts!: Table<DbContact>;
  messages!: Table<DbMessage>;
  campaigns!: Table<DbCampaign>;
  settings!: Table<DbSetting>;
  logs!: Table<DbLog>;
  todos!: Table<DbTodo>;
  timeBasedReplies!: Table<DbTimeBasedReply>;
  knowledgeEntries!: Table<DbKnowledgeEntry>;
  actions!: Table<DbAction>;
  syncQueue!: Table<DbSyncQueue>;
  customTags!: Table<DbCustomTag>;
  mediaTags!: Table<DbMediaTag>;
  translationCache!: Table<DbTranslationCache>;
  knowledgeTranslations!: Table<DbKnowledgeTranslation>;
  aiAnalysisReports!: Table<DbAIAnalysisReport>;
  aiPrompts!: Table<DbAIPrompt>;
  media!: Table<DbMedia>;
  callLogs!: Table<DbCallLog>;
  excludeMessageIds!: Table<DbExcludeMessageId>;
  chatLastMessages!: Table<DbChatLastMessage>;
  plugins!: Table<DbPlugin>;
  contactDailyStats!: Table<DbContactDailyStats>;
  globalDailyStats!: Table<DbGlobalDailyStats>;
  messageIndex!: Table<DbMessageIndexEntry>;
  messageForwardRules!: Table<DbMessageForwardRule>;
  chatUploads!: Table<DbChatUpload>;
  chatMedia!: Table<DbChatMedia>;

  constructor(databaseName: string) {
    super(databaseName);
    applyDatabaseSchema(this);
    registerHooks(this);
  }
}

export const createDatabase = (databaseName: string) => new WAProDatabase(databaseName);
