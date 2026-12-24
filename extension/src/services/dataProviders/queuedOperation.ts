import { getCurrentDatabase } from '../../utils/database';
import { APIError } from '../apiClient';
import { currentAccount } from '../currentAccount';
import { todoSyncManager } from '../sync/todoSyncManager';
import { localDataProvider } from './localProvider';
import { remoteDataProvider as cloud } from './remoteProvider';

type Send = (payload: any) => Promise<unknown>;

/** A bulk change is queued under the plural name of its type. */
const SINGULAR: Record<string, string> = {
  contacts: 'contact',
  messages: 'message',
  campaigns: 'campaign',
  settings: 'setting',
  timeBasedReplies: 'timeBasedReply',
  actions: 'action',
  customTags: 'customTag',
  mediaTags: 'mediaTag',
  aiAnalysisReports: 'aiAnalysisReport',
  aiPrompts: 'aiPrompt',
  callLogs: 'callLog',
  plugins: 'plugin',
};
export const recordType = (entityType: string): string => SINGULAR[entityType] ?? entityType;
/** The key of its sync module. */
export const moduleOf = (entityType: string): string =>
  Object.keys(SINGULAR).find(plural => SINGULAR[plural] === entityType) ?? (entityType === 'todo' ? 'todos' : entityType);

/** Create, change and delete one record. The server stores a repeated creation of these types once. */
const records = (provider: { create: Send; update: (id: string, payload: any) => Promise<unknown>; delete: (id: string) => Promise<unknown> }): Record<string, Send> => ({
  create: payload => provider.create(payload),
  update: ({ id, payload }) => provider.update(id, payload),
  delete: ({ id }) => provider.delete(id),
});

/** The server answers a change of these with a server error when it has no such record, which would be tried for ever. */
const lookedUp = (
  provider: Parameters<typeof records>[0],
  isInCloud: (id: string) => Promise<unknown>
): Record<string, Send> => {
  const send = records(provider);
  const ifThere = (operation: Send): Send => async payload => {
    if (!(await isInCloud(payload.id))) throw new APIError('Not in the cloud', 404, 404, null, false);
    return operation(payload);
  };
  return { ...send, update: ifThere(send.update), delete: ifThere(send.delete) };
};
/** There is no route for one custom tag. */
const customTagInCloud = async (id?: string) => (await cloud.customTags.list()).some(tag => tag.id === id);

/** A new record is sent as it is now: the user can have corrected it since the server refused it. */
const createLatest = (table: 'contacts' | 'knowledgeEntries' | 'messages' | 'timeBasedReplies' | 'aiAnalysisReports' | 'aiPrompts', create: Send): Send =>
  async payload => {
    const account = currentAccount();
    const database = getCurrentDatabase();
    const record = await database.table(table).get(payload.id);
    if (currentAccount() !== account || getCurrentDatabase() !== database) throw new Error('The account changed');
    return create(record ?? payload);
  };

/** Read at the first use: the providers import each other. */
let operations: Record<string, Partial<Record<string, Send>>> | undefined;
const allOperations = (): Record<string, Record<string, Send>> => ({
  contact: {
    ...records(cloud.contacts as any), create: createLatest('contacts', record => cloud.contacts.create(record)),
    update: ({ id, payload, contactInfo }) => cloud.contacts.update(id, payload, contactInfo),
    sync: ({ contacts, options }) => cloud.contacts.syncWhatsAppContacts(contacts, options),
  },
  knowledge: { ...records(cloud.knowledge as any), create: createLatest('knowledgeEntries', record => cloud.knowledge.create(record)), bulkUpsert: ({ entries }) => cloud.knowledge.bulkUpsert(entries) },
  message: { ...records(cloud.messages as any), create: createLatest('messages', record => cloud.messages.create(record)), bulkUpsert: ({ messages }) => cloud.messages.bulkUpsert(messages) },
  // Created and changed to-dos are not queued, the sync finds them.
  todo: { delete: ({ id, user }) => todoSyncManager.sendDeletion(id, user) },
  campaign: {
    ...records(cloud.campaigns as any),
    create: ({ id }) => cloud.campaigns.createOnce(id),
    start: ({ id }) => cloud.campaigns.start(id),
    pause: ({ id }) => cloud.campaigns.pause(id),
    resume: ({ id }) => cloud.campaigns.resume(id),
    cancel: ({ id }) => cloud.campaigns.cancel(id),
    bulkUpsert: ({ campaigns }) => cloud.campaigns.bulkUpsert(campaigns),
  },
  setting: {
    set: ({ key, value }) => cloud.settings.set(key, value),
    delete: ({ key }) => cloud.settings.delete(key),
    bulkUpsert: ({ settings }) => cloud.settings.bulkUpsert(settings),
  },
  timeBasedReply: { ...records(cloud.timeBasedReplies as any), create: createLatest('timeBasedReplies', record => cloud.timeBasedReplies.create(record)), bulkUpsert: ({ replies }) => cloud.timeBasedReplies.bulkUpsert(replies) },
  action: {
    ...records(cloud.actions as any),
    create: ({ id }) => cloud.actions.createOnce(id),
    bulkUpsert: ({ actions }) => cloud.actions.bulkUpsert(actions),
  },
  customTag: {
    ...lookedUp(cloud.customTags as any, customTagInCloud),
    create: async ({ id }) => {
      const missing = !(await customTagInCloud(id));
      const tag = missing && await localDataProvider.customTags.get(id);
      if (tag) await cloud.customTags.create(tag);
    },
    bulkUpsert: ({ tags }) => cloud.customTags.bulkUpsert(tags),
  },
  media: {
    ...lookedUp(cloud.media as any, id => cloud.media.get(id)),
    create: ({ id }) => cloud.media.createOnce(id),
    incrementUsageCount: ({ id, usedCount, version }) => cloud.media.update(id, { usedCount, version }),
    bulkUpsert: ({ media }) => cloud.media.bulkUpsert(media),
  },
  mediaTag: {
    ...lookedUp(cloud.mediaTags as any, id => cloud.mediaTags.get(id)),
    create: ({ id }) => cloud.mediaTags.createOnce(id),
    incrementUsage: ({ id, usageCount, version }) => cloud.mediaTags.update(id, { usageCount, version }),
    bulkUpsert: ({ tags }) => cloud.mediaTags.bulkUpsert(tags),
  },
  aiAnalysisReport: { ...records(cloud.aiAnalysisReports as any), create: createLatest('aiAnalysisReports', record => cloud.aiAnalysisReports.create(record)), bulkUpsert: ({ reports }) => cloud.aiAnalysisReports.bulkUpsert(reports) },
  aiPrompt: { ...records(cloud.aiPrompts as any), create: createLatest('aiPrompts', record => cloud.aiPrompts.create(record)), bulkUpsert: ({ prompts }) => cloud.aiPrompts.bulkUpsert(prompts) },
  callLog: {
    bulkUpsert: ({ logs }) => cloud.callLogs.bulkUpsert(logs),
    delete: ({ id }) => cloud.callLogs.delete(id),
  },
  plugin: {
    ...records(cloud.plugins as any),
    create: ({ id }) => cloud.plugins.createOnce(id),
    toggle: ({ id, enabled }) => cloud.plugins.toggle(id, enabled),
    bulkUpsert: ({ plugins }) => cloud.plugins.bulkUpsert(plugins),
  },
});

/** What sends a change that waited, also after a restart. Null for a change that is not known. */
export function queuedOperation(change: { operationType: string; entityType: string; payload?: any }): (() => Promise<unknown>) | null {
  operations ??= allOperations();
  const send: Send | undefined = operations[recordType(change.entityType)]?.[change.operationType];
  return send && change.payload ? () => send(change.payload) : null;
}
