import type { CustomData, DbContact, DbKnowledgeEntry, DbMessage, DbTodo, DbCampaign, DbAction, DbSetting, DbTimeBasedReply, WAContact, DbCustomTag, DbAIAnalysisReport, DbAIPrompt, DbMedia, DbMediaTag, DbCallLog, DbPlugin, RequestOptions } from '../../types/whatsapp';
import { withoutLocalFiles } from '../campaignMedia';
import { debugLogger } from '../../utils/debug';
import { withoutBlockedText } from '../../utils/blockedContact';
import { uploadsFrom } from '../../utils/groupSync';
import { typedNames, withoutUnsetMark } from '../../utils/ownContacts';
import { DefaultCustomData} from '../../utils/functions';
import { apiClient, APIError } from '../apiClient';
import { dbUtils } from '../../utils/database';
import { currentAccount } from '../currentAccount';
import { isFilled, personFields } from '../../utils/database/hooks';
import { isDeletedInCloud, noteInCloud } from '../sync/cloudDeletedContacts';
import { noteSkipped, skippedKey } from '../sync/skippedContacts';
import { waitingChanges, waitingFields } from '../sync/deletedHere';
import { localDataProvider } from './localProvider';
import { sameAccount, sendEach } from './ownRequests';
import type {
  ContactDataProvider,
  ContactFilter,
  ContactSyncOptions,
  ContactUpdateOptions,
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
  CampaignUpdatePayload,
  ActionDataProvider,
  ActionCreatePayload,
  ActionUpdatePayload,
  SettingsDataProvider,
  SettingCreatePayload,
  TimeBasedRepliesDataProvider,
  RemoteTimeBasedReply,
  TimeBasedReplyCreatePayload,
  TimeBasedReplyUpdatePayload,
  CustomTagDataProvider,
  CustomTagCreatePayload,
  CustomTagUpdatePayload,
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
  TodoExecutionConfig,
} from './types';

/**
 * These requests run in the background after the change is saved on this device. A failed one goes
 * to the sync queue, so it shows no error message.
 */
const quiet = <TBody>(options?: RequestOptions<TBody>): RequestOptions<TBody> =>
  ({ suppressErrorToast: true, keepPaywallEvent: true, ...options });

const cloud = {
  request: <TResponse, TBody = unknown>(path: string, options?: RequestOptions<TBody>) =>
    apiClient.request<TResponse, TBody>(path, quiet(options)),
  requestWithPagination: <TResponse, TBody = unknown>(path: string, options?: RequestOptions<TBody>) =>
    apiClient.requestWithPagination<TResponse, TBody>(path, quiet(options)),
};

/** For a request that somebody waits for: it fails when the answer is not there in time, whatever holds it up. */
export async function answerInTime<T>(ask: (signal: AbortSignal) => Promise<T>, ms = 15_000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('The cloud did not answer in time'));
    }, ms);
  });
  try {
    return await Promise.race([ask(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * For a creation whose first request may have been completed: the server would store the record
 * twice. While it waited, the user can have changed or deleted the record, so it is read last.
 */
async function createIfMissing<T>(path: string, read: () => Promise<T | null | undefined>, create: (record: T) => Promise<unknown>): Promise<void> {
  const still = sameAccount();
  const missing = await cloud.request(path).then(() => false, error => {
    if (error instanceof APIError && error.status === 404) return true;
    throw error;
  });
  const record = missing ? await read() : null;
  // Otherwise the answer can be about another account.
  still();
  if (record) await create(record);
}

type RemoteContactResponse = Omit<DbContact, 'createdAt' | 'updatedAt'> & {
  createdAt?: string | null;
  updatedAt?: string | null;
  /** The contact was deleted in the cloud, and this edit brought it back with the new content only. */
  restored?: boolean;
};

type SyncContactPayload = {
  id: string;
  payload: {
    contactInfo: WAContact;
    customData: CustomData;
    isActive: boolean;
  };
  updatedAt: string;
  version: number;
  deleted: boolean;
};

type SyncContactResponseItem = {
  id: string;
  payload: {
    contactInfo: WAContact;
    customData: CustomData;
    isActive?: boolean;
  };
  updatedAt: string;
  version: number;
  deleted: boolean;
};

type SyncPushResponse = {
  synced: SyncContactResponseItem[];
  conflicts: SyncContactResponseItem[];
};

interface KnowledgeDto {
  id: string;
  title: string;
  answer: string;
  tags?: string[];
  updatedAt: string;
  version: number;
  source?: string;
  deleted?: boolean;
}

interface MessageDto {
  id: string;
  template: string;
  subject?: string | null;
  content: string;
  isActive?: boolean;
  updatedAt: string;
  version: number;
  deleted?: boolean;
}

interface TodoDto {
  id: string;
  title: string;
  completed: boolean;
  contactIds?: string[];
  dueDate?: string | null;
  updatedAt: string;
  version: number;
  deleted?: boolean;
  // Auto-execution fields
  autoExecute?: boolean;
  executionConfig?: TodoExecutionConfig;
  executed?: boolean;
  executedAt?: string | null;
  executionError?: string;
  // Message link field
  messageId?: string;
}

interface AIAnalysisReportDto {
  id: string;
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
  updatedAt: string;
  version: number;
  deleted?: boolean;
}

interface AIPromptDto {
  id: string;
  name: string;
  content: string;
  type: 'sentiment' | 'topic' | 'behavior' | 'custom';
  description?: string;
  isBuiltIn?: boolean;
  isActive?: boolean;
  usageCount?: number;
  updatedAt: string;
  version: number;
  deleted?: boolean;
}

interface CampaignDto {
  id: string;
  name: string;
  messageId?: string;
  contactIds?: string[];
  status: 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';
  scheduledAt?: string | null;
  completedAt?: string | null;
  successCount: number;
  failedCount: number;
  messageContent?: string;
  messageMedia?: string[];
  messageDelay: number;
  failureReason?: string;
  failedAt?: string | null;
  pausedAt?: string | null;
  resumedAt?: string | null;
  contactResults?: Record<string, any>;
  updatedAt: string;
  version: number;
  deleted?: boolean;
  createdAt: string;
}

const deserializeContact = (contact: RemoteContactResponse): DbContact => ({
  ...contact,
  createdAt: contact.createdAt ? new Date(contact.createdAt) : undefined,
  updatedAt: contact.updatedAt ? new Date(contact.updatedAt) : undefined,
});

const cloneCustomData = (data: CustomData): CustomData =>
  JSON.parse(JSON.stringify(data ?? {})) as CustomData;

const mergeWithDefaults = (data?: CustomData): CustomData => {
  const defaults = DefaultCustomData();
  const merged: CustomData = {
    ...defaults,
    ...(data ?? {}),
  };

  if (Array.isArray(data?.customTags)) {
    merged.customTags = [...data.customTags];
  } else if (Array.isArray(defaults.customTags)) {
    merged.customTags = [...defaults.customTags];
  } else if (!merged.customTags) {
    merged.customTags = [];
  }

  return merged;
};

const prepareSyncContact = (
  contact: WAContact,
  customData: CustomData,
  version: number,
  isBlocked?: boolean,
  from?: number | null
): SyncContactPayload => ({
  id: contact.id,
  payload: withoutBlockedText({
    contactInfo: withoutUnsetMark(contact),
    customData,
    isActive: true,
  }, isBlocked, from),
  updatedAt: new Date().toISOString(),
  version,
  deleted: false,
});

const toDbKnowledgeEntry = (entry: KnowledgeDto): DbKnowledgeEntry => ({
  id: entry.id,
  title: entry.title,
  answer: entry.answer,
  tags: Array.isArray(entry.tags) ? entry.tags : [],
  createdAt: entry.updatedAt ? new Date(entry.updatedAt) : new Date(),
  updatedAt: entry.updatedAt ? new Date(entry.updatedAt) : new Date(),
  version: entry.version ?? 1,
});

const toDbMessage = (message: MessageDto): DbMessage => {
  return {
    id: message.id,
    template: message.template,
    subject: message.subject ?? undefined,
    content: message.content,
    isActive: message.isActive !== false,
    createdAt: message.updatedAt ? new Date(message.updatedAt) : new Date(),
    updatedAt: message.updatedAt ? new Date(message.updatedAt) : new Date(),
    version: message.version ?? 1,
  };
};

const toDbTodo = (todo: TodoDto): DbTodo & { deleted?: boolean } => {
  return {
    id: todo.id,
    title: todo.title,
    completed: todo.completed,
    contactIds: Array.isArray(todo.contactIds) ? todo.contactIds : [],
    dueDate: todo.dueDate ? new Date(todo.dueDate) : undefined,
    createdAt: undefined, // API doesn't provide createdAt, set to undefined
    updatedAt: todo.updatedAt ? new Date(todo.updatedAt) : new Date(),
    version: todo.version ?? 1,
    autoExecute: todo.autoExecute,
    executionConfig: todo.executionConfig,
    executed: todo.executed,
    executedAt: todo.executedAt ? new Date(todo.executedAt) : undefined,
    executionError: todo.executionError,
    messageId: todo.messageId,
    ...(todo.deleted ? { deleted: true } : {}),
  };
};

const toDbAIAnalysisReport = (report: AIAnalysisReportDto): DbAIAnalysisReport => {
  return {
    id: report.id,
    title: report.title,
    description: report.description || '',
    promptId: report.promptId,
    promptName: report.promptName,
    promptType: report.promptType,
    contacts: report.contacts,
    messageCount: report.messageCount,
    results: report.results,
    contactDetails: report.contactDetails,
    markdownContent: report.markdownContent,
    status: report.status || 'completed',
    error: report.error,
    createdAt: report.updatedAt ? new Date(report.updatedAt) : new Date(),
    updatedAt: report.updatedAt ? new Date(report.updatedAt) : new Date(),
    version: report.version ?? 1,
  };
};

const toDbAIPrompt = (prompt: AIPromptDto): DbAIPrompt => {
  return {
    id: prompt.id,
    name: prompt.name,
    content: prompt.content,
    type: prompt.type,
    description: prompt.description || '',
    isBuiltIn: prompt.isBuiltIn || false,
    isActive: prompt.isActive !== false,
    usageCount: prompt.usageCount || 0,
    createdAt: prompt.updatedAt ? new Date(prompt.updatedAt) : new Date(),
    updatedAt: prompt.updatedAt ? new Date(prompt.updatedAt) : new Date(),
    version: prompt.version ?? 1,
  };
};

const toDbCampaign = (campaign: CampaignDto): DbCampaign => {
  return {
    id: campaign.id,
    name: campaign.name,
    messageId: campaign.messageId ? campaign.messageId || null : null,
    contactIds: Array.isArray(campaign.contactIds) ? campaign.contactIds : [],
    status: campaign.status,
    scheduledAt: campaign.scheduledAt ? new Date(campaign.scheduledAt) : undefined,
    completedAt: campaign.completedAt ? new Date(campaign.completedAt) : undefined,
    successCount: campaign.successCount || 0,
    failedCount: campaign.failedCount || 0,
    messageContent: campaign.messageContent,
    messageMedia: Array.isArray(campaign.messageMedia) ? campaign.messageMedia.map(media =>
      typeof media === 'string' ? { id: media, type: 'unknown', name: media, data: '', caption: '' } : media
    ) : undefined,
    messageDelay: campaign.messageDelay || 2000,
    failureReason: campaign.failureReason,
    failedAt: campaign.failedAt ? new Date(campaign.failedAt) : undefined,
    pausedAt: campaign.pausedAt ? new Date(campaign.pausedAt) : undefined,
    resumedAt: campaign.resumedAt ? new Date(campaign.resumedAt) : undefined,
    contactResults: Array.isArray(campaign.contactResults) ? campaign.contactResults : [],
    createdAt: campaign.updatedAt ? new Date(campaign.updatedAt) : new Date(),
    updatedAt: campaign.updatedAt ? new Date(campaign.updatedAt) : new Date(),
    version: campaign.version ?? 1,
  };
};

/** Whether a contact is blocked now, as far as this device knows. */
const isBlockedHere = async (id: string, contactInfo?: WAContact): Promise<boolean | undefined> => {
  const still = sameAccount();
  const contact = await localDataProvider.contacts.get(id);
  still();
  return contact?.contactInfo?.isContactBlocked ?? contactInfo?.isContactBlocked;
};

const sorted = (_: string, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value);
/** The database of the server gives the keys of an object back in another order. */
const isSameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);

class RemoteContactProvider implements ContactDataProvider {
  async list(filter: ContactFilter = {}): Promise<DbContact[]> {
    const searchParams = new URLSearchParams();
    if (filter.search) {
      searchParams.set('search', filter.search);
    }
    if (filter.limit != null) {
      searchParams.set('limit', String(filter.limit));
    }
    if (filter.offset != null) {
      searchParams.set('offset', String(filter.offset));
    }

    const suffix = searchParams.toString();
    const path = suffix ? `/user/contacts?${suffix}` : '/user/contacts';
    const response = await cloud.request<RemoteContactResponse[]>(path);
    return response.data!.map(deserializeContact);
  }

  async get(id: string): Promise<DbContact | null> {
    if (!id) {
      return null;
    }

    const account = currentAccount();
    try {
      const response = await cloud.request<RemoteContactResponse>(
        `/user/contacts/${encodeURIComponent(id)}`
      );
      if (!response.data) {
        return null;
      }
      noteInCloud(account, response.data.id, false);
      return deserializeContact(response.data);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async create(contact: Partial<DbContact>): Promise<DbContact> {
    if (!contact.id || !contact.contactInfo) {
      throw new Error('Remote provider requires contact.id and contact.contactInfo');
    }

    const payload = withoutBlockedText({
      id: contact.id,
      contactInfo: contact.contactInfo,
      customData: mergeWithDefaults(contact.customData),
      isActive: contact.isActive ?? true,
    }, await isBlockedHere(contact.id, contact.contactInfo), await uploadsFrom(contact.id));

    const account = currentAccount();
    try {
      const response = await cloud.request<RemoteContactResponse, typeof payload>(
        '/user/contacts',
        {
          method: 'POST',
          body: payload,
        }
      );

      const saved = response.data!;
      noteInCloud(account, contact.id, false);
      if (contact.contactInfo.isManual) await this.addTyped(contact, saved);
      return deserializeContact(saved);
    } catch (error) {
      // Deleted in the cloud, and a new message is no reason to add it again. An edit of the user or the next sync
      // decides what becomes of it.
      if (error instanceof APIError && error.status === 404) {
        noteInCloud(account, contact.id, true);
        return contact as DbContact;
      }
      throw error;
    }
  }

  /** The cloud leaves a contact as it is that it already has. So what the user typed is sent as an edit of it. */
  private async addTyped(contact: Partial<DbContact>, saved: RemoteContactResponse): Promise<void> {
    const differs = (from: any, to: any) => (field: string) => {
      const value = from?.[field];
      return isFilled(value) && !isSameValue(value, to?.[field]);
    };
    const pick = (from: any, fields: string[]) => Object.fromEntries(fields.map(field => [field, from[field]]));
    const fields = personFields(contact.customData).filter(differs(contact.customData, saved.customData));
    const info = { ...typedNames(contact.contactInfo), isManual: true };
    const infoFields = Object.keys(info).filter(differs(info, saved.contactInfo));
    if (fields.length + infoFields.length === 0) return;
    await this.update(contact.id!, pick(contact.customData, fields), infoFields.length ? pick(info, infoFields) as WAContact : undefined,
      { former: { version: 0, customTags: [] } });
  }

  /** `former` is what this device had before the first of the changes. */
  async update(
    id: string,
    payload: Partial<DbContact['customData']>,
    contactInfo?: WAContact,
    { former, keepDeleted }: ContactUpdateOptions & { former?: { version: number; customTags: string[] } } = {}
  ): Promise<void> {
    if (personFields(payload).length === 0 && isDeletedInCloud(id)) return;
    const body = withoutBlockedText({
      ...(payload ? { customData: payload } : {}),
      ...(contactInfo ? { contactInfo: withoutUnsetMark(contactInfo) } : {}),
      // The cloud adds and removes only the difference. Its tags can have changed meanwhile.
      ...(payload?.customTags && former ? { formerTags: former.customTags } : {}),
      ...(keepDeleted ? { keepDeleted } : {}),
    }, contactInfo || payload?.lastMessage ? await isBlockedHere(id, contactInfo) : undefined, await uploadsFrom(id));
    const still = sameAccount();
    const account = currentAccount();
    const sent = await localDataProvider.contacts.get(id);
    still();
    const { data: saved } = await cloud.request<RemoteContactResponse, typeof body>(
      `/user/contacts/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body,
      }
    ).catch(error => {
      // This also is the answer for one that the cloud has never had. The next sync sends such a contact as a whole.
      if (error instanceof APIError && error.status === 404) noteInCloud(account, id, true);
      throw error;
    });
    noteInCloud(account, id, false);
    if (!saved?.version || personFields(payload).length === 0) return;
    still();
    if (saved.restored) {
      // Otherwise the next sync would send the former tags and notes that this device still has.
      // A field that was changed here once more stays as it is: that change is sent next, with the value it has here.
      const now = (await localDataProvider.contacts.get(id))?.customData as any;
      const unchanged = Object.fromEntries(Object.entries(payload).filter(([field, value]) => isSameValue(now?.[field], value)));
      const newer = personFields(payload).filter(field => !(field in unchanged));
      await dbUtils.replaceContactContent(id, saved.customData, saved.version, sent?.customData,
        [...new Set([...await waitingFields(id, unchanged), ...newer])]);
    } else if ((former?.version ?? 0) < saved.version) {
      // Every edit raised the version here, but the cloud counts them once, so the next sync would replace what others
      // changed there. One less than the cloud has: the sync takes that over.
      await dbUtils.setContactVersion(id, saved.version - 1);
    }
  }

  async delete(id: string): Promise<void> {
    await cloud.request<void, undefined>(`/user/contacts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async syncWhatsAppContacts(
    contacts: WAContact[],
    options: ContactSyncOptions = {}
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
    const total = contacts.length;
    if (total === 0) {
      return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    }

    options.onProgress?.({ current: 0, total, phase: 'loading-remote' });

    options.onProgress?.({ current: 0, total, phase: 'preparing' });

    const still = sameAccount();
    const account = currentAccount();
    const skipped = skippedKey();
    const prepared: SyncContactPayload[] = [];
    // A change that waits is sent by itself. The whole contact would replace what others changed in the cloud.
    const waits = await waitingChanges('contact');
    for (let i = 0; i < contacts.length; i++) {
      const contact = contacts[i];
      if (waits(contact.id)) {
        noteSkipped(skipped, contact);
        continue;
      }
      const localContact = await localDataProvider.contacts.get(contact.id);
      const baseCustomData = localContact?.customData;
      const merged = mergeWithDefaults(baseCustomData);
      const cloned = cloneCustomData(merged);
      
      const version = localContact?.version ?? 1;
      prepared.push(prepareSyncContact(contact, cloned, version,
        localContact?.contactInfo?.isContactBlocked ?? contact.isContactBlocked, await uploadsFrom(contact.id)));
      options.onProgress?.({
        current: i + 1,
        total,
        phase: 'preparing',
      });
    }

    const batchSize = Math.max(1, options.batchSize ?? 100);
    let syncedCount = 0;
    let addedCount = 0;
    let updatedCount = 0;

    options.onProgress?.({ current: 0, total, phase: 'syncing' });

    for (let i = 0; i < prepared.length; i += batchSize) {
      const batch = prepared.slice(i, i + batchSize);
      still();
      const response = await cloud.request<SyncPushResponse, { contacts: SyncContactPayload[] }>(
        '/user/sync/contacts',
        {
          method: 'POST',
          body: { contacts: batch },
        }
      );

      const synced = response.data?.synced ?? [];
      const conflicts = response.data?.conflicts ?? [];
      for (const { id, deleted } of [...synced, ...conflicts]) noteInCloud(account, id, !!deleted);
      for (const { id, deleted } of conflicts) if (!deleted) noteSkipped(skipped, contacts.find(contact => contact.id === id)!);
      syncedCount += synced.length;
      updatedCount = syncedCount;

      options.onProgress?.({
        current: Math.min(i + batch.length, total),
        total,
        phase: 'syncing',
      });
    }

    options.onProgress?.({ current: total, total, phase: 'completed' });

    return { syncedCount, addedCount, updatedCount };
  }

}

class RemoteKnowledgeProvider implements KnowledgeDataProvider {
  async list(): Promise<DbKnowledgeEntry[]> {
    const response = await cloud.request<{ entries: KnowledgeDto[] }>('/user/knowledge');
    const entries = response.data?.entries ?? [];
    return entries.map(toDbKnowledgeEntry);
  }

  async create(payload: KnowledgeEntryCreatePayload): Promise<DbKnowledgeEntry> {
    const response = await cloud.request<KnowledgeDto, KnowledgeEntryCreatePayload>(
      '/user/knowledge',
      {
        method: 'POST',
        body: payload,
      }
    );

    const entry = response.data!;
    return toDbKnowledgeEntry(entry);
  }

  async update(id: string, payload: KnowledgeEntryUpdatePayload): Promise<DbKnowledgeEntry | null> {
    try {
      const response = await cloud.request<KnowledgeDto, KnowledgeEntryUpdatePayload>(
        `/user/knowledge/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: {
            title: payload.title,
            answer: payload.answer,
            tags: payload.tags ?? [],
            answerType: payload.answerType,
            workflowId: payload.workflowId,
            updatedAt: payload.updatedAt,
            version: payload.version,
          },
        }
      );

      const entry = response.data!;
      return toDbKnowledgeEntry(entry);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await cloud.request(`/user/knowledge/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async bulkUpsert(entries: Array<KnowledgeEntryCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(entries, async (entry, still) => {
      if (entry.isUpdate && entry.id) {
        try {
          const result = await this.update(entry.id, entry);
          if (result) {
            updatedIds.push(entry.id);
            return;
          }
        } catch (error) {
          const maybeApiError = error as APIError;
          if (!(maybeApiError instanceof APIError) || maybeApiError.status !== 404) {
            throw error;
          }
        }
      }

      still();
      const result = await this.create(entry);
      addedIds.push(result.id!);
    });

    return { addedIds, updatedIds };
  }
}

class RemoteMessageProvider implements MessageDataProvider {
  async list(): Promise<DbMessage[]> {
    const response = await cloud.request<{ messages: MessageDto[] }>('/user/messages');
    const messages = response.data?.messages ?? [];
    return messages.map(toDbMessage);
  }

  async create(payload: MessageTemplateCreatePayload): Promise<DbMessage> {
    const response = await cloud.request<MessageDto, MessageTemplateCreatePayload>(
      '/user/messages',
      {
        method: 'POST',
        body: payload,
      }
    );

    const dto = response.data!;
    return toDbMessage(dto);
  }

  async update(id: string, payload: MessageTemplateUpdatePayload): Promise<DbMessage | null> {
    try {
      const response = await cloud.request<MessageDto, MessageTemplateUpdatePayload>(
        `/user/messages/${encodeURIComponent(String(id))}`,
        {
          method: 'PATCH',
          body: payload,
        }
      );

      const dto = response.data!;
      return toDbMessage(dto);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await cloud.request(`/user/messages/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
    });
  }

  async bulkUpsert(messages: Array<MessageTemplateCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(messages, async (message, still) => {
      if (message.id !== undefined) {
        const result = await this.update(message.id, message);
        if (result) {
          updatedIds.push(message.id);
          return;
        }
      }

      still();
      const result = await this.create(message);
      if(result.id) {
        addedIds.push(result.id);
      }
    });

    return { addedIds, updatedIds };
  }
}

class RemoteTodoProvider implements TodoDataProvider {
  async list(): Promise<DbTodo[]> {
    const response = await cloud.request<{ todos: TodoDto[] }>('/user/todos');
    const todos = response.data?.todos ?? [];
    return todos.map(toDbTodo);
  }

  async create(payload: TodoCreatePayload): Promise<DbTodo> {
    const response = await cloud.request<TodoDto, TodoCreatePayload>(
      '/user/todos',
      {
        method: 'POST',
        body: payload,
      }
    );

    const dto = response.data!;
    return toDbTodo(dto);
  }

  async update(id: string, payload: TodoUpdatePayload): Promise<DbTodo | null> {
    try {
      console.log('📤 remoteProvider.update - sending payload:', {
        id,
        autoExecute: payload.autoExecute,
        executionConfig: payload.executionConfig,
        executed: payload.executed,
        executedAt: payload.executedAt,
        executionError: payload.executionError
      });

      const response = await cloud.request<TodoDto, TodoUpdatePayload>(
        `/user/todos/${encodeURIComponent(String(id))}`,
        {
          method: 'PATCH',
          body: payload,
        }
      );

      const dto = response.data;

      // Check if response data is null
      if (!dto) {
        console.warn('📥 remoteProvider.update - API returned null data for todo:', id);
        return null;
      }

      console.log('📥 remoteProvider.update - API response:', {
        id: dto.id,
        autoExecute: dto.autoExecute,
        executionConfig: dto.executionConfig,
        executed: dto.executed,
        executedAt: dto.executedAt,
        executionError: dto.executionError
      });

      const dbTodo = toDbTodo(dto);

      console.log('✅ remoteProvider.update - converted DbTodo:', {
        id: dbTodo.id,
        autoExecute: dbTodo.autoExecute,
        executionConfig: dbTodo.executionConfig,
        executed: dbTodo.executed,
        executedAt: dbTodo.executedAt,
        executionError: dbTodo.executionError
      });

      return dbTodo;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await cloud.request(`/user/todos/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
    });
  }

  async bulkUpsert(todos: Array<TodoCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    for (const todo of todos) {
      if (todo?.isUpdate && todo.id !== undefined) {
        const result = await this.update(todo.id, todo);
        if (result) {
          updatedIds.push(todo.id);
          continue;
        }
      }

      const result = await this.create(todo);
      if (result.id) {
        addedIds.push(result.id);
      }
    }

    return { addedIds, updatedIds };
  }
}

class RemoteCampaignProvider implements CampaignDataProvider {
  async list(): Promise<DbCampaign[]> {
    const response = await cloud.request<{ campaigns: CampaignDto[] }>('/user/campaigns');
    const campaigns = response.data?.campaigns ?? [];
    return campaigns.map(toDbCampaign);
  }

  async get(id: string, signal?: AbortSignal): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto>(
        `/user/campaigns/${encodeURIComponent(String(id))}`,
        { signal }
      );
      return toDbCampaign(response.data!);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async create(payload: DbCampaign): Promise<DbCampaign> {
    const response = await cloud.request<CampaignDto, DbCampaign>(
      '/user/campaigns',
      {
        method: 'POST',
        body: withoutLocalFiles(payload),
      }
    );

    const dto = response.data!;
    return toDbCampaign(dto);
  }

  async change(id: string, change: CampaignChange): Promise<DbCampaign | null> {
    const campaign = await this.get(id);
    const patch = campaign && change(campaign);
    return patch ? this.update(id, patch as CampaignUpdatePayload) : campaign;
  }

  /** Like `get`, but does not wait long for the answer. */
  getInTime(id: string): Promise<DbCampaign | null> {
    return answerInTime(signal => this.get(id, signal));
  }

  /** Whether it was deleted in the cloud. The cloud also answers 404 for a campaign that it never had. */
  async isDeleted(id: string, createdAt?: Date | string): Promise<boolean> {
    const still = sameAccount();
    if (await answerInTime(signal => this.get(id, signal))) return false;
    still();
    // The day allows for a wrong clock of this device.
    const since = new Date(createdAt ?? 0).getTime() - 24 * 60 * 60_000;
    const response = await answerInTime(signal => cloud.request<{ campaigns: Array<{ id: string; deleted: boolean }> }>(
      `/user/sync/campaigns${since > 0 ? `?since=${new Date(since).toISOString()}` : ''}`,
      { signal }
    ));
    still();
    return (response.data?.campaigns ?? []).some(campaign => campaign.id === id && campaign.deleted);
  }

  /** Send a new campaign that waited in the queue. */
  createOnce(id: string): Promise<void> {
    return createIfMissing(`/user/campaigns/${encodeURIComponent(id)}`, () => localDataProvider.campaigns.get(id),
      campaign => this.create(campaign));
  }

  async update(id: string, payload: CampaignUpdatePayload): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto, CampaignUpdatePayload>(
        `/user/campaigns/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: withoutLocalFiles(payload),
        }
      );

      const dto = response.data!;
      return toDbCampaign(dto);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await cloud.request(`/user/campaigns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async start(id: string): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto>(
        `/user/campaigns/${encodeURIComponent(id)}/start`,
        {
          method: 'POST',
        }
      );
      return toDbCampaign(response.data!);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async pause(id: string): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto>(
        `/user/campaigns/${encodeURIComponent(id)}/pause`,
        {
          method: 'POST',
        }
      );
      return toDbCampaign(response.data!);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async resume(id: string): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto>(
        `/user/campaigns/${encodeURIComponent(id)}/resume`,
        {
          method: 'POST',
        }
      );
      return toDbCampaign(response.data!);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async cancel(id: string): Promise<DbCampaign | null> {
    try {
      const response = await cloud.request<CampaignDto>(
        `/user/campaigns/${encodeURIComponent(id)}/cancel`,
        {
          method: 'POST',
        }
      );
      return toDbCampaign(response.data!);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async bulkUpsert(campaigns: Array<CampaignCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(campaigns, async (campaign, still) => {
      if (!campaign.id) {
        return;
      }
      if (campaign.isUpdate && campaign.id !== undefined) {
        const result = await this.update(campaign.id, campaign);
        if (result) {
          updatedIds.push(campaign.id);
          return;
        }
      }
      const dbCampaign = await localDataProvider.campaigns.get(campaign.id);
      still();
      const result = await this.create(dbCampaign!);
      if (result.id) {
        addedIds.push(result.id);
      }
    });

    return { addedIds, updatedIds };
  }
}

/** The timed sync passes `keepPaywallEvent = false`: only an action of the user opens the upgrade window. */
class RemoteSettingsProvider implements SettingsDataProvider {
  async list(keepPaywallEvent = true): Promise<DbSetting[]> {
    try {
      const response = await cloud.request<{ settings: any[] }>('/user/settings', { keepPaywallEvent });
      return (response.data?.settings || []).map(setting => ({
        key: setting.key,
        value: setting.value,
        updatedAt: setting.updatedAt ? new Date(setting.updatedAt) : new Date()
      }));
    } catch (error) {
      debugLogger.error('Failed to fetch remote settings:', error);
      throw error;
    }
  }

  async get(key: string): Promise<DbSetting | null> {
    try {
      const response = await cloud.request<{ setting: any }>(`/user/settings/${key}`);
      const setting = response.data?.setting;
      if (!setting) return null;

      return {
        key: setting.key,
        value: setting.value,
        updatedAt: setting.updatedAt ? new Date(setting.updatedAt) : new Date()
      };
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      debugLogger.error(`Failed to get remote setting: ${key}`, error);
      throw error;
    }
  }

  async set(key: string, value: any, keepPaywallEvent = true): Promise<DbSetting> {
    try {
      const response = await cloud.request<{ setting: any }>(`/user/settings/${key}`, {
        method: 'PUT',
        body: { value },
        keepPaywallEvent
      });

      const setting = response.data?.setting;
      if (!setting) {
        throw new Error('Failed to set setting');
      }

      return {
        key: setting.key,
        value: setting.value,
        updatedAt: setting.updatedAt ? new Date(setting.updatedAt) : new Date()
      };
    } catch (error) {
      debugLogger.error(`Failed to set remote setting: ${key}`, error);
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await cloud.request(`/user/settings/${key}`, {
        method: 'DELETE'
      });
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return; // Setting doesn't exist, consider it deleted
      }
      debugLogger.error(`Failed to delete remote setting: ${key}`, error);
      throw error;
    }
  }

  async bulkUpsert(settings: Array<SettingCreatePayload>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(settings, async (setting, still) => {
      const existing = await this.get(setting.key);
      still();
      if (existing) {
        await this.set(setting.key, setting.value);
        updatedIds.push(setting.key);
      } else {
        await this.set(setting.key, setting.value);
        addedIds.push(setting.key);
      }
    });

    return { addedIds, updatedIds };
  }
}

const toDbReply = (reply: any): RemoteTimeBasedReply => ({
  id: reply.id,
  name: reply.name,
  startTime: reply.startTime,
  endTime: reply.endTime,
  message: reply.message,
  daysOfWeek: reply.daysOfWeek,
  enabled: reply.enabled !== false,
  createdAt: reply.createdAt ? new Date(reply.createdAt) : new Date(),
  updatedAt: reply.updatedAt ? new Date(reply.updatedAt) : new Date(),
  version: reply.version,
  ...(reply.deleted ? { deleted: true } : {}),
});

/** `keepPaywallEvent` as in RemoteSettingsProvider. */
class RemoteTimeBasedRepliesProvider implements TimeBasedRepliesDataProvider {
  /** With the deleted ones. */
  async list(keepPaywallEvent = true): Promise<RemoteTimeBasedReply[]> {
    try {
      const response = await cloud.request<{ replies: any[] }>('/user/timebased-replies', { keepPaywallEvent });
      return (response.data?.replies || []).map(toDbReply);
    } catch (error) {
      debugLogger.error('Failed to fetch remote time-based replies:', error);
      throw error;
    }
  }

  async get(id: string): Promise<DbTimeBasedReply | null> {
    try {
      const response = await cloud.request<{ timeBasedReply: any }>(`/user/timebased-replies/${id}`);
      const reply = response.data?.timeBasedReply;
      return reply ? toDbReply(reply) : null;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      debugLogger.error(`Failed to get remote time-based reply: ${id}`, error);
      throw error;
    }
  }

  /**
   * The cloud keeps a deletion that is newer than the copy it gets. What the user creates or edits here must be
   * saved all the same, so it is sent again on top of the deletion. The sync only sends copies (`edited` is false).
   */
  private async send(method: 'POST' | 'PATCH', path: string, payload: any, keepPaywallEvent: boolean, edited: boolean): Promise<RemoteTimeBasedReply | null> {
    const still = sameAccount();
    const request = async (body: any) => (await cloud.request<any>(path, { method, body, keepPaywallEvent })).data;
    let reply = await request(payload);
    if (edited && reply?.deleted) {
      still();
      reply = await request({ ...payload, version: reply.version + 1 });
    }
    return reply ? toDbReply(reply) : null;
  }

  async create(payload: TimeBasedReplyCreatePayload, keepPaywallEvent = true, edited = true): Promise<RemoteTimeBasedReply> {
    try {
      const reply = await this.send('POST', '/user/timebased-replies', payload, keepPaywallEvent, edited);
      if (!reply) {
        throw new Error('Failed to create time-based reply');
      }
      return reply;
    } catch (error) {
      debugLogger.error('Failed to create remote time-based reply:', error);
      throw error;
    }
  }

  async update(id: string, payload: TimeBasedReplyUpdatePayload, keepPaywallEvent = true, edited = true): Promise<RemoteTimeBasedReply | null> {
    try {
      return await this.send('PATCH', `/user/timebased-replies/${id}`, payload, keepPaywallEvent, edited);
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      debugLogger.error(`Failed to update remote time-based reply: ${id}`, error);
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request(`/user/timebased-replies/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return; // Reply doesn't exist, consider it deleted
      }
      debugLogger.error(`Failed to delete remote time-based reply: ${id}`, error);
      throw error;
    }
  }

  async getActive(): Promise<DbTimeBasedReply[]> {
    try {
      const response = await cloud.request<{ timeBasedReplies: any[] }>('/user/timebased-replies/active');
      return (response.data?.timeBasedReplies || []).map(reply => ({
        id: reply.id,
        name: reply.name,
        startTime: reply.startTime,
        endTime: reply.endTime,
        message: reply.message,
        daysOfWeek: reply.daysOfWeek,
        enabled: reply.enabled !== false,
        createdAt: reply.createdAt ? new Date(reply.createdAt) : new Date(),
        updatedAt: reply.updatedAt ? new Date(reply.updatedAt) : new Date(),
        version: reply.version,
      }));
    } catch (error) {
      debugLogger.error('Failed to fetch active remote time-based replies:', error);
      throw error;
    }
  }

  async bulkUpsert(replies: Array<TimeBasedReplyCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(replies, async (reply, still) => {
      if (reply.isUpdate && reply.id !== undefined) {
        const result = await this.update(reply.id, reply);
        if (result) {
          updatedIds.push(reply.id);
          return;
        }
      }

      still();
      const result = await this.create(reply);
      if (result.id) {
        addedIds.push(result.id);
      }
    });

    return { addedIds, updatedIds };
  }
}

class RemoteActionProvider implements ActionDataProvider {
  async list(): Promise<DbAction[]> {
    try {
      const response = await cloud.request<{ data: any[] }>('/user/actions');
      return (response.data?.data || []).map(action => ({
        id: action.id,
        name: action.name,
        action: action.action || '',
        checked: action.checked,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: action.isDefault,
        priority: action.priority,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt,
        version: action.version,
      }));
    } catch (error) {
      debugLogger.error('Failed to fetch remote actions:', error);
      throw error;
    }
  }

  async listFrontend(): Promise<DbAction[]> {
    try {
      const allActions = await this.list();
      // Only return actions with label 'frontend'
      return allActions.filter(action => action.label === 'frontend');
    } catch (error) {
      debugLogger.error('Failed to fetch remote frontend actions:', error);
      throw error;
    }
  }

  async get(id: string): Promise<DbAction | null> {
    try {
      const response = await cloud.request<{ data: any }>(`/user/actions/${id}`);
      const action = response.data?.data;
      if (!action) return null;

      return {
        id: action.id,
        name: action.name,
        action: action.action || '',
        checked: action.checked,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: action.isDefault,
        priority: action.priority,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt
      };
    } catch (error) {
      if ((error as APIError).status === 404) {
        return null;
      }
      debugLogger.error('Failed to fetch remote action:', error);
      throw error;
    }
  }

  async create(payload: ActionCreatePayload): Promise<DbAction> {
    try {
      // Convert action object to JSON string if needed
      const body = {
        ...payload,
        action: typeof payload.action === 'string' ? payload.action : JSON.stringify(payload.action)
      };

      const response = await cloud.request<any>('/user/actions', {
        method: 'POST',
        body
      });
      const action = response.data;
      return {
        id: action.id,
        name: action.name,
        action: action.action || '',
        checked: action.checked,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: action.isDefault,
        priority: action.priority,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt,
        version: action.version ?? 1,
      };
    } catch (error) {
      debugLogger.error('Failed to create remote action:', error);
      throw error;
    }
  }

  /** Send a new action that waited in the queue. */
  createOnce(id: string): Promise<void> {
    return createIfMissing(`/user/actions/${encodeURIComponent(id)}`, () => dbUtils.getAction(id),
      action => this.create(action as ActionCreatePayload));
  }

  async update(id: string, payload: ActionUpdatePayload): Promise<DbAction | null> {
    try {
      // Convert action object to JSON string if needed
      const body = {
        ...payload,
        action: payload.action && typeof payload.action === 'string'
          ? payload.action
          : payload.action
            ? JSON.stringify(payload.action)
            : undefined
      };

      const response = await cloud.request<any>(`/user/actions/${id}`, {
        method: 'PATCH',
        body
      });
      const action = response.data;
      if (!action) return null;

      return {
        id: action.id,
        name: action.name,
        action: action.action || '',
        checked: action.checked,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: action.isDefault,
        priority: action.priority,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt,
        version: action.version ?? 1,
      };
    } catch (error) {
      if ((error as APIError).status === 404) {
        return null;
      }
      debugLogger.error('Failed to update remote action:', error);
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request(`/user/actions/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      if ((error as APIError).status === 404) {
        return; // Already deleted
      }
      debugLogger.error('Failed to delete remote action:', error);
      throw error;
    }
  }

  async getDefaults(): Promise<DbAction[]> {
    try {
      const response = await cloud.request<any[]>('/user/actions/defaults');
      return (response.data || []).map(action => ({
        id: action.id,
        name: action.name,
        action: action.action || '',
        checked: action.checked,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: action.isDefault,
        priority: action.priority,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt,
        version: action.version ?? 1,
      }));
    } catch (error) {
      debugLogger.error('Failed to fetch default remote actions:', error);
      throw error;
    }
  }

  async bulkUpsert(actions: Array<ActionCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    await sendEach(actions, async (action, still) => {
      if (action.id !== undefined) {
        const result = await this.update(action.id, action);
        if (result) {
          updatedIds.push(action.id);
          return;
        }
      }

      still();
      const result = await this.create(action);
      if (result.id) {
        addedIds.push(result.id);
      }
    });

    return { addedIds, updatedIds };
  }
}

class RemoteCustomTagProvider implements CustomTagDataProvider {
  async list(): Promise<DbCustomTag[]> {
    try {
      const response = await cloud.request<{ data: any[] }>('/user/custom-tags');
      return (response.data?.data || []).map(tag => ({
        id: tag.id,
        name: tag.name,
        color: tag.color,
        createdAt: tag.createdAt,
        updatedAt: tag.updatedAt,
        version: tag.version,
      }));
    } catch (error) {
      debugLogger.error('Failed to fetch remote custom tags:', error);
      throw error;
    }
  }

  async get(id: string): Promise<DbCustomTag | null> {
    try {
      const response = await cloud.request<{ data: any }>(`/user/custom-tags/${id}`);
      const tag = response.data?.data;
      if (!tag) return null;

      return {
        id: tag.id,
        name: tag.name,
        color: tag.color,
        createdAt: tag.createdAt,
        updatedAt: tag.updatedAt,
        version: tag.version,
      };
    } catch (error) {
      if ((error as APIError).status === 404) {
        return null;
      }
      debugLogger.error('Failed to fetch remote custom tag:', error);
      throw error;
    }
  }

  async create(payload: CustomTagCreatePayload): Promise<DbCustomTag> {
    try {
      const response = await cloud.request<{ data: any }>('/user/custom-tags', {
        method: 'POST',
        body: payload
      });
      const tag = response.data!.data;
      return {
        id: tag.id,
        name: tag.name,
        color: tag.color,
        createdAt: tag.createdAt,
        updatedAt: tag.updatedAt ? new Date(tag.updatedAt) : new Date(),
        version: tag.version,
      };
    } catch (error) {
      debugLogger.error('Failed to create remote custom tag:', error);
      throw error;
    }
  }

  async update(id: string, payload: CustomTagUpdatePayload): Promise<DbCustomTag | null> {
    try {
      const response = await cloud.request<{ data: any }>(`/user/custom-tags/${id}`, {
        method: 'PATCH',
        body: payload
      });
      const tag = response.data?.data;
      if (!tag) return null;

      return {
        id: tag.id,
        name: tag.name,
        color: tag.color,
        createdAt: tag.createdAt,
        updatedAt: tag.updatedAt ? new Date(tag.updatedAt) : new Date(),
        version: tag.version,
      };
    } catch (error) {
      if ((error as APIError).status === 404) {
        return null;
      }
      debugLogger.error('Failed to update remote custom tag:', error);
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request(`/user/custom-tags/${id}`, {
        method: 'DELETE'
      });
    } catch (error) {
      if ((error as APIError).status === 404) {
        return; // Already deleted
      }
      debugLogger.error('Failed to delete remote custom tag:', error);
      throw error;
    }
  }

  async getByName(name: string): Promise<DbCustomTag | null> {
    try {
      const response = await cloud.request<{ data: any }>(`/user/custom-tags/by-name/${name}`);
      const tag = response.data?.data;
      if (!tag) return null;

      return {
        id: tag.id,
        name: tag.name,
        color: tag.color,
        createdAt: tag.createdAt,
        updatedAt: tag.updatedAt ? new Date(tag.updatedAt) : new Date(),
        version: tag.version,
      };
    } catch (error) {
      if ((error as APIError).status === 404) {
        return null;
      }
      debugLogger.error('Failed to fetch remote custom tag by name:', error);
      throw error;
    }
  }

  async bulkUpsert(tags: Array<CustomTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    let addedIds: string[] = [];
    let updatedIds: string[] = [];

    // The server cannot update a tag that it does not have.
    const same = sameAccount();
    const known = new Set((await this.list()).map(tag => tag.id));
    same();
    await sendEach(tags, async (tag, still) => {
      if (tag.id !== undefined && known.has(tag.id)) {
        await this.update(tag.id, tag);
        updatedIds.push(tag.id);
        return;
      }

      still();
      const result = await this.create(tag);
      if (result.id) {
        addedIds.push(result.id);
      }
    });

    return { addedIds, updatedIds };
  }
}

class RemoteAIAnalysisReportProvider implements AIAnalysisReportDataProvider {
  async list(limit?: number): Promise<DbAIAnalysisReport[]> {
    const params = new URLSearchParams();
    if (limit) params.append('limit', String(limit));
    const queryString = params.toString() ? `?${params.toString()}` : '';

    const response = await cloud.request<AIAnalysisReportDto[]>(`/user/ai-reports${queryString}`);
    return response.data?.map(toDbAIAnalysisReport) || [];
  }

  async get(id: string): Promise<DbAIAnalysisReport | null> {
    try {
      const response = await cloud.request<AIAnalysisReportDto>(
        `/user/ai-reports/${encodeURIComponent(id)}`
      );
      if(response.data) {
        return toDbAIAnalysisReport(response.data);
      }
      return null;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async create(payload: AIAnalysisReportCreatePayload): Promise<DbAIAnalysisReport> {
    const body = {
      id: payload.id,
      title: payload.title,
      description: payload.description,
      promptId: payload.promptId,
      promptName: payload.promptName,
      promptType: payload.promptType,
      contacts: payload.contacts,
      messageCount: payload.messageCount,
      results: payload.results,
      contactDetails: payload.contactDetails,
      markdownContent: payload.markdownContent, // Add markdownContent field
      status: payload.status,
      error: payload.error,
    };

    const response = await cloud.request<AIAnalysisReportDto, typeof body>(
      '/user/ai-reports',
      {
        method: 'POST',
        body,
      }
    );
    return toDbAIAnalysisReport(response.data!);
  }

  async update(id: string, payload: AIAnalysisReportUpdatePayload): Promise<void> {
    await cloud.request(`/user/ai-reports/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
    });
  }

  async delete(id: string): Promise<boolean> {
    try {
      await cloud.request(`/user/ai-reports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return true;
    } catch (error) {
      // Never uploaded, or already deleted.
      if (error instanceof APIError && error.status === 404) return false;
      debugLogger.error(`Failed to delete AI analysis report: ${id}`, error);
      throw error;
    }
  }

  async bulkUpsert(
    reports: Array<AIAnalysisReportCreatePayload & { id?: string }>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const payload = reports.map(report => ({
      ...report,
      isUpdate: report.id !== undefined,
    }));

    const response = await cloud.request<{ addedIds: string[]; updatedIds: string[] }>(
      '/user/ai-reports/bulk',
      {
        method: 'POST',
        body: { reports: payload },
      }
    );
    return response.data!;
  }
}

class RemoteAIPromptProvider implements AIPromptDataProvider {
  async list(): Promise<DbAIPrompt[]> {
    const response = await cloud.request<AIPromptDto[]>(`/user/ai-prompts`);
    return response.data?.map(toDbAIPrompt) || [];
  }

  async get(id: string): Promise<DbAIPrompt | null> {
    try {
      const response = await cloud.request<AIPromptDto>(
        `/user/ai-prompts/${encodeURIComponent(id)}`
      );
      return response.data ? toDbAIPrompt(response.data) : null;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async create(payload: AIPromptCreatePayload): Promise<DbAIPrompt> {
    const body = {
      id: payload.id,
      name: payload.name,
      content: payload.content,
      type: payload.type,
      description: payload.description,
      isBuiltIn: payload.isBuiltIn,
      isActive: payload.isActive,
    };

    const response = await cloud.request<AIPromptDto, typeof body>(
      '/user/ai-prompts',
      {
        method: 'POST',
        body,
      }
    );
    return toDbAIPrompt(response.data!);
  }

  async update(id: string, payload: AIPromptUpdatePayload): Promise<void> {
    await cloud.request(`/user/ai-prompts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
    });
  }

  async delete(id: string): Promise<boolean> {
    try {
      await cloud.request(`/user/ai-prompts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return true;
    } catch (error) {
      // Never uploaded, or already deleted.
      if (error instanceof APIError && error.status === 404) return false;
      debugLogger.error(`Failed to delete AI prompt: ${id}`, error);
      throw error;
    }
  }

  async bulkUpsert(
    prompts: Array<AIPromptCreatePayload & { id?: string }>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const payload = prompts.map(prompt => ({
      ...prompt,
      isUpdate: prompt.id !== undefined,
    }));

    const response = await cloud.request<{ addedIds: string[]; updatedIds: string[] }>(
      '/user/ai-prompts/bulk',
      {
        method: 'POST',
        body: { prompts: payload },
      }
    );
    return response.data!;
  }
}

class RemoteChatMessageProvider {
  /**
   * Pull chat messages from cloud server
   */
  async pullFromCloud(since?: string): Promise<any> {
    try {
      const params = new URLSearchParams();
      if (since) params.append('since', since);
      const queryString = params.toString() ? `?${params.toString()}` : '';

      const response = await cloud.request(`/user/sync/chat-messages${queryString}`);
      return response.data;
    } catch (error) {
      debugLogger.error('Failed to pull chat messages from cloud:', error);
      throw error;
    }
  }
}

class RemoteMediaProvider implements MediaDataProvider {
  async list(filter: MediaFilter = {}): Promise<DbMedia[]> {
    try {
      const params: any = {};
      if (filter.limit) params.limit = filter.limit;
      if (filter.offset) params.offset = filter.offset;
      if (filter.search) params.search = filter.search;
      if (filter.type) params.type = filter.type;
      if (filter.chatId) params.chatId = filter.chatId;
      if (filter.tags) params.tags = filter.tags.join(',');
      if (filter.sortBy) params.sortBy = filter.sortBy;
      if (filter.sortOrder) params.sortOrder = filter.sortOrder;

      const response = await cloud.request<{ data: DbMedia[] }>(`/user/media?` + new URLSearchParams(params).toString());
      return response.data?.data || [];
    } catch (error) {
      debugLogger.error('Failed to fetch media list:', error);
      throw error;
    }
  }

  async get(id: string): Promise<DbMedia | null> {
    try {
      const response = await cloud.request<{ data: DbMedia }>(`/user/media/${id}`);
      return response.data?.data || null;
    } catch (error) {
      debugLogger.error('Failed to fetch media:', error);
      throw error;
    }
  }

  async create(payload: MediaCreatePayload): Promise<DbMedia> {
    try {
      const response = await cloud.request<{ data: DbMedia }>(`/user/media`, {
        method: 'POST',
        body: payload,
      });
      return response.data?.data!;
    } catch (error) {
      debugLogger.error('Failed to create media:', error);
      throw error;
    }
  }

  /** Send a new file that waited in the queue. */
  createOnce(id: string): Promise<void> {
    return createIfMissing(`/user/media/${encodeURIComponent(id)}`, () => localDataProvider.media.get(id),
      media => this.create(media));
  }

  async update(id: string, payload: Partial<DbMedia>): Promise<DbMedia> {
    const still = sameAccount();
    try {
      const response = await cloud.request<{ data: DbMedia }>(`/user/media/${id}`, {
        method: 'PATCH',
        body: payload,
      });
      return response.data?.data!;
    } catch (error) {
      // With a link the file was just uploaded. If the cloud does not list it, it gets the whole entry, and refuses one
      // that was deleted after the upload.
      if (payload.url && error instanceof APIError && error.status === 404) {
        const entry = await localDataProvider.media.get(id);
        still();
        if (entry) return this.create(entry);
      }
      debugLogger.error('Failed to update media:', error);
      throw error;
    }
  }

  async delete(id: string, deletedAt?: number): Promise<void> {
    try {
      // How long ago, so that the clock of this device does not matter.
      const ago = deletedAt === undefined ? '' : `?deletedAgoMs=${Math.max(0, Date.now() - deletedAt)}`;
      await cloud.request<{ data: DbMedia }>(`/user/media/${id}${ago}`, {
        method: 'DELETE',
      });
    } catch (error) {
      debugLogger.error('Failed to delete media:', error);
      throw error;
    }
  }

  async incrementUsageCount(id: string): Promise<void> {
    try {
      const media = await this.get(id);
      if (media) {
        await this.update(id, { usedCount: (media.usedCount || 0) + 1 });
      }
    } catch (error) {
      debugLogger.error('Failed to increment media usage count:', error);
      throw error;
    }
  }

  async bulkUpsert(media: Array<MediaCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    try {
      const payload = { tags: media };
      const response = await cloud.request<{ data: DbMedia[] }>(`/user/sync/media/sync`, {
        method: 'POST',
        body: payload,
      });

      // Extract IDs from response
      const result = response.data?.data || [];
      const allIds = result.map((item: any) => item.id);

      return { addedIds: allIds, updatedIds: [] };
    } catch (error) {
      debugLogger.error('Failed to bulk upsert media:', error);
      throw error;
    }
  }

  async getStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    typeDistribution: Record<string, number>;
    recentlyUsed: number;
  }> {
    try {
      // For now, return default stats
      return {
        totalFiles: 0,
        totalSize: 0,
        typeDistribution: {},
        recentlyUsed: 0
      };
    } catch (error) {
      debugLogger.error('Failed to get media stats:', error);
      throw error;
    }
  }

  async getByChatId(chatId: string): Promise<DbMedia[]> {
    try {
      const response = await cloud.request<{ data: DbMedia[] }>(`/user/media/chat/${chatId}`);
      return response.data?.data || [];
    } catch (error) {
      debugLogger.error('Failed to fetch media by chat ID:', error);
      throw error;
    }
  }

  async search(query: string): Promise<DbMedia[]> {
    try {
      const response = await cloud.request<{ data: DbMedia[] }>(`/user/media/search?q=${query}`);
      return response.data?.data || [];
    } catch (error) {
      debugLogger.error('Failed to search media:', error);
      throw error;
    }
  }
}

class RemoteMediaTagProvider implements MediaTagDataProvider {
  async list(): Promise<DbMediaTag[]> {
    try {
      const response = await cloud.request<{ data: DbMediaTag[] }>(`/user/media-tags`);
      return response.data?.data || [];
    } catch (error) {
      debugLogger.error('Failed to fetch media tags:', error);
      throw error;
    }
  }

  async get(id: string): Promise<DbMediaTag | null> {
    try {
      const response = await cloud.request<{ data: DbMediaTag }>(`/user/media-tags/${id}`);
      return response.data?.data || null;
    } catch (error) {
      debugLogger.error('Failed to fetch media tag:', error);
      throw error;
    }
  }

  async getByName(name: string): Promise<DbMediaTag | null> {
    try {
      const response = await cloud.request<{ data: DbMediaTag }>(`/user/media-tags?name=${name}`);
      return response.data?.data || null;
    } catch (error) {
      debugLogger.error('Failed to fetch media tag by name:', error);
      throw error;
    }
  }

  async create(payload: MediaTagCreatePayload): Promise<DbMediaTag> {
    try {
      const response = await cloud.request<{ data: DbMediaTag }>(`/user/media-tags`, {
        method: 'POST',
        body: payload,
      });
      return response.data?.data!;
    } catch (error) {
      debugLogger.error('Failed to create media tag:', error);
      throw error;
    }
  }

  /** Send a new tag that waited in the queue. */
  createOnce(id: string): Promise<void> {
    return createIfMissing(`/user/media-tags/${encodeURIComponent(id)}`, () => localDataProvider.mediaTags.get(id),
      tag => this.create(tag));
  }

  async update(id: string, payload: MediaTagUpdatePayload): Promise<DbMediaTag | null> {
    try {
      const response = await cloud.request<{ data: DbMediaTag }>(`/user/media-tags/${id}`, {
        method: 'PATCH',
        body: payload,
      });
      return response.data?.data!;
    } catch (error) {
      debugLogger.error('Failed to update media tag:', error);
      throw error;
    }
  }

  async upsert(id: string, payload: DbMediaTag | MediaTagCreatePayload): Promise<DbMediaTag> {
    try {
      const response = await cloud.request<{ data: DbMediaTag }>(`/user/media-tags/${id}`, {
        method: 'PATCH',
        body: payload,
      });
      return response.data?.data!;
    } catch (error) {
      debugLogger.error('Failed to upsert media tag:', error);
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request<{ data: DbMediaTag }>(`/user/media-tags/${id}`, {
        method: 'DELETE',
      });
    } catch (error) {
      debugLogger.error('Failed to delete media tag:', error);
      throw error;
    }
  }

  async incrementUsage(id: string): Promise<void> {
    try {
      const tag = await this.get(id);
      if (tag) {
        await this.update(id, { usageCount: (tag.usageCount || 0) + 1 });
      }
    } catch (error) {
      debugLogger.error('Failed to increment media tag usage:', error);
      throw error;
    }
  }

  async bulkUpsert(tags: Array<MediaTagCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    try {
      const payload = { tags };
      const response = await cloud.request<{ tags: DbMediaTag[] }>(`/user/sync/media-tags/sync`, {
        method: 'POST',
        body: payload,
      });

      // Extract IDs from response
      const result = response.data?.tags || [];
      const allIds = result.map((item: any) => item.id);

      return { addedIds: allIds, updatedIds: [] };
    } catch (error) {
      debugLogger.error('Failed to bulk upsert media tags:', error);
      throw error;
    }
  }

  async getPopular(limit?: number): Promise<DbMediaTag[]> {
    try {
      const params: any = {};
      if (limit) params.limit = limit;

      const response = await cloud.request<{ tags: DbMediaTag[] }>(`/user/media-tags/popular?` + new URLSearchParams(params).toString(), { method: 'GET' });
      return response.data?.tags || [];
    } catch (error) {
      debugLogger.error('Failed to fetch popular media tags:', error);
      throw error;
    }
  }
}

class RemoteCallLogProvider implements CallLogDataProvider {
  async list(filter: CallLogFilter = {}): Promise<DbCallLog[]> {
    const params: any = {};
    if (filter.limit) params.limit = filter.limit;
    if (filter.offset) params.offset = filter.offset;
    if (filter.search) params.search = filter.search;
    if (filter.fromMe !== undefined) params.fromMe = filter.fromMe;
    if (filter.since) params.since = filter.since;
    const response = await cloud.requestWithPagination<DbCallLog[]>('/user/call-logs?' + new URLSearchParams(params).toString(), { method: 'GET' });
    return response.data ?? [];
  }

  async bulkUpsert(logs: DbCallLog[]): Promise<{ addedIds: string[]; updatedIds: string[]; needSyncLogs: DbCallLog[] }> {
    const payload = {
      logs: logs.map(log => ({
        id: log.id!,
        payload: { ...log, t: log.timestamp ? Math.floor(new Date(log.timestamp as any).getTime() / 1000) : undefined },
        updatedAt: (log.updatedAt instanceof Date ? log.updatedAt : new Date()).toISOString(),
        version: log.version ?? 1,
        deleted: (log as any).deleted ?? false
      }))
    };
    const response = await cloud.request('/user/sync/call-logs', {
      method: 'POST',
      body: payload
    });
    const data = (response as any)?.data ?? {};
    return {
      addedIds: data.synced?.map((item: any) => item.id) ?? [],
      updatedIds: data.conflicts?.map((item: any) => item.id) ?? [],
      needSyncLogs: data.needSync?.map((item: any) => item.id) ?? []
    };
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request(`/user/call-logs/${encodeURIComponent(id)}`, { method: 'DELETE', suppressErrorToast: true });
    } catch (error) {
      // A call log that was never uploaded needs no removal.
      if (!(error instanceof APIError && error.status === 404)) throw error;
    }
  }

  async get(_id: string): Promise<DbCallLog | null> {
    return null;
  }
}

class RemotePluginProvider implements PluginDataProvider {
  async list(): Promise<DbPlugin[]> {
    const response = await cloud.request<DbPlugin[]>('/user/plugins');
    return response.data ?? [];
  }

  async get(id: string): Promise<DbPlugin | null> {
    try {
      const response = await cloud.request<DbPlugin>(`/user/plugins/${id}`);
      return response.data ?? null;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async create(payload: PluginCreatePayload): Promise<DbPlugin> {
    const response = await cloud.request<DbPlugin>('/user/plugins', {
      method: 'POST',
      body: payload
    });
    return response.data!;
  }

  /** Send a new plugin that waited in the queue. */
  createOnce(id: string): Promise<void> {
    return createIfMissing(`/user/plugins/${encodeURIComponent(id)}`, () => dbUtils.getPlugin(id),
      plugin => this.create(plugin));
  }

  async update(id: string, payload: PluginUpdatePayload): Promise<DbPlugin | null> {
    try {
      const response = await cloud.request<DbPlugin>(`/user/plugins/${id}`, {
        method: 'PATCH',
        body: payload
      });
      return response.data ?? null;
    } catch (error) {
      if (error instanceof APIError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await cloud.request(`/user/plugins/${id}`, { method: 'DELETE' });
    } catch (error) {
      // Never uploaded, or already deleted.
      if (!(error instanceof APIError && error.status === 404)) throw error;
    }
  }

  async toggle(id: string, enabled: boolean): Promise<DbPlugin> {
    return this.update(id, { enabled }) as Promise<DbPlugin>;
  }

  async bulkUpsert(plugins: Array<PluginCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const payload = {
      plugins: plugins.map(plugin => ({
        ...plugin,
        updatedAt: new Date().toISOString(),
        version: plugin.version ?? 1,
        deleted: false
      }))
    };
    const response = await cloud.request('/user/sync/plugins', {
      method: 'POST',
      body: payload
    });
    const data = (response as any)?.data ?? {};
    return {
      addedIds: data.synced?.map((item: any) => item.id) ?? [],
      updatedIds: data.conflicts?.map((item: any) => item.id) ?? []
    };
  }
}

export const remoteDataProvider = {
  contacts: new RemoteContactProvider(),
  knowledge: new RemoteKnowledgeProvider(),
  messages: new RemoteMessageProvider(),
  todos: new RemoteTodoProvider(),
  campaigns: new RemoteCampaignProvider(),
  actions: new RemoteActionProvider(),
  settings: new RemoteSettingsProvider(),
  timeBasedReplies: new RemoteTimeBasedRepliesProvider(),
  customTags: new RemoteCustomTagProvider(),
  aiAnalysisReports: new RemoteAIAnalysisReportProvider(),
  aiPrompts: new RemoteAIPromptProvider(),
  chatMessages: new RemoteChatMessageProvider(),
  media: new RemoteMediaProvider(),
  mediaTags: new RemoteMediaTagProvider(),
  callLogs: new RemoteCallLogProvider(),
  plugins: new RemotePluginProvider(),
};
