import { withStoredFiles } from '../campaignMedia';
import { db, dbUtils, getCurrentDatabase } from '../../utils/database';
import type { LocalChange } from '../../utils/database/hooks';
import { normalizeTodoForUpdate } from '../../utils/database/normalizers';
import { debugLogger } from '../../utils/debug';
import type { DbContact, DbKnowledgeEntry, DbMessage, DbTodo, DbCampaign, DbSetting, DbTimeBasedReply, DbAction, DbCustomTag, DbAIAnalysisReport, DbAIPrompt, DbMedia, DbMediaTag, DbCallLog, DbPlugin } from '../../types/whatsapp';
import type {
  ContactDataProvider,
  ContactUpdateOptions,
  ContactFilter,
  ContactSyncOptions,
  KnowledgeDataProvider,
  KnowledgeEntryCreatePayload,
  KnowledgeEntryUpdatePayload,
  MessageDataProvider,
  MessageTemplateCreatePayload,
  MessageTemplateUpdatePayload,
  TodoDataProvider,
  TodoCreatePayload,
  TodoUpdatePayload,
  CampaignDataProvider,
  CampaignCreatePayload,
  CampaignChange,
  CampaignChangeOptions,
  CampaignUpdatePayload,
  SettingsDataProvider,
  SettingCreatePayload,
  TimeBasedRepliesDataProvider,
  TimeBasedReplyCreatePayload,
  TimeBasedReplyUpdatePayload,
  ActionDataProvider,
  ActionCreatePayload,
  ActionUpdatePayload,
  CustomTagDataProvider,
  CustomTagUpdatePayload,
  CustomTagCreatePayload,
  AIAnalysisReportDataProvider,
  AIAnalysisReportCreatePayload,
  AIAnalysisReportUpdatePayload,
  AIPromptDataProvider,
  AIPromptCreatePayload,
  AIPromptUpdatePayload,
  MediaDataProvider,
  MediaFilter,
  MediaCreatePayload,
  MediaTagDataProvider,
  MediaTagCreatePayload,
  MediaTagUpdatePayload,
  CallLogDataProvider,
  CallLogFilter,
  PluginDataProvider,
  PluginCreatePayload,
  PluginUpdatePayload,
} from './types';
import type { WAContact } from '../../types/whatsapp';
import ActionsConfig from '../../config/actionsConfig';
import { authService } from '../authService';

class LocalContactProvider implements ContactDataProvider {
  async list(filter: ContactFilter = {}): Promise<DbContact[]> {
    return dbUtils.getContacts({
      search: filter.search,
      tags: filter.tags,
    });
  }

  async get(id: string): Promise<DbContact | null> {
    return dbUtils.getContact(id);
  }

  async create(contact: Partial<DbContact>): Promise<DbContact> {
    if (!contact.id) {
      throw new Error('Local provider requires contact.id');
    }
    if (!contact.contactInfo?.isManual || !(await dbUtils.markAddedByHand(contact as DbContact))) await dbUtils.addContact(contact as DbContact);
    const created = await dbUtils.getContact(contact.id);
    return created || (contact as DbContact);
  }

  async update(id: string, payload: Partial<DbContact['customData']>, waContact?: WAContact, options?: ContactUpdateOptions): Promise<any> {
    if (options?.tagEdit) return dbUtils.editContactTags(id, options.tagEdit);
    return await dbUtils.updateContactCustomData(id, payload, waContact);
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteContact(id);
  }

  async syncWhatsAppContacts(
    contacts: WAContact[],
    options: ContactSyncOptions = {}
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
    const batchSize = options.batchSize ?? 100;
    const progress = options.onProgress;
    return dbUtils.syncWhatsAppContacts(contacts, batchSize, progress);
  }
}

class LocalKnowledgeProvider implements KnowledgeDataProvider {
  async list(): Promise<DbKnowledgeEntry[]> {
    return dbUtils.getKnowledgeEntries();
  }

  async create(payload: KnowledgeEntryCreatePayload): Promise<DbKnowledgeEntry> {
    return dbUtils.addKnowledgeEntry({
      id: payload.id,
      title: payload.title,
      answer: payload.answer,
      answerType: payload.answerType,
      workflowId: payload.workflowId,
      tags: payload.tags ?? [],
    });
  }

  async update(id: string, payload: KnowledgeEntryUpdatePayload): Promise<DbKnowledgeEntry | null> {
    return dbUtils.updateKnowledgeEntry(id, {
      title: payload.title,
      answer: payload.answer,
      answerType: payload.answerType,
      workflowId: payload.workflowId,
      tags: payload.tags,
      version: payload.version,
    });
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteKnowledgeEntry(id);
  }

  async bulkUpsert(entries: Array<KnowledgeEntryCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const { addedIds, updatedIds } = await dbUtils.bulkUpsertKnowledgeEntries(entries.map(entry => ({
      id: entry.id,
      title: entry.title,
      answer: entry.answer,
      answerType: entry.answerType,
      workflowId: entry.workflowId,
      tags: entry.tags ?? [],
    })));
    return { addedIds, updatedIds };
  }
}

class LocalMessageProvider implements MessageDataProvider {
  async list(): Promise<DbMessage[]> {
    return dbUtils.getMessages();
  }

  async create(payload: MessageTemplateCreatePayload): Promise<DbMessage> {
    const id = await dbUtils.addMessage({
      id: payload.id,
      template: payload.template,
      subject: payload.subject ?? payload.template,
      content: payload.content,
      isActive: payload.isActive !== false,
      workflowId: payload.workflowId,
    });
    const stored = await db.messages.get(id);
    if (!stored) {
      throw new Error('Failed to create message template');
    }
    return stored;
  }

  async update(id: string, payload: MessageTemplateUpdatePayload): Promise<DbMessage | null> {
    const updates: Partial<DbMessage> = {
      ...(payload.template !== undefined ? { template: payload.template } : {}),
      ...(payload.subject !== undefined ? { subject: payload.subject ?? undefined } : {}),
      ...(payload.content !== undefined ? { content: payload.content } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
      ...(payload.workflowId !== undefined ? { workflowId: payload.workflowId || undefined } : {}),
      ...(payload.version !== undefined ? { version: payload.version } : {}),
    };
    await dbUtils.updateMessage(id, updates);
    const stored = await db.messages.get(id);
    return stored ?? null;
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteMessage(id);
  }

  async bulkUpsert(messages: Array<MessageTemplateCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const { addedIds, updatedIds } = await dbUtils.bulkUpsertMessages(messages.map(message => ({
      id: message.id,
      template: message.template,
      subject: message.subject ?? undefined,
      content: message.content,
      isActive: message.isActive !== false,
      workflowId: message.workflowId,
    })));
    return { addedIds, updatedIds };
  }
}

class LocalTodoProvider implements TodoDataProvider {
  async list(): Promise<DbTodo[]> {
    return dbUtils.getTodos();
  }

  async create(payload: TodoCreatePayload): Promise<DbTodo> {
    const id = await dbUtils.addTodo({
      id: payload.id,
      title: payload.title,
      completed: payload.completed ?? false,
      contactIds: payload.contactIds ?? [],
      dueDate: payload.dueDate ? new Date(payload.dueDate) : undefined,
      autoExecute: payload.autoExecute ?? false,
      executionConfig: payload.executionConfig,
      messageId: payload.messageId,
    });
    const stored = await db.todos.get(id);
    if (!stored) {
      throw new Error('Failed to create todo item');
    }
    return stored;
  }

  async update(id: string, payload: TodoUpdatePayload): Promise<DbTodo | null> {
    await dbUtils.updateTodo(id, {
      ...(payload.title !== undefined ? { title: payload.title } : {}),
      ...(payload.completed !== undefined ? { completed: payload.completed } : {}),
      ...(payload.contactIds !== undefined ? { contactIds: payload.contactIds } : {}),
      ...(payload.dueDate !== undefined ? { dueDate: payload.dueDate ? new Date(payload.dueDate) : undefined } : {}),
      ...(payload.autoExecute !== undefined ? { autoExecute: payload.autoExecute } : {}),
      ...(payload.executionConfig !== undefined ? { executionConfig: payload.executionConfig } : {}),
      ...(payload.executed !== undefined ? { executed: payload.executed } : {}),
      ...(payload.executedAt !== undefined ? { executedAt: payload.executedAt ? new Date(payload.executedAt) : undefined } : {}),
      ...(payload.executionError !== undefined ? { executionError: payload.executionError } : {}),
      ...(payload.messageId !== undefined ? { messageId: payload.messageId } : {}),
      ...(payload.version !== undefined ? { version: payload.version } : {}),
    });
    const stored = await db.todos.get(id);
    if (!stored) return null;

    // Normalize the result to ensure consistent data structure (like getTodos does)
    return normalizeTodoForUpdate(stored, { id: stored.id, contactIds: stored.contactIds });
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteTodo(id);
  }

  async bulkUpsert(todos: Array<TodoCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const { addedIds, updatedIds } = await dbUtils.bulkUpsertTodos(todos.map(todo => ({
      id: todo.id,
      title: todo.title,
      completed: todo.completed ?? false,
      contactIds: todo.contactIds ?? [],
      dueDate: todo.dueDate ? new Date(todo.dueDate) : undefined,
    })));
    return { addedIds, updatedIds };
  }
}

class LocalCampaignProvider implements CampaignDataProvider {
  async list(): Promise<DbCampaign[]> {
    return dbUtils.getCampaigns();
  }

  async get(id: string): Promise<DbCampaign | null> {
    return dbUtils.getCampaign(id);
  }

  async create(payload: CampaignCreatePayload|DbCampaign): Promise<DbCampaign> {
    const id = await dbUtils.addCampaign({
      id: payload.id,
      name: payload.name,
      messageId: payload.messageId != null ? String(payload.messageId) : null,
      contactIds: payload.contactIds ?? [],
      status: payload.status ?? 'draft',
      scheduledAt: payload.scheduledAt ? new Date(payload.scheduledAt) : undefined,
      messageMedia: payload.messageMedia ?? [],
      messageDelay: payload.messageDelay ?? 2000,
      messageContent: payload.messageContent,
      contactResults: payload.contactResults ?? [],
      version: payload.version ?? 1,
      ...(payload.guestChargedOn ? { guestChargedOn: payload.guestChargedOn } : {}),
      ...(payload.runId ? { runId: payload.runId } : {}),
    });
    const stored = await db.campaigns.get(id);
    if (!stored) {
      throw new Error('Failed to create campaign');
    }
    return stored;
  }

  async update(id: string, payload: CampaignUpdatePayload): Promise<DbCampaign | null> {
    const updates: Partial<DbCampaign> = {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.messageId !== undefined
        ? { messageId: payload.messageId != null ? String(payload.messageId) : null }
        : {}),
      ...(payload.contactIds !== undefined ? { contactIds: payload.contactIds } : {}),
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(payload.scheduledAt !== undefined ? { scheduledAt: payload.scheduledAt ? new Date(payload.scheduledAt) : undefined } : {}),
      ...(payload.completedAt !== undefined ? { completedAt: payload.completedAt ? new Date(payload.completedAt) : undefined } : {}),
      ...(payload.successCount !== undefined ? { successCount: payload.successCount } : {}),
      ...(payload.failedCount !== undefined ? { failedCount: payload.failedCount } : {}),
      ...(payload.contactResults !== undefined ? { contactResults: payload.contactResults } : {}),
      ...(payload.pausedAt !== undefined ? { pausedAt: payload.pausedAt ? new Date(payload.pausedAt) : undefined } : {}),
      ...(payload.resumedAt !== undefined ? { resumedAt: payload.resumedAt ? new Date(payload.resumedAt) : undefined } : {}),
      ...(payload.messageContent !== undefined ? { messageContent: payload.messageContent } : {}),
      ...(payload.messageMedia !== undefined ? { messageMedia: payload.messageMedia } : {}),
      ...(payload.messageDelay !== undefined ? { messageDelay: payload.messageDelay } : {}),
      ...(payload.failureReason !== undefined ? { failureReason: payload.failureReason } : {}),
      ...(payload.failedAt !== undefined ? { failedAt: payload.failedAt ? new Date(payload.failedAt) : undefined } : {}),
      ...(payload.guestChargedOn !== undefined ? { guestChargedOn: payload.guestChargedOn } : {}),
    };
    if (payload.version !== undefined) {
      updates.version = payload.version;
    }
    // The cloud does not have files that were not uploaded.
    if (updates.messageMedia) updates.messageMedia = withStoredFiles(updates.messageMedia, (await db.campaigns.get(id))?.messageMedia);

    await dbUtils.updateCampaign(id, updates);
    const stored = await db.campaigns.get(id);
    return stored ?? null;
  }

  async change(id: string, change: CampaignChange, { database = getCurrentDatabase(), localOnly = false }: CampaignChangeOptions = {}): Promise<DbCampaign | null> {
    return database.transaction('rw', database.campaigns, async transaction => {
      const campaign = await database.campaigns.get(id);
      const patch = campaign && change(campaign);
      if (patch) {
        (transaction as LocalChange).localOnly = localOnly;
        await database.campaigns.update(id, patch);
      }
      return (await database.campaigns.get(id)) ?? null;
    });
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteCampaign(id);
  }

  async start(id: string): Promise<DbCampaign | null> {
    await dbUtils.updateCampaign(id, {
      status: 'running',
      updatedAt: new Date()
    });

    return dbUtils.getCampaign(id);
  }

  async pause(id: string): Promise<DbCampaign | null> {
    await dbUtils.updateCampaign(id, {
      status: 'paused',
      pausedAt: new Date(),
      updatedAt: new Date()
    });

    return dbUtils.getCampaign(id);
  }

  async resume(id: string): Promise<DbCampaign | null> {

    await dbUtils.updateCampaign(id, {
      status: 'running',
      resumedAt: new Date(),
      updatedAt: new Date()
    });

    return dbUtils.getCampaign(id);
  }

  async cancel(id: string): Promise<DbCampaign | null> {
    await dbUtils.updateCampaign(id, {
      status: 'cancelled',
      updatedAt: new Date()
    });

    return dbUtils.getCampaign(id);
  }

  async bulkUpsert(campaigns: Array<CampaignCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return await dbUtils.bulkUpsertCampaigns(campaigns.map(campaign => ({
      id: campaign.id,
      name: campaign.name,
      messageId: campaign.messageId != null ? String(campaign.messageId) : null,
      contactIds: campaign.contactIds ?? [],
      status: campaign.status ?? 'draft',
      scheduledAt: campaign.scheduledAt ? new Date(campaign.scheduledAt) : undefined,
      messageContent: campaign.messageContent,
      messageMedia: campaign.messageMedia ?? [],
      messageDelay: campaign.messageDelay ?? 2000,
    })));
  }
}

class LocalSettingsProvider implements SettingsDataProvider {
  async list(): Promise<DbSetting[]> {
    return dbUtils.getSettings();
  }

  async get(key: string): Promise<DbSetting | null> {
    try {
      const setting = await db.settings.get(key);
      return setting || null;
    } catch (error) {
      debugLogger.error(`Failed to get setting: ${key}`, error);
      return null;
    }
  }

  async set(key: string, value: any): Promise<DbSetting> {
    await dbUtils.setSetting(key, value);
    const setting = await db.settings.get(key);
    if (!setting) {
      throw new Error('Failed to set setting');
    }
    return setting;
  }

  async delete(key: string): Promise<void> {
    await dbUtils.deleteSetting(key);
  }

  async bulkUpsert(settings: Array<SettingCreatePayload>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertSettings(settings);
  }
}

class LocalActionProvider implements ActionDataProvider {
  async list(): Promise<DbAction[]> {
    return dbUtils.getActions();
  }

  async listFrontend(): Promise<DbAction[]> {
    const allActions = await dbUtils.getActions();
    // Only return actions with label 'frontend'
    return allActions.filter(action => action.label === 'frontend');
  }

  async get(id: string): Promise<DbAction | null> {
    return dbUtils.getAction(id);
  }

  async create(payload: ActionCreatePayload): Promise<DbAction> {
    const action = await dbUtils.addAction({
      ...payload,
      checked: payload.checked ?? 0,
      isDefault: payload.isDefault ?? false,
    } as DbAction);
    if (!action) {
      throw new Error('Failed to create action');
    }
    return action;
  }

  async update(id: string, payload: ActionUpdatePayload): Promise<DbAction | null> {
    await dbUtils.updateAction(id, {
      ...payload,
      updatedAt: payload.updatedAt ? new Date(payload.updatedAt) : undefined,
    });
    return this.get(id);
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteAction(id);
  }

  async getDefaults(): Promise<DbAction[]> {
    // This might need a remote call or a static list if defaults are not in the local DB
    return ActionsConfig.getDefaultActions().map(action => ({
      id: action.name,
      name: action.name,
      action: action.action,
      checked: action.checked ?? 0,
      isDefault: false,
      icon: action.icon ?? '',
      label: action.label ?? '',
      description: action.description ?? '',
      priority: 0,
      version: 0,
    }));
  }

  async bulkUpsert(actions: Array<ActionCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertActions(actions.map(action => ({
      id: action.id || '',
      name: action.name || '',
      action: action.action || '',
      checked: action.checked || 0,
      isDefault: action.isDefault || false,
      icon: action.icon || '',
      label: action.label || '',
      description: action.description || '',
      priority: action.priority || 0,
    })));
  }
}

class LocalTimeBasedRepliesProvider implements TimeBasedRepliesDataProvider {
  async list(): Promise<DbTimeBasedReply[]> {
    return dbUtils.getAllTimeBasedReplies();
  }

  async get(id: string): Promise<DbTimeBasedReply | null> {
    try {
      const reply = await db.timeBasedReplies.get(id);
      return reply || null;
    } catch (error) {
      debugLogger.error(`Failed to get time-based reply: ${id}`, error);
      return null;
    }
  }

  async create(payload: TimeBasedReplyCreatePayload): Promise<DbTimeBasedReply> {
    const id = await dbUtils.addTimeBasedReply({
      id: payload.id,
      name: payload.name,
      startTime: payload.startTime,
      endTime: payload.endTime,
      message: payload.message,
      daysOfWeek: payload.daysOfWeek,
      enabled: payload.enabled !== false,
      version: payload.version || 0,
    });
    const stored = await db.timeBasedReplies.get(id);
    if (!stored) {
      throw new Error('Failed to create time-based reply');
    }
    return stored;
  }

  async update(id: string, payload: TimeBasedReplyUpdatePayload): Promise<DbTimeBasedReply | null> {
    const updates: Partial<DbTimeBasedReply> = {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.startTime !== undefined ? { startTime: payload.startTime } : {}),
      ...(payload.endTime !== undefined ? { endTime: payload.endTime } : {}),
      ...(payload.message !== undefined ? { message: payload.message } : {}),
      ...(payload.daysOfWeek !== undefined ? { daysOfWeek: payload.daysOfWeek } : {}),
      ...(payload.enabled !== undefined ? { enabled: payload.enabled } : {}),
      ...(payload.version !== undefined ? { version: payload.version } : {}),
    };

    await dbUtils.updateTimeBasedReply(id, updates);
    const stored = await db.timeBasedReplies.get(id);
    return stored ?? null;
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteTimeBasedReply(id);
  }

  async getActive(): Promise<DbTimeBasedReply[]> {
    return dbUtils.getActiveTimeBasedReplies();
  }

  async bulkUpsert(replies: Array<TimeBasedReplyCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertTimeBasedReplies(replies.map(reply => ({
      id: reply.id,
      name: reply.name,
      startTime: reply.startTime,
      endTime: reply.endTime,
      message: reply.message,
      daysOfWeek: reply.daysOfWeek,
      enabled: reply.enabled !== false,
    })));
  }

}

class LocalCustomTagProvider implements CustomTagDataProvider {
  async list(): Promise<DbCustomTag[]> {
    return dbUtils.getCustomTags();
  }

  async get(id: string): Promise<DbCustomTag | null> {
    try {
      const tag = await db.customTags.get(id);
      return tag || null;
    } catch (error) {
      debugLogger.error(`Failed to get custom tag: ${id}`, error);
      return null;
    }
  }

  async create(payload: CustomTagCreatePayload): Promise<DbCustomTag> {
    const id = await dbUtils.addCustomTag({
      id: payload.id,
      name: payload.name,
      color: payload.color,
    } as DbCustomTag);
    const stored = await db.customTags.get(id);
    if (!stored) {
      throw new Error('Failed to create custom tag');
    }
    return stored;
  }

  async update(id: string, payload: CustomTagUpdatePayload): Promise<DbCustomTag | null> {
    const updates: Partial<DbCustomTag> = {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.color !== undefined ? { color: payload.color } : {}),
    };

    await dbUtils.updateCustomTag(id, updates);
    const stored = await db.customTags.get(id);
    return stored ?? null;
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteCustomTag(id);
  }

  async getByName(name: string): Promise<DbCustomTag | null> {
    try {
      const tag = await dbUtils.getCustomTagByName(name);
      return tag || null;
    } catch (error) {
      debugLogger.error(`Failed to get custom tag by name: ${name}`, error);
      return null;
    }
  }

  async bulkUpsert(tags: Array<CustomTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertCustomTags(tags.map(tag => ({
      id: tag.id,
      name: tag.name,
      color: tag.color,
      version: tag.version,
    })));
  }
}

class LocalAIAnalysisReportProvider implements AIAnalysisReportDataProvider {
  async list(limit?: number): Promise<DbAIAnalysisReport[]> {
    const reports = await db.aiAnalysisReports
      .orderBy('createdAt')
      .reverse()
      .toArray();
    return limit ? reports.slice(0, limit) : reports;
  }

  async get(id: string): Promise<DbAIAnalysisReport | null> {
    try {
      const report = await db.aiAnalysisReports.get(id);
      return report || null;
    } catch (error) {
      debugLogger.error(`Failed to get AI analysis report: ${id}`, error);
      return null;
    }
  }

  async create(payload: AIAnalysisReportCreatePayload): Promise<DbAIAnalysisReport> {
    const id = payload.id || authService.generateUniqueId('report');
    const now = new Date();

    const report: DbAIAnalysisReport = {
      id,
      title: payload.title,
      description: payload.description || '',
      promptId: payload.promptId,
      promptName: payload.promptName,
      promptType: payload.promptType,
      contacts: payload.contacts,
      messageCount: payload.messageCount,
      results: payload.results,
      contactDetails: payload.contactDetails,
      markdownContent: payload.markdownContent, // Add markdownContent field
      status: payload.status || 'completed',
      error: payload.error,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await db.aiAnalysisReports.add(report);
    const stored = await db.aiAnalysisReports.get(id);
    if (!stored) {
      throw new Error('Failed to create AI analysis report');
    }
    return stored;
  }

  async update(id: string, payload: AIAnalysisReportUpdatePayload): Promise<void> {
    const updates: Partial<DbAIAnalysisReport> = {
      ...(payload.title !== undefined ? { title: payload.title } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(payload.error !== undefined ? { error: payload.error } : {}),
      ...(payload.results !== undefined ? { results: payload.results } : {}),
      ...(payload.contactDetails !== undefined ? { contactDetails: payload.contactDetails } : {}),
      ...(payload.markdownContent !== undefined ? { markdownContent: payload.markdownContent } : {}), // Add markdownContent support
      updatedAt: new Date(),
    };

    await db.aiAnalysisReports.update(id, updates);
  }

  async delete(id: string): Promise<boolean> {
    try {
      await db.aiAnalysisReports.delete(id);
      return true;
    } catch (error) {
      debugLogger.error(`Failed to delete AI analysis report: ${id}`, error);
      return false;
    }
  }

  async bulkUpsert(reports: Array<AIAnalysisReportCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertAIAnalysisReports(reports.map(report => ({
      id: report.id,
      title: report.title,
      description: report.description,
      promptId: report.promptId,
      promptName: report.promptName,
      promptType: report.promptType,
      contacts: report.contacts,
      messageCount: report.messageCount,
      results: report.results,
      contactDetails: report.contactDetails,
      markdownContent: report.markdownContent, // Add markdownContent field
      status: report.status,
      error: report.error,
    })));
  }
}

class LocalAIPromptProvider implements AIPromptDataProvider {
  async list(): Promise<DbAIPrompt[]> {
    return db.aiPrompts.toArray();
  }

  async get(id: string): Promise<DbAIPrompt | null> {
    try {
      const prompt = await db.aiPrompts.get(id);
      return prompt || null;
    } catch (error) {
      debugLogger.error(`Failed to get AI prompt: ${id}`, error);
      return null;
    }
  }

  async create(payload: AIPromptCreatePayload): Promise<DbAIPrompt> {
    const id = payload.id || authService.generateUniqueId('prompt');
    const now = new Date();

    const prompt: DbAIPrompt = {
      id,
      name: payload.name,
      content: payload.content,
      type: payload.type,
      description: payload.description || '',
      isBuiltIn: payload.isBuiltIn || false,
      isActive: payload.isActive !== false,
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await db.aiPrompts.add(prompt);
    const stored = await db.aiPrompts.get(id);
    if (!stored) {
      throw new Error('Failed to create AI prompt');
    }
    return stored;
  }

  async update(id: string, payload: AIPromptUpdatePayload): Promise<void> {
    const updates: Partial<DbAIPrompt> = {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.content !== undefined ? { content: payload.content } : {}),
      ...(payload.type !== undefined ? { type: payload.type } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
      updatedAt: new Date(),
    };

    await db.aiPrompts.update(id, updates);
  }

  async delete(id: string): Promise<boolean> {
    try {
      await db.aiPrompts.delete(id);
      return true;
    } catch (error) {
      debugLogger.error(`Failed to delete AI prompt: ${id}`, error);
      return false;
    }
  }

  async bulkUpsert(prompts: Array<AIPromptCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return dbUtils.bulkUpsertAIPrompts(prompts.map(prompt => ({
      id: prompt.id,
      name: prompt.name,
      content: prompt.content,
      type: prompt.type,
      description: prompt.description,
      isBuiltIn: prompt.isBuiltIn,
      isActive: prompt.isActive,
    })));
  }
}

/** Another upload or window has just created an entry for the file. */
export class MediaListedError extends Error {
  constructor(readonly entry: DbMedia) { super('The file is listed already'); }
}

class LocalMediaProvider implements MediaDataProvider {
  async list(filter: MediaFilter = {}): Promise<DbMedia[]> {
    return await dbUtils.getMedia({
      search: filter.search,
      type: filter.type,
      chatId: filter.chatId,
      messageId: filter.messageId,
      sortBy: filter.sortBy,
      sortOrder: filter.sortOrder,
      limit: filter.limit,
      offset: filter.offset,
      checksum: filter.checksum
    });
  }

  async get(id: string): Promise<DbMedia | null> {
    return await dbUtils.getMediaById(id);
  }

  /** Throws a `MediaListedError` if the same file is listed already. */
  async create(payload: DbMedia): Promise<DbMedia> {
    const id = payload.id || authService.generateUniqueId('media');
    const entry = await dbUtils.createMedia({ ...payload, id }, true);
    if (entry.id !== id) throw new MediaListedError(entry);
    return entry;
  }

  async update(id: string, payload: Partial<DbMedia>): Promise<DbMedia> {
    return await dbUtils.updateMedia(id, payload);
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteMedia(id);
  }

  async incrementUsageCount(id: string): Promise<void> {
    await dbUtils.incrementMediaUsageCount(id);
  }

  async bulkUpsert(media: Array<MediaCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const mediaFiles = media.map(m => ({
      id: m.id,
      name: m.name,
      originalName: m.originalName,
      type: m.type,
      size: m.size,
      url: m.url,
      localPath: m.localPath,
      mimeType: m.mimeType,
      chatId: m.chatId,
      messageId: m.messageId,
      width: m.width,
      height: m.height,
      duration: m.duration,
      tags: m.tags || [],
      description: m.description,
      thumbnailUrl: m.thumbnailUrl,
      checksum: (m as any).checksum
    }));

    return await dbUtils.bulkUpsertMedia(mediaFiles);
  }

  async getStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    typeDistribution: Record<string, number>;
    recentlyUsed: number;
  }> {
    return await dbUtils.getMediaStats();
  }

  async getByChatId(chatId: string): Promise<DbMedia[]> {
    return await dbUtils.getMedia({ chatId });
  }

  async search(query: string): Promise<DbMedia[]> {
    return await dbUtils.getMedia({ search: query });
  }
}

class LocalMediaTagProvider implements MediaTagDataProvider {
  async list(): Promise<DbMediaTag[]> {
    return await dbUtils.getMediaTags();
  }

  async get(id: string): Promise<DbMediaTag | null> {
    return await dbUtils.getMediaTag(id);
  }

  async getByName(name: string): Promise<DbMediaTag | null> {
    const tag = await dbUtils.getMediaTagByName(name);
    return tag || null;
  }

  async create(payload: MediaTagCreatePayload): Promise<DbMediaTag> {
    return await dbUtils.addMediaTag({
      id: payload.id,
      name: payload.name,
      color: payload.color,
      usageCount: payload.usageCount || 0,
      version: payload.version || 1,
    });
  }

  async update(id: string, payload: MediaTagUpdatePayload): Promise<DbMediaTag | null> {
    return await dbUtils.updateMediaTag(id, {
      name: payload.name,
      color: payload.color,
      version: payload.version || 1,
      usageCount: payload.usageCount || 0,
    });
  }

  async upsert(id: string, payload: MediaTagCreatePayload): Promise<DbMediaTag | null> {
    const existingTag = await this.get(id);
    if (existingTag) {
      return await this.update(id, payload);
    } else {
      return await this.create({ id, ...payload });
    }
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteMediaTag(id);
  }

  async incrementUsage(id: string): Promise<void> {
    await dbUtils.incrementMediaTagUsage(id);
  }

  async bulkUpsert(tags: Array<MediaTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const tagData = tags.map(t => ({
      id: t.id,
      name: t.name,
      color: t.color,
      usageCount: t.usageCount || 0,
      version: t.version || 1
    }));

    return await dbUtils.bulkUpsertMedia(tagData);
  }

  async getPopular(limit?: number): Promise<DbMediaTag[]> {
    const tags = await dbUtils.getMediaTags();
    return tags.sort((a: DbMediaTag, b: DbMediaTag) => b.usageCount - a.usageCount).slice(0, limit);
  }
}

class LocalCallLogProvider implements CallLogDataProvider {
  async list(filter: CallLogFilter = {}): Promise<DbCallLog[]> {
    return dbUtils.getCallLogs(filter);
  }

  async bulkUpsert(logs: DbCallLog[]): Promise<{ addedIds: string[]; updatedIds: string[]; needSyncLogs: DbCallLog[] }> {
    return dbUtils.bulkUpsertCallLogs(logs);
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deleteCallLog(id);
  }

  async get(id: string): Promise<DbCallLog | null> {
    return dbUtils.getCallLogById(id);
  }
}

class LocalPluginProvider implements PluginDataProvider {
  async list(): Promise<DbPlugin[]> {
    return dbUtils.getPlugins();
  }

  async get(id: string): Promise<DbPlugin | null> {
    try {
      const plugin = await dbUtils.getPlugin(id);
      return plugin || null;
    } catch (error) {
      debugLogger.error(`Failed to get plugin: ${id}`, error);
      return null;
    }
  }

  async create(payload: PluginCreatePayload): Promise<DbPlugin> {
    const id = await dbUtils.addPlugin({
      id: payload.id,
      name: payload.name,
      icon: payload.icon || '🔌',
      actionId: payload.actionId,
      syncActionId: payload.syncActionId,
      scope: payload.scope,
      position: payload.position,
      enabled: payload.enabled ?? true,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: payload.version ?? 1,
    } as DbPlugin);

    const stored = await dbUtils.getPlugin(id);
    if (!stored) {
      throw new Error('Failed to create plugin');
    }
    return stored;
  }

  async update(id: string, payload: PluginUpdatePayload): Promise<DbPlugin | null> {
    const updates: Partial<DbPlugin> = {
      ...(payload.name !== undefined && { name: payload.name }),
      ...(payload.icon !== undefined && { icon: payload.icon }),
      ...(payload.actionId !== undefined && { actionId: payload.actionId }),
      ...(payload.syncActionId !== undefined && { syncActionId: payload.syncActionId }),
      ...(payload.scope !== undefined && { scope: payload.scope }),
      ...(payload.position !== undefined && { position: payload.position }),
      ...(payload.enabled !== undefined && { enabled: payload.enabled }),
      ...(payload.version !== undefined && { version: payload.version }),
      updatedAt: new Date(),
    };

    await dbUtils.updatePlugin(id, updates);
    const stored = await dbUtils.getPlugin(id);
    return stored ?? null;
  }

  async delete(id: string): Promise<void> {
    await dbUtils.deletePlugin(id);
  }

  async toggle(id: string, enabled: boolean): Promise<DbPlugin> {
    await dbUtils.togglePlugin(id, enabled);
    const plugin = await dbUtils.getPlugin(id);
    if (!plugin) {
      throw new Error('Plugin not found after toggle');
    }
    return plugin;
  }

  async bulkUpsert(plugins: Array<PluginCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    for (const pluginData of plugins) {
      const existing = await this.get(pluginData.id!);
      if (existing) {
        await this.update(pluginData.id!, pluginData);
        updatedIds.push(pluginData.id!);
      } else {
        await this.create(pluginData);
        addedIds.push(pluginData.id!);
      }
    }

    return { addedIds, updatedIds };
  }
}

export const localDataProvider = {
  contacts: new LocalContactProvider(),
  knowledge: new LocalKnowledgeProvider(),
  messages: new LocalMessageProvider(),
  todos: new LocalTodoProvider(),
  campaigns: new LocalCampaignProvider(),
  settings: new LocalSettingsProvider(),
  timeBasedReplies: new LocalTimeBasedRepliesProvider(),
  actions: new LocalActionProvider(),
  customTags: new LocalCustomTagProvider(),
  aiAnalysisReports: new LocalAIAnalysisReportProvider(),
  aiPrompts: new LocalAIPromptProvider(),
  media: new LocalMediaProvider(),
  mediaTags: new LocalMediaTagProvider(),
  callLogs: new LocalCallLogProvider(),
  plugins: new LocalPluginProvider(),
};
