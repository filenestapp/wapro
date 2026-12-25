import Dexie, { type Transaction } from 'dexie';
import { isSameRun, keepSentResults } from '../../services/campaignResults';
import { reconcileCsvDownload } from '../../services/csvCampaignRecovery';
import type { DbCampaign } from '../../types/whatsapp';
import type { WAProDatabase } from './schema';
import { normalizeDateValue, normalizeKnowledgeTags } from './normalizers';

type VersionedEntity = { version?: number; updatedAt?: Date };

/** A transaction whose changes the cloud does not get. They keep the version. */
export type LocalChange = Transaction & { localOnly?: boolean };

const ensureUpdatedAt = <T extends VersionedEntity>(modifications: Partial<T>) => {
  if (modifications.updatedAt === undefined) {
    modifications.updatedAt = new Date() as any;
  }
};

const withVersionBump = <T extends VersionedEntity>(modifications: Partial<T>, existing: T) => {
  if ('version' in modifications) {
    return modifications;
  }

  const hasRealChange = Object.keys(modifications).length > 0;
  if (!hasRealChange) {
    return;
  }

  const prev = (existing as any).version ?? 0;
  return { ...modifications, version: prev + 1 };
};

/** What this device writes to a contact by itself, for example with every message. The server has the same list. */
export const AUTOMATIC_CONTACT_FIELDS = new Set([
  'lastMessage', 'lastMessageTimestamp', 'lastSyncMessageId', 'lastSyncMessageTimestamp', 'lastSyncedMessageId', 'lastSyncedMessageTimestamp',
  'lastSyncedCloudMessageId', 'lastSyncedCloudMessageTimestamp', 'lastProfilePictureUpdate', 'profilePicThumb', 'lastStatsMessageId',
]);

/** The changed fields that only a person changes. */
export const personFields = (customData?: object): string[] =>
  Object.entries(customData ?? {}).filter(([field, value]) => value !== undefined && !AUTOMATIC_CONTACT_FIELDS.has(field)).map(([field]) => field);

export const isFilled = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);

/** How far this device has got with the messages of a contact. Another device can be further or less far. */
export const isMessagePosition = (field: string) => AUTOMATIC_CONTACT_FIELDS.has(field) && /^last(Sync|Stats)/.test(field);

/** Whether a person can have made the change. The contactInfo comes from WhatsApp. */
const isContactEdit = (modifications: Record<string, any>, existing: any) => Object.entries(modifications).some(([path, value]) => {
  const [part, field] = path.split('.');
  if (part === 'contactInfo' || part === 'updatedAt' || part === 'createdAt') return false;
  if (part === 'customData' && AUTOMATIC_CONTACT_FIELDS.has(field)) return false;
  // Dexie also reports a list that was replaced by an equal one.
  return JSON.stringify(Dexie.getByKeyPath(existing, path)) !== JSON.stringify(value);
});

export const registerHooks = (db: WAProDatabase) => {
  db.contacts.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.contacts.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    // A new version would replace an edit in the cloud. The new time is enough to upload the rest.
    if (!('version' in modifications) && !isContactEdit(modifications, existing)) return { ...modifications };
    return withVersionBump(modifications, existing);
  });

  db.messages.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.isActive = obj.isActive !== false;
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.messages.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.campaigns.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.status = obj.status || 'draft';
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.campaigns.hook('updating', (modifications, _primKey, existing, transaction) => {
    if ((transaction as LocalChange).localOnly) return;
    ensureUpdatedAt(modifications);
    const recovered = reconcileCsvDownload(existing, modifications) ?? keepSentResults(existing, modifications);
    // Dexie applies returned changes over the requested value. Include the
    // timestamp added to the diff above, and let CSV protections win last.
    // Another device sends it now, or has sent it, so this one must not pause it or go on with it.
    const { version, resumedAt } = modifications as Partial<DbCampaign>;
    const elsewhere = version !== undefined && !isSameRun(existing.resumedAt, resumedAt);
    if (recovered || elsewhere) return { ...modifications, ...recovered, ...(elsewhere ? { runId: undefined } : {}) };
    return withVersionBump(modifications, existing);
  });

  db.logs.hook('creating', (_primKey, obj) => {
    obj.timestamp = new Date() as any;
  });

  db.todos.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.completed = obj.completed === true;
    obj.contactIds = Array.isArray(obj.contactIds) ? obj.contactIds : [];
    if (obj.dueDate && !(obj.dueDate instanceof Date)) {
      try {
        obj.dueDate = new Date(obj.dueDate as any);
      } catch {}
    }
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.todos.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.timeBasedReplies.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.enabled = obj.enabled !== false;
    obj.daysOfWeek = Array.isArray(obj.daysOfWeek) ? obj.daysOfWeek : [];
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.timeBasedReplies.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.actions.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.actions.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.knowledgeEntries.hook('creating', (_primKey, obj) => {
    const createdAt = obj.createdAt ? normalizeDateValue(obj.createdAt as any) : new Date();
    obj.createdAt = createdAt as any;
    obj.updatedAt = obj.updatedAt ? normalizeDateValue(obj.updatedAt as any) : createdAt;
    if (!obj.id) {
      obj.id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    obj.tags = Array.isArray(obj.tags) ? obj.tags : [];
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.knowledgeEntries.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    if ('tags' in modifications && modifications.tags !== undefined) {
      modifications.tags = normalizeKnowledgeTags(modifications.tags);
    }
    return withVersionBump(modifications, existing);
  });

  db.customTags.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    if (obj.version === undefined) obj.version = 1;
    return obj;
  });

  db.customTags.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.mediaTags.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    if (obj.version === undefined) obj.version = 1;
    if (obj.usageCount === undefined) obj.usageCount = 0;
    return obj;
  });

  db.mediaTags.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.knowledgeTranslations.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.translatedAt = new Date();
    return obj;
  });

  db.knowledgeTranslations.hook('updating', modifications => {
    ensureUpdatedAt(modifications);
    return modifications;
  });

  db.aiAnalysisReports.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.status = obj.status || 'processing';
    if (obj.version === undefined) obj.version = 1;
    if (!obj.id) {
      obj.id = `ai_report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    return obj;
  });

  db.aiAnalysisReports.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.aiPrompts.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = new Date();
    obj.isActive = obj.isActive !== false;
    obj.isBuiltIn = obj.isBuiltIn === true;
    obj.usageCount = obj.usageCount || 0;
    if (obj.version === undefined) obj.version = 1;
    if (!obj.id) {
      obj.id = `ai_prompt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    return obj;
  });

  db.aiPrompts.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });

  db.media.hook('creating', (_primKey, obj) => {
    obj.createdAt = new Date();
    obj.updatedAt = obj.updatedAt ?? new Date(); // an entry from the cloud keeps its time, so it is not sent back
    obj.usedCount = obj.usedCount || 0;
    obj.tags = Array.isArray(obj.tags) ? obj.tags : [];
    if (obj.version === undefined) obj.version = 1;
    if (!obj.id) {
      obj.id = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }
    return obj;
  });

  db.media.hook('updating', (modifications, _primKey, existing) => {
    ensureUpdatedAt(modifications);
    return withVersionBump(modifications, existing);
  });
};
