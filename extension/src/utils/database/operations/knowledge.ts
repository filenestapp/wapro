import type { DbKnowledgeEntry } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';
import {
  KnowledgeEntryInput,
  KnowledgeEntryUpdateInput,
  generateKnowledgeEntryId,
  normalizeKnowledgeEntryForInsert,
  normalizeKnowledgeEntryForUpdate,
  normalizeKnowledgeTags,
  normalizeDateValue,
} from '../normalizers';

type Deps = { db: WAProDatabase; log: LogFn };

export const createKnowledgeOps = ({ db, log }: Deps) => ({
  async getKnowledgeEntries(): Promise<DbKnowledgeEntry[]> {
    try {
      const entries = await db.knowledgeEntries.orderBy('createdAt').toArray();
      return entries.map(entry => ({
        ...entry,
        tags: normalizeKnowledgeTags(entry.tags),
        createdAt: entry.createdAt instanceof Date ? entry.createdAt : normalizeDateValue(entry.createdAt),
        updatedAt: entry.updatedAt instanceof Date ? entry.updatedAt : normalizeDateValue(entry.updatedAt),
        version: entry.version ?? 0,
      }));
    } catch (error: any) {
      await log('error', 'Failed to get knowledge entries', { error: error.message });
      throw error;
    }
  },

  async getKnowledgeEntry(id: string): Promise<DbKnowledgeEntry | null> {
    try {
      const entry = await db.knowledgeEntries.get(id);
      if (!entry) {
        return null;
      }
      return {
        ...entry,
        tags: normalizeKnowledgeTags(entry.tags),
        createdAt: entry.createdAt instanceof Date ? entry.createdAt : normalizeDateValue(entry.createdAt),
        updatedAt: entry.updatedAt instanceof Date ? entry.updatedAt : normalizeDateValue(entry.updatedAt),
        version: entry.version ?? 0,
      };
    } catch (error: any) {
      await log('error', `Failed to get knowledge entry: ${id}`, { error: error.message });
      throw error;
    }
  },

  async addKnowledgeEntry(entry: KnowledgeEntryInput): Promise<DbKnowledgeEntry> {
    try {
      const record = normalizeKnowledgeEntryForInsert(entry);
      await db.knowledgeEntries.put(record);
      await log('info', `Knowledge entry added: ${record.title}`, { entryId: record.id });
      const stored = await db.knowledgeEntries.get(record.id!);
      return stored
        ? {
            ...stored,
            tags: normalizeKnowledgeTags(stored.tags),
            createdAt: stored.createdAt instanceof Date ? stored.createdAt : normalizeDateValue(stored.createdAt),
            updatedAt: stored.updatedAt instanceof Date ? stored.updatedAt : normalizeDateValue(stored.updatedAt),
            version: stored.version ?? 0,
          }
        : record;
    } catch (error: any) {
      await log('error', 'Failed to add knowledge entry', { error: error.message });
      throw error;
    }
  },

  async updateKnowledgeEntry(id: string, updates: KnowledgeEntryUpdateInput): Promise<DbKnowledgeEntry | null> {
    try {
      const existing = await db.knowledgeEntries.get(id);
      if (!existing) {
        return null;
      }

      const record = normalizeKnowledgeEntryForUpdate(existing, updates);
      await db.knowledgeEntries.put(record);
      await log('info', `Knowledge entry updated: ${id}`);

      const stored = await db.knowledgeEntries.get(id);
      return stored
        ? {
            ...stored,
            tags: normalizeKnowledgeTags(stored.tags),
            createdAt: stored.createdAt instanceof Date ? stored.createdAt : normalizeDateValue(stored.createdAt),
            updatedAt: stored.updatedAt instanceof Date ? stored.updatedAt : normalizeDateValue(stored.updatedAt),
            version: stored.version ?? 0,
          }
        : record;
    } catch (error: any) {
      await log('error', `Failed to update knowledge entry: ${id}`, { error: error.message });
      throw error;
    }
  },

  async deleteKnowledgeEntry(id: string): Promise<boolean> {
    try {
      await db.knowledgeEntries.delete(id);
      await log('info', `Knowledge entry deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete knowledge entry: ${id}`, { error: error.message });
      throw error;
    }
  },

  async bulkUpsertKnowledgeEntries(
    entries: KnowledgeEntryInput[]
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(entries) || entries.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    try {
      await db.transaction('rw', db.knowledgeEntries, async () => {
        for (const entry of entries) {
          const entryWithId = entry.id ? entry : { ...entry, id: generateKnowledgeEntryId() };
          const existing = entryWithId.id ? await db.knowledgeEntries.get(entryWithId.id) : undefined;

          if (existing) {
            const record = normalizeKnowledgeEntryForUpdate(existing, entryWithId);
            await db.knowledgeEntries.put(record);
            updatedIds.push(record.id!);
          } else {
            const record = normalizeKnowledgeEntryForInsert(entryWithId);
            await db.knowledgeEntries.put(record);
            addedIds.push(record.id!);
          }
        }
      });

      await log('info', 'Knowledge entries bulk upsert completed', {
        processed: entries.length,
        addedIds,
        updatedIds,
      });

      return { addedIds, updatedIds };
    } catch (error: any) {
      await log('error', 'Failed to bulk upsert knowledge entries', { error: error.message });
      throw error;
    }
  },
});

// Export type for IDE support
export type KnowledgeOps = ReturnType<typeof createKnowledgeOps>;
