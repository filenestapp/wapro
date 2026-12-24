import { getCurrentDatabase } from '../../utils/database';
import { APIError } from '../apiClient';
import { todoSyncManager } from '../sync/todoSyncManager';
import { localDataProvider } from './localProvider';
import { sameAccount } from './ownRequests';
import { recordType } from './recordType';
import { remoteDataProvider as cloud } from './remoteProvider';

type Send = (payload: any) => Promise<unknown>;

/**
 * A change can wait for a long time, and another one of the same record can have reached the cloud meanwhile. So what
 * is sent is the record as it is now on this device, not as it was.
 */
async function stored(table: string, ids: string[]): Promise<any[]> {
  const still = sameAccount();
  const rows = await getCurrentDatabase().table(table).bulkGet(ids);
  still();
  return rows;
}
const notThere = () => new APIError('The record does not exist any more', 404, 404, null, false);

/** A contact that was added by hand as it is now. The contacts of WhatsApp do not say how it was added. */
export const addedContact = (row: any, added: any) =>
  added.contactInfo?.isManual ? { ...row, contactInfo: { ...row.contactInfo, isManual: true } } : row;

/** The present values of the changed fields. An undefined field was not changed. */
export const latest = (fields: any, row: any) => Object.fromEntries(Object.entries(fields ?? {})
  .filter(([, old]) => old !== undefined)
  // Null: the field was cleared after this change.
  .map(([field]) => [field, row[field] ?? null]));

/** Create, change and delete one record. The server stores a repeated creation of these types once. */
const records = (
  table: string,
  provider: { create: Send; update: (id: string, payload: any) => Promise<unknown>; delete: (id: string) => Promise<unknown> },
  /** The server answers a change of some types with a server error when it has no such record, which would be tried for ever. */
  isInCloud?: (id: string) => Promise<unknown>
): Record<string, Send> => {
  const lookUp = async (id: string) => { if (isInCloud && !(await isInCloud(id))) throw notThere(); };
  return {
    create: async payload => {
      const [row] = await stored(table, [payload.id]);
      if (row) await provider.create(row);
    },
    update: async ({ id, payload }) => {
      const still = sameAccount();
      await lookUp(id);
      still();
      const [row] = await stored(table, [id]);
      // Its deletion is sent by itself.
      if (!row) throw notThere();
      return provider.update(id, latest(payload, row));
    },
    delete: async ({ id }) => {
      const still = sameAccount();
      await lookUp(id);
      still();
      return provider.delete(id);
    },
  };
};
/** Records that were deleted meanwhile are left out. One without an ID cannot be found again. */
const bulk = (table: string, field: string, send: (records: any[]) => Promise<unknown>): Send => async payload => {
  const saved: any[] = payload[field];
  const ids = saved.filter(({ id }) => id).map(({ id }) => id);
  const rows = (await stored(table, ids)).filter(Boolean).map(row => ({ ...row, isUpdate: true }));
  const all = [...rows, ...saved.filter(({ id }) => !id)];
  if (all.length) await send(all);
};
/** There is no route for one custom tag. */
const customTagInCloud = async (id?: string) => (await cloud.customTags.list()).some(tag => tag.id === id);

/** Read at the first use: the providers import each other. */
let operations: Record<string, Partial<Record<string, Send>>> | undefined;
const allOperations = (): Record<string, Record<string, Send>> => {
  const media = records('media', cloud.media as any, id => cloud.media.get(id));
  const mediaTags = records('mediaTags', cloud.mediaTags as any, id => cloud.mediaTags.get(id));
  return {
    contact: {
      ...records('contacts', cloud.contacts as any),
      // `own`: the record has changed for another reason, so the change keeps the values that it had before.
      create: async payload => {
        const row = payload.own ? payload : (await stored('contacts', [payload.id]))[0];
        if (row) await cloud.contacts.create(addedContact(row, payload));
      },
      update: async ({ id, payload, contactInfo, former, keepDeleted, own }) => {
        if (own) return cloud.contacts.update(id, payload, contactInfo, { former, keepDeleted, own });
        const [row] = await stored('contacts', [id]);
        if (!row) throw notThere();
        return cloud.contacts.update(id, latest(payload, row.customData ?? {}), contactInfo && row.contactInfo, { former, keepDeleted });
      },
      sync: async ({ contacts, options }) => {
        const rows = (await stored('contacts', contacts.map(({ id }: any) => id))).filter(Boolean);
        await cloud.contacts.syncWhatsAppContacts(rows.map(row => ({ ...row.contactInfo, id: row.id })), options);
      },
    },
    knowledge: { ...records('knowledgeEntries', cloud.knowledge as any), bulkUpsert: bulk('knowledgeEntries', 'entries', entries => cloud.knowledge.bulkUpsert(entries)) },
    message: { ...records('messages', cloud.messages as any), bulkUpsert: bulk('messages', 'messages', messages => cloud.messages.bulkUpsert(messages)) },
    // Created and changed to-dos are not queued, the sync finds them.
    todo: { delete: ({ id, user }) => todoSyncManager.sendDeletion(id, user) },
    campaign: {
      ...records('campaigns', cloud.campaigns as any),
      create: ({ id }) => cloud.campaigns.createOnce(id),
      start: ({ id }) => cloud.campaigns.start(id),
      pause: ({ id }) => cloud.campaigns.pause(id),
      resume: ({ id }) => cloud.campaigns.resume(id),
      cancel: ({ id }) => cloud.campaigns.cancel(id),
      bulkUpsert: bulk('campaigns', 'campaigns', campaigns => cloud.campaigns.bulkUpsert(campaigns)),
    },
    setting: {
      set: async ({ key }) => {
        const [row] = await stored('settings', [key]);
        if (!row) throw notThere();
        return cloud.settings.set(key, row.value);
      },
      delete: ({ key }) => cloud.settings.delete(key),
      bulkUpsert: async ({ settings }) => {
        const rows = (await stored('settings', settings.map(({ key }: any) => key))).filter(Boolean);
        if (rows.length) await cloud.settings.bulkUpsert(rows);
      },
    },
    timeBasedReply: { ...records('timeBasedReplies', cloud.timeBasedReplies as any), bulkUpsert: bulk('timeBasedReplies', 'replies', replies => cloud.timeBasedReplies.bulkUpsert(replies)) },
    action: {
      ...records('actions', cloud.actions as any),
      create: ({ id }) => cloud.actions.createOnce(id),
      bulkUpsert: bulk('actions', 'actions', actions => cloud.actions.bulkUpsert(actions)),
    },
    customTag: {
      ...records('customTags', cloud.customTags as any, customTagInCloud),
      create: async ({ id }) => {
        const still = sameAccount();
        const missing = !(await customTagInCloud(id));
        const tag = missing && await localDataProvider.customTags.get(id);
        still();
        if (tag) await cloud.customTags.create(tag);
      },
      bulkUpsert: bulk('customTags', 'tags', tags => cloud.customTags.bulkUpsert(tags)),
    },
    media: {
      ...media,
      create: ({ id }) => cloud.media.createOnce(id),
      delete: async ({ id, deletedAt }) => {
        const still = sameAccount();
        await cloud.media.get(id);
        still();
        return cloud.media.delete(id, deletedAt);
      },
      incrementUsageCount: ({ id, ...counts }) => media.update({ id, payload: counts }),
      bulkUpsert: bulk('media', 'media', media => cloud.media.bulkUpsert(media)),
    },
    mediaTag: {
      ...mediaTags,
      create: ({ id }) => cloud.mediaTags.createOnce(id),
      incrementUsage: ({ id, ...counts }) => mediaTags.update({ id, payload: counts }),
      bulkUpsert: bulk('mediaTags', 'tags', tags => cloud.mediaTags.bulkUpsert(tags)),
    },
    aiAnalysisReport: { ...records('aiAnalysisReports', cloud.aiAnalysisReports as any), bulkUpsert: bulk('aiAnalysisReports', 'reports', reports => cloud.aiAnalysisReports.bulkUpsert(reports)) },
    aiPrompt: { ...records('aiPrompts', cloud.aiPrompts as any), bulkUpsert: bulk('aiPrompts', 'prompts', prompts => cloud.aiPrompts.bulkUpsert(prompts)) },
    callLog: {
      bulkUpsert: bulk('callLogs', 'logs', logs => cloud.callLogs.bulkUpsert(logs)),
      delete: ({ id }) => cloud.callLogs.delete(id),
    },
    plugin: {
      ...records('plugins', cloud.plugins as any),
      create: ({ id }) => cloud.plugins.createOnce(id),
      toggle: async ({ id }) => {
        const [row] = await stored('plugins', [id]);
        if (!row) throw notThere();
        return cloud.plugins.toggle(id, row.enabled);
      },
      bulkUpsert: bulk('plugins', 'plugins', plugins => cloud.plugins.bulkUpsert(plugins)),
    },
  };
};

/** What sends a change that waited, also after a restart. Null for a change that is not known. */
export function queuedOperation(change: { operationType: string; entityType: string; payload?: any }): (() => Promise<unknown>) | null {
  operations ??= allOperations();
  const send: Send | undefined = operations[recordType(change.entityType)]?.[change.operationType];
  return send && change.payload ? () => send(change.payload) : null;
}
