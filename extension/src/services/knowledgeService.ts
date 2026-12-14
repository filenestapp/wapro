import type { DbKnowledgeEntry } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type { KnowledgeEntryCreatePayload, KnowledgeEntryUpdatePayload } from './dataProviders/types';

export const knowledgeService = {
  async list(): Promise<DbKnowledgeEntry[]> {
    return getDataProvider().knowledge.list();
  },

  async create(payload: KnowledgeEntryCreatePayload): Promise<DbKnowledgeEntry> {
    return getDataProvider().knowledge.create(payload);
  },

  async update(id: string, payload: KnowledgeEntryUpdatePayload): Promise<DbKnowledgeEntry | null> {
    return getDataProvider().knowledge.update(id, payload);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().knowledge.delete(id);
  },

  async bulkUpsert(entries: Array<KnowledgeEntryCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().knowledge.bulkUpsert(entries);
  },
};

export type { KnowledgeEntryCreatePayload, KnowledgeEntryUpdatePayload };
