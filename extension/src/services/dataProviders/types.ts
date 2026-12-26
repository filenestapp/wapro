import type { WAProDatabase } from '../../utils/database/schema';
import type { DbContact, DbKnowledgeEntry, DbMessage, DbTodo, DbCampaign, DbAction, DbSetting, DbTimeBasedReply, WAContact, CampaignMedia, DbCustomTag, DbActionAction, DbAIAnalysisReport, DbAIPrompt, DbMedia, DbMediaTag, DbCallLog, DbCampaignContactResult, DbPlugin } from '../../types/whatsapp';

export interface ContactFilter {
  search?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
}

export interface MediaFilter {
  search?: string;
  type?: string;
  tags?: string[];
  chatId?: string;
  messageId?: string;
  sortBy?: 'createdAt' | 'name' | 'size' | 'usedCount';
  sortOrder?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  checksum?: string;
}

export interface CallLogFilter {
  search?: string;
  fromMe?: boolean;
  isVideoCall?: boolean;
  outcome?: string;
  limit?: number;
  offset?: number;
  since?: string;
}

export interface ContactSyncProgress {
  current: number;
  total: number;
  phase: string;
}

export interface ContactSyncOptions {
  batchSize?: number;
  onProgress?: (progress: ContactSyncProgress) => void;
  skipProfilePicture?: boolean;
}

export interface ContactUpdateOptions {
  /** Compute a tag edit from the contact in the write transaction. */
  tagEdit?: {
    linkKey?: string;
    tag?: { id: string; name: string };
    apply(contact: DbContact, link: unknown): string[];
    saved?(db: WAProDatabase, before: DbContact, after: DbContact): Promise<void>;
    committed?(): void;
  };
  /** For a change that is not about this one contact: it does not bring a contact back that was deleted in the cloud. */
  keepDeleted?: boolean;
}

export interface ContactDataProvider {
  list(filter?: ContactFilter): Promise<DbContact[]>;
  get(id: string): Promise<DbContact | null>;
  /** Exchanges this contact with the cloud now, if that is possible. */
  refresh?(id: string): Promise<void>;
  create(contact: Partial<DbContact>): Promise<DbContact>;
  update(id: string, payload: Partial<DbContact['customData']>, contactInfo?: WAContact, options?: ContactUpdateOptions): Promise<void>;
  delete(id: string): Promise<void>;
  syncWhatsAppContacts(
    contacts: WAContact[],
    options?: ContactSyncOptions
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }>;
}

export interface KnowledgeEntryCreatePayload {
  id?: string;
  title: string;
  answer: string;
  answerType?: 'text' | 'workflow';
  workflowId?: string;
  tags?: string[];
  isUpdate?: boolean;
}

export interface KnowledgeEntryUpdatePayload {
  id?: string;
  title?: string;
  answer?: string;
  answerType?: 'text' | 'workflow';
  workflowId?: string;
  tags?: string[];
  updatedAt?: string;
  version?: number;
}

export interface KnowledgeDataProvider {
  list(): Promise<DbKnowledgeEntry[]>;
  create(payload: KnowledgeEntryCreatePayload): Promise<DbKnowledgeEntry>;
  update(id: string, payload: KnowledgeEntryUpdatePayload): Promise<DbKnowledgeEntry | null>;
  delete(id: string): Promise<void>;
  bulkUpsert(entries: Array<KnowledgeEntryCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface MessageTemplateCreatePayload {
  id?: string;
  template: string;
  subject?: string;
  content: string;
  isActive?: boolean;
  workflowId?: string; // Bound workflow ID
}

export interface MessageTemplateUpdatePayload {
  template?: string;
  subject?: string | null;
  content?: string;
  isActive?: boolean;
  version?: number;
  workflowId?: string | null; // Bound workflow ID
}

export interface MessageDataProvider {
  list(): Promise<DbMessage[]>;
  create(payload: MessageTemplateCreatePayload): Promise<DbMessage>;
  update(id: string, payload: MessageTemplateUpdatePayload): Promise<DbMessage | null>;
  delete(id: string): Promise<void>;
  bulkUpsert(messages: Array<MessageTemplateCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface TodoExecutionConfig {
  type: 'message' | 'workflow';
  templateId?: string;
  customMessage?: string;
  workflowId?: string;
}

export interface TodoCreatePayload {
  id?: string;
  title: string;
  completed?: boolean;
  dueDate?: Date | string | null;
  contactIds?: string[];
  isUpdate?: boolean;
  autoExecute?: boolean;
  executionConfig?: TodoExecutionConfig;
  messageId?: string;
}

export interface TodoUpdatePayload {
  title?: string;
  completed?: boolean;
  dueDate?: Date | string | null;
  contactIds?: string[];
  version?: number;
  autoExecute?: boolean;
  executionConfig?: TodoExecutionConfig;
  executed?: boolean;
  executedAt?: Date | string;
  executionError?: string;
  messageId?: string;
}

export interface TodoDataProvider {
  list(): Promise<DbTodo[]>;
  create(payload: TodoCreatePayload): Promise<DbTodo>;
  update(id: string, payload: TodoUpdatePayload): Promise<DbTodo | null>;
  delete(id: string): Promise<void>;
  bulkUpsert(todos: Array<TodoCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}
/**
 * name: campaignName || `Campaign ${new Date().toLocaleDateString()}`,
    messageId: selectedTemplate,
    contactIds: Array.from(selectedContacts),
    status: 'running',
    contactResults: contactResults,
    messageContent: messageType === 'event'
      ? JSON.stringify({ ...eventConfig, messageType: 'event' })
      : (messageType === 'list'
        ? JSON.stringify({ ...listConfig, messageType: 'list' })
        : (isRandomTextMode
          ? JSON.stringify(randomTexts.filter(text => text.trim()))
          : messageContent)),
    messageMedia: uploadedMedia,
    messageType: null,
    eventConfig: null,
    listConfig: null,
    messageDelay: messageDelay,
 */
export interface CampaignCreatePayload {
  id?: string;
  guestChargedOn?: string;
  name: string;
  messageId?: string | null;
  contactIds?: string[];
  status?: 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';
  scheduledAt?: Date | string | null;
  messageContent?: string;
  messageMedia?: CampaignMedia[];
  messageDelay?: number;
  isUpdate?: boolean;
  contactResults?: DbCampaignContactResult;
  messageType?: 'text' | 'list' | 'event' | 'media' | null;
  eventConfig?: any;
  listConfig?: any;
  version?: number;
  /** Only on this device. */
  runId?: string;
}

export interface CampaignUpdatePayload {
  id?: string;
  guestChargedOn?: string;
  name?: string;
  messageId?: string | null;
  contactIds?: string[];
  status?: 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  scheduledAt?: Date | string | null;
  completedAt?: Date | string | null;
  successCount?: number;
  failedCount?: number;
  contactResults?: DbCampaignContactResult;
  pausedAt?: Date | string | null;
  resumedAt?: Date | string | null;
  messageContent?: string;
  messageMedia?: CampaignMedia[];
  messageDelay?: number;
  failureReason?: string;
  failedAt?: Date | string | null;
  version?: number;
  updatedAt?: string;
}

/** Reads and changes a campaign in one step. It gets a copy, which it may change. Without a result nothing is written. */
export type CampaignChange = (campaign: DbCampaign) => Partial<DbCampaign> | null | undefined;

export interface CampaignChangeOptions {
  /** Instead of the one that is open now. Only with `localOnly`. */
  database?: WAProDatabase;
  /** The cloud does not get it, and the version stays, so that a newer campaign from the cloud is still recognised. */
  localOnly?: boolean;
}

export interface CampaignDataProvider {
  list(): Promise<DbCampaign[]>;
  get(id: string): Promise<DbCampaign | null>;
  create(payload: CampaignCreatePayload|DbCampaign): Promise<DbCampaign>;
  update(id: string, payload: CampaignUpdatePayload|DbCampaign): Promise<DbCampaign | null>;
  /** Returns the campaign as it is afterwards, or null if there is none. */
  change(id: string, change: CampaignChange, options?: CampaignChangeOptions): Promise<DbCampaign | null>;
  delete(id: string): Promise<void>;
  start(id: string): Promise<DbCampaign | null>;
  pause(id: string): Promise<DbCampaign | null>;
  resume(id: string): Promise<DbCampaign | null>;
  cancel(id: string): Promise<DbCampaign | null>;
  bulkUpsert(campaigns: Array<CampaignCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface SettingCreatePayload {
  key: string;
  value: any;
}

export interface SettingUpdatePayload {
  value: any;
}

export interface SettingsDataProvider {
  list(): Promise<DbSetting[]>;
  get(key: string): Promise<DbSetting | null>;
  set(key: string, value: any): Promise<DbSetting>;
  delete(key: string): Promise<void>;
  bulkUpsert(settings: Array<SettingCreatePayload>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface TimeBasedReplyCreatePayload {
  id?: string;
  name: string;
  startTime: string;
  endTime: string;
  message: string;
  daysOfWeek: number[];
  enabled?: boolean;
  isUpdate?: boolean;
  version?: number;
}

export interface TimeBasedReplyUpdatePayload {
  name?: string;
  startTime?: string;
  endTime?: string;
  message?: string;
  daysOfWeek?: number[];
  enabled?: boolean;
  version?: number;
}

/** A reply of the cloud, which also lists the deleted ones. */
export type RemoteTimeBasedReply = DbTimeBasedReply & { deleted?: boolean };

export interface TimeBasedRepliesDataProvider {
  list(): Promise<DbTimeBasedReply[]>;
  get(id: string): Promise<DbTimeBasedReply | null>;
  create(payload: TimeBasedReplyCreatePayload): Promise<DbTimeBasedReply>;
  update(id: string, payload: TimeBasedReplyUpdatePayload): Promise<DbTimeBasedReply | null>;
  delete(id: string): Promise<void>;
  getActive(): Promise<DbTimeBasedReply[]>;
  bulkUpsert(replies: Array<TimeBasedReplyCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface ActionCreatePayload {
  id?: string;
  name: string;
  action?: string;
  checked?: number;
  icon?: string;
  label?: string;
  description?: string;
  priority?: number;
  isDefault?: boolean;
}

export interface ActionUpdatePayload {
  name?: string;
  action?: string | DbActionAction;
  checked?: number;
  icon?: string;
  label?: string;
  description?: string;
  priority?: number;
  version?: number;
  updatedAt?: string;
}

export interface ActionDataProvider {
  list(): Promise<DbAction[]>;
  listFrontend(): Promise<DbAction[]>;
  get(id: string): Promise<DbAction | null>;
  create(payload: ActionCreatePayload): Promise<DbAction>;
  update(id: string, payload: ActionUpdatePayload): Promise<DbAction | null>;
  delete(id: string): Promise<void>;
  getDefaults(): Promise<DbAction[]>;
  bulkUpsert(actions: Array<ActionCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface CustomTagCreatePayload {
  id?: string;
  name: string;
  color?: string;
  version?: number;
}

export interface CustomTagUpdatePayload {
  id?: string;
  name?: string;
  color?: string;
  version?: number;
  updatedAt?: string;
}

export interface CustomTagDataProvider {
  list(): Promise<DbCustomTag[]>;
  get(id: string): Promise<DbCustomTag | null>;
  getByName(name: string): Promise<DbCustomTag | null>;
  create(payload: CustomTagCreatePayload): Promise<DbCustomTag>;
  update(id: string, payload: CustomTagUpdatePayload): Promise<DbCustomTag | null>;
  delete(id: string): Promise<void>;
  bulkUpsert(tags: Array<CustomTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface AIAnalysisReportCreatePayload {
  id?: string;
  title: string;
  description?: string;
  promptId: string;
  promptName: string;
  promptType: string;
  contacts: Array<{ id: string; name: string; phone?: string }>;
  messageCount: number;
  results: any;
  contactDetails: any[];
  markdownContent?: string; // Add markdownContent field
  status?: 'completed' | 'failed' | 'processing';
  error?: string;
  isUpdate?: boolean;
}

export interface AIAnalysisReportUpdatePayload {
  title?: string;
  description?: string;
  status?: 'completed' | 'failed' | 'processing';
  error?: string;
  results?: any;
  contactDetails?: any[];
  markdownContent?: string; // Add markdownContent field
  version?: number;
  updatedAt?: string;
}

export interface AIAnalysisReportDataProvider {
  list(limit?: number): Promise<DbAIAnalysisReport[]>;
  get(id: string): Promise<DbAIAnalysisReport | null>;
  create(payload: AIAnalysisReportCreatePayload): Promise<DbAIAnalysisReport>;
  update(id: string, payload: AIAnalysisReportUpdatePayload): Promise<void>;
  delete(id: string): Promise<boolean>;
  bulkUpsert(reports: Array<AIAnalysisReportCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface AIPromptCreatePayload {
  id?: string;
  name: string;
  content: string;
  type: 'sentiment' | 'topic' | 'behavior' | 'custom';
  description?: string;
  isBuiltIn?: boolean;
  isActive?: boolean;
  isUpdate?: boolean;
}

export interface AIPromptUpdatePayload {
  name?: string;
  content?: string;
  type?: 'sentiment' | 'topic' | 'behavior' | 'custom';
  description?: string;
  isActive?: boolean;
  version?: number;
  updatedAt?: string;
}

export interface AIPromptDataProvider {
  list(includeInactive?: boolean): Promise<DbAIPrompt[]>;
  get(id: string): Promise<DbAIPrompt | null>;
  create(payload: AIPromptCreatePayload): Promise<DbAIPrompt>;
  update(id: string, payload: AIPromptUpdatePayload): Promise<void>;
  delete(id: string): Promise<boolean>;
  bulkUpsert(prompts: Array<AIPromptCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}

export interface MediaCreatePayload {
  id?: string;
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
  tags?: string[];
  description?: string;
  thumbnailUrl?: string;
  isUpdate?: boolean;
}

export interface MediaUpdatePayload {
  name?: string;
  description?: string;
  tags?: string[];
  thumbnailUrl?: string;
  chatId?: string;
  messageId?: string;
  usedCount?: number;
  version?: number;
  updatedAt?: string;
}

export interface CallLogDataProvider {
  list(filter?: CallLogFilter): Promise<DbCallLog[]>;
  bulkUpsert(logs: Array<Partial<DbCallLog> & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
  delete(id: string): Promise<void>;
  get(id: string): Promise<DbCallLog | null>;
}

export interface PluginCreatePayload {
  id?: string;
  name: string;
  icon?: string;
  actionId: string;
  syncActionId?: string;
  scope: 'all' | 'individual' | 'group';
  position: 'right-of-name' | 'below-name';
  enabled?: boolean;
  isUpdate?: boolean;
  version?: number;
}

export interface PluginUpdatePayload {
  name?: string;
  icon?: string;
  actionId?: string;
  syncActionId?: string;
  scope?: 'all' | 'individual' | 'group';
  position?: 'right-of-name' | 'below-name';
  enabled?: boolean;
  version?: number;
  updatedAt?: string;
}

export interface PluginDataProvider {
  list(): Promise<DbPlugin[]>;
  get(id: string): Promise<DbPlugin | null>;
  create(payload: PluginCreatePayload): Promise<DbPlugin>;
  update(id: string, payload: PluginUpdatePayload): Promise<DbPlugin | null>;
  delete(id: string): Promise<void>;
  toggle(id: string, enabled: boolean): Promise<DbPlugin>;
  bulkUpsert(plugins: Array<PluginCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
}


export interface MediaTagCreatePayload {
  id?: string;
  name: string;
  color?: string;
  version?: number;
  usageCount?: number;
  isUpdate?: boolean;
}

export interface MediaTagUpdatePayload {
  name?: string;
  color?: string;
  usageCount?: number;
  version?: number;
  updatedAt?: string;
}

export interface MediaTagDataProvider {
  list(): Promise<DbMediaTag[]>;
  get(id: string): Promise<DbMediaTag | null>;
  getByName(name: string): Promise<DbMediaTag | null>;
  create(payload: MediaTagCreatePayload): Promise<DbMediaTag>;
  update(id: string, payload: MediaTagUpdatePayload): Promise<DbMediaTag | null>;
  upsert(id: string, payload: MediaTagCreatePayload): Promise<DbMediaTag | null>;
  delete(id: string): Promise<void>;
  incrementUsage(id: string): Promise<void>;
  bulkUpsert(tags: Array<MediaTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
  getPopular(limit?: number): Promise<DbMediaTag[]>;
}

export interface MediaDataProvider {
  list(filter?: MediaFilter): Promise<DbMedia[]>;
  get(id: string): Promise<DbMedia | null>;
  create(payload: DbMedia): Promise<DbMedia>;
  update(id: string, payload: Partial<DbMedia>): Promise<DbMedia>;
  /** With the time of the deletion, a file that was uploaded again after it stays in the cloud. */
  delete(id: string, deletedAt?: number): Promise<void>;
  incrementUsageCount(id: string): Promise<void>;
  bulkUpsert(media: Array<DbMedia & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }>;
  getStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    typeDistribution: Record<string, number>;
    recentlyUsed: number;
  }>;
  getByChatId(chatId: string): Promise<DbMedia[]>;
  search(query: string): Promise<DbMedia[]>;
}

export interface DataProvider {
  contacts: ContactDataProvider;
  knowledge: KnowledgeDataProvider;
  messages: MessageDataProvider;
  todos: TodoDataProvider;
  campaigns: CampaignDataProvider;
  settings: SettingsDataProvider;
  timeBasedReplies: TimeBasedRepliesDataProvider;
  actions: ActionDataProvider;
  customTags: CustomTagDataProvider;
  aiAnalysisReports: AIAnalysisReportDataProvider;
  aiPrompts: AIPromptDataProvider;
  media: MediaDataProvider;
  mediaTags: MediaTagDataProvider;
  callLogs: CallLogDataProvider;
  plugins: PluginDataProvider;
}
