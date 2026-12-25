import type { WAContact, CustomData } from './contacts';
import type { TranslationResult } from './messages';

export interface DbContact {
  id: string;
  contactInfo: WAContact;
  customData: CustomData;
  createdAt?: Date;
  updatedAt?: Date;
  isActive?: boolean;
  version?: number;
}

export interface DbMessage {
  id?: string;
  template: string;
  subject?: string;
  content: string;
  createdAt?: Date;
  updatedAt?: Date;
  isActive?: boolean;
  version?: number;
  workflowId?: string;
}

export interface CampaignMedia {
  id: string;
  type: string;
  name: string;
  data: string;
  caption: string;
}

export interface DbCustomTag {
  id?: string;
  name: string;
  color?: string;
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
}

export interface DbMediaTag {
  id?: string;
  name: string;
  color?: string;
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
  usageCount: number;
}

export interface CampaignContactRecord {
  messageContent?: string;
  placeholders?: Record<string, string>;
  csvMessageType?: 'text' | 'random-text' | 'list' | 'event' | 'media';
  contactId: string;
  status: 'success' | 'failed' | 'pending' | 'sent';
  error?: string;
  sentAt?: Date;
  content?: string;
  messageId?: string;
  mediaIndex?: number;
  ackStatus?: 'delivered' | 'read' | 'sent' | 'failed';
  ackTimestamp?: number;
}

export type DbCampaignContactResult = CampaignContactRecord[] | Map<string, CampaignContactRecord[]> | null;

export interface DbCampaign {
  id?: string;
  name: string;
  messageId: string | null;
  contactIds: string[];
  status: 'draft' | 'scheduled' | 'running' | 'completed' | 'failed' | 'paused' | 'cancelled';
  scheduledAt?: Date;
  completedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
  successCount?: number;
  failedCount?: number;
  contactResults?: DbCampaignContactResult;
  pausedAt?: Date;
  resumedAt?: Date;
  messageContent?: string;
  messageMedia?: Array<CampaignMedia>;
  messageDelay?: number;
  failureReason?: string;
  // Local day (YYYY-MM-DD) this campaign was counted as a guest BulkMessage send (contract
  // §4.1.2); resuming it the same day is not counted again.
  guestChargedOn?: string;
  /** The run that sends it. Only on this device. */
  runId?: string;
  failedAt?: Date;
  version?: number;
}

export interface DbActionSchedule {
  enabled: boolean;
  type: 'interval' | 'cron';  // Future: cron support
  intervalMinutes?: number;
  intervalHours?: number;
  intervalDays?: number;
  timezone?: string;
  startTime?: string;  // Start time in HH:MM format for daily scheduling
  lastRunAt?: Date;
  nextRunAt?: Date;
  runCount?: number;
  failureCount?: number;
  lastError?: string;
  /** When the last run started, if it was late. The regular run right after it is skipped. */
  lateRunAt?: Date;
  /** The regular run that was skipped after a late one. */
  skippedRunAt?: Date;
}

export interface DbActionAction {
  /** The integration action a flow runs, unless it sends a message or has a flow chart. */
  actionId?: string;
  contextCount: number;
  autoExecute?: boolean;
  schedule?: DbActionSchedule;
}

export interface DbAction {
  id: string;
  name: string;
  action?: string | DbActionAction;
  checked: number;
  icon: string;
  label: string;
  description: string;
  isDefault: boolean;
  priority: number;
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
  deleted?: boolean;
}

export interface DbSyncQueue {
  id: string;
  operationType: string;
  entityType: string;
  entityId?: string;
  timestamp: number;
  retryCount: number;
  lastError?: string;
  payload?: any;
  /** The workspace and user that it belongs to. */
  account?: string;
  /** The server does not accept it. It is only sent again when the user asks for it. */
  refused?: boolean;
  /** Changes with every change that is joined to it. */
  revision?: string;
}

export interface DbSetting {
  key: string;
  value: any;
  updatedAt: Date;
  /** From the database of another account. Not a choice of this one, so it is not uploaded. */
  copied?: boolean;
}

export interface DbMessageForwardRule {
  id: string;
  name: string;
  enabled: boolean;
  sourceChatId: string;
  targetChatId: string;
  matchers?: Array<{
    senderId?: string;
    containsText?: string;
    regexText?: string;
    messageTypes?: string[];
  }>;
  senderId?: string;
  containsText?: string;
  regexText?: string;
  caseSensitive?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface DbLog {
  id?: string;
  type: 'info' | 'warning' | 'error';
  message: string;
  data?: any;
  timestamp: Date;
}

export interface DbStats {
  contacts: number;
  messages: number;
  campaigns: number;
  activeCampaigns: number;
  completedCampaigns: number;
}

export interface TodoExecutionConfig {
  type: 'message' | 'workflow';
  // For message type
  templateId?: string;
  customMessage?: string;
  // For workflow type
  workflowId?: string;
  // The device that runs it, see todoDevice.ts
  deviceId?: string;
}

export interface DbTodo {
  id?: string;
  title: string;
  completed: boolean;
  contactIds: string[];
  dueDate?: Date;
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
  // Auto-execution fields
  autoExecute?: boolean;
  executionConfig?: TodoExecutionConfig;
  executed?: boolean;
  executedAt?: Date;
  executionError?: string;
  // Message link field
  messageId?: string; // Store related message ID for navigation
  sharedEdit?: string; // Local only, see publicTodos.ts
  sharedAgainAt?: number; // Local only, see publicTodos.ts
  // Local only, see todoSyncState.ts: updatedAt and version that the cloud has, and the account it belongs to
  syncedTime?: number;
  syncedVersion?: number;
  syncedBy?: string;
  // Local only: the account that the to-do was last sent for. The cloud can have it, also when its answer was lost.
  sentBy?: string;
}

export interface DbKnowledgeEntry {
  id?: string;
  title: string;
  answer: string;
  answerType?: 'text' | 'workflow';
  workflowId?: string;
  tags?: string[];
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
}

export interface DbTimeBasedReply {
  id?: string;
  name: string;
  startTime: string;
  endTime: string;
  message: string;
  daysOfWeek: number[];
  enabled: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  version?: number;
}

export interface DbTranslationCache {
  cacheKey: string;
  text: string;
  targetLanguage: string;
  translatedText: string;
  sourceLanguage?: string;
  confidence?: number;
  timestamp: number;
  expiresAt: number;
}

export interface KnowledgeData {
  autoReplyMessage: string;
  timeBasedReplies: Array<DbTimeBasedReply>;
  knowledgeEntries: Array<DbKnowledgeEntry>;
  knowledgeReplyMessage?: string;
  callAutoReplySettings?: {
    missed?: {
      enabled?: boolean;
      source?: 'knowledge' | 'custom';
      customMessage?: string;
    };
    rejected?: {
      enabled?: boolean;
      source?: 'knowledge' | 'custom';
      customMessage?: string;
    };
  };
}

export interface DbKnowledgeTranslation {
  languageCode: string;
  data: KnowledgeData;
  translatedAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface AIAnalysisResults {
  summary: string;
  insights: string[];
  recommendations: string[];
  metrics: {
    totalMessages: number;
    totalContacts: number;
    uniqueParticipants: number;
    mediaMessageRatio: string;
    peakActivityHour: string;
    averageMessagesPerContact: number;
    sentimentScore: number;
    engagementRate: string;
  };
  contactBreakdown?: Array<{
    contactName: string;
    messageCount: number;
    dateRange: { start: Date | null; end: Date | null };
    uniqueSenders: number;
    mediaCount: number;
  }>;
}

export interface DbAIAnalysisReport {
  id: string;
  title: string;
  description?: string;
  promptId: string;
  promptName: string;
  promptType: string;
  contacts: Array<{ id: string; name: string; phone?: string }>;
  messageCount: number;
  results: AIAnalysisResults;
  contactDetails: Array<{
    contactId: string;
    contactName: string;
    messageCount: number;
    stats: {
      totalMessages: number;
      dateRange: { start: Date | null; end: Date | null };
      senders: Set<string>;
      mediaCount: number;
    };
    error?: string;
  }>;
  markdownContent?: string;
  status: 'completed' | 'failed' | 'processing';
  error?: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface DbAIPrompt {
  id: string;
  name: string;
  content: string;
  type: 'sentiment' | 'topic' | 'behavior' | 'custom';
  description?: string;
  isBuiltIn: boolean;
  isActive: boolean;
  usageCount: number;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface DbMedia {
  id: string;
  name: string;
  originalName: string;
  type: 'image' | 'video' | 'audio' | 'document' | 'other';
  size: number;
  url: string;
  localPath?: string;
  mimeType: string;
  chatId?: string;
  messageId?: string;
  width?: number;
  height?: number;
  duration?: number;
  tags: string[];
  description?: string;
  usedCount: number;
  createdAt: Date;
  updatedAt: Date;
  thumbnailUrl?: string;
  version: number;
  checksum?: string;
}

export interface wid {
  server: string;
  user: string;
  _serialized: string;
}

export interface DbCallLog {
  id: string;
  remote: wid;
  from: wid;
  to: wid;
  fromMe: boolean;
  type?: string;
  timestamp: Date;
  callOutcome?: string;
  isVideoCall?: boolean;
  callDuration?: number;
  callCreator?: string;
  callParticipants?: Array<{ participant: string; outcome?: number }>;
  viewMode?: string;
  messageRangeIndex?: string;
  rowId?: number;
  isMdHistoryMsg?: boolean;
  isCallLink?: boolean;
  star?: boolean;
  ephemeralDuration?: number;
  version?: number;
  deleted?: boolean;
  updatedAt?: Date;
}

export interface DbPlugin {
  id: string;
  name: string;
  icon: string;
  actionId: string;
  syncActionId?: string;
  scope: 'all' | 'individual' | 'group';
  position: 'right-of-name' | 'below-name';
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  deleted?: boolean;
}

export interface DbExcludeMessageId {
  id?: string;
  messageId: string;
  timestamp: number;
  createdAt: Date;
}

export interface DbChatLastMessage {
  id?: string;
  chatId: string;
  lastMessageId: string;
  lastMessageTimestamp: number;
  updatedAt: Date;
}

export interface DbMessageIndexEntry {
  id?: string;
  messageId: string;
  campaignId: string;
  contactId: string;
  messageIndex?: number;
  mediaIndex?: number;
  timestamp: number;
  createdAt?: Date;
}

export interface TranslationResultWithIds extends TranslationResult {
  messageId: string;
  timestamp: number;
}

// Message Statistics Types
export interface DbContactDailyStats {
  id?: number; // Auto-increment primary key
  contactId: string; // Contact ID
  date: string; // Format: YYYY-MM-DD
  receivedCount: number;
  repliedCount: number;
  replyRate: number; // 0-100
  avgResponseTime?: number; // in milliseconds
  slowResponseCount: number; // > 1 hour
  lastMessageId?: string; // For incremental updates
  createdAt?: Date;
  updatedAt?: Date;
}

export interface DbGlobalDailyStats {
  date: string; // Primary key - Format: YYYY-MM-DD (one record per day)
  activeContacts: number;
  receivedCount: number;
  repliedCount: number;
  replyRate: number; // 0-100
  avgResponseTime?: number; // in milliseconds
  slowResponseCount: number; // > 1 hour
  createdAt?: Date;
  updatedAt?: Date;
}
