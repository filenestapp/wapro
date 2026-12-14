import api from './api';

export interface KnowledgeEntry {
  id: string;
  title: string;
  answer: string;
  tags: string[];
  updatedAt: string;
  version: number;
  source: string;
}

export interface KnowledgeEntryPayload {
  id?: string;
  title: string;
  answer: string;
  tags?: string[];
}

const extractEntries = (response: any): KnowledgeEntry[] => {
  const entries = response?.data?.entries ?? response?.data ?? [];
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries.map((entry: any) => ({
    id: entry.id,
    title: entry.title,
    answer: entry.answer,
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    updatedAt: entry.updatedAt,
    version: entry.version,
    source: entry.source,
  }));
};

const extractEntry = (response: any): KnowledgeEntry => {
  const entry = response?.data ?? response ?? {};
  return {
    id: entry.id,
    title: entry.title ?? '',
    answer: entry.answer ?? '',
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    updatedAt: entry.updatedAt ?? new Date().toISOString(),
    version: entry.version ?? 1,
    source: entry.source ?? 'admin',
  };
};

export const fetchKnowledgeEntries = async (): Promise<KnowledgeEntry[]> => {
  const response = await api.get<any>('/knowledge');
  return extractEntries(response);
};

export const createKnowledgeEntry = async (payload: KnowledgeEntryPayload): Promise<KnowledgeEntry> => {
  const response = await api.post<any>('/knowledge', {
    id: payload.id,
    title: payload.title,
    answer: payload.answer,
    tags: payload.tags ?? [],
  });
  return extractEntry(response);
};

export const updateKnowledgeEntry = async (id: string, payload: KnowledgeEntryPayload): Promise<KnowledgeEntry> => {
  const response = await api.patch<any>(`/knowledge/${encodeURIComponent(id)}`, {
    title: payload.title,
    answer: payload.answer,
    tags: payload.tags ?? [],
  });
  return extractEntry(response);
};

export const deleteKnowledgeEntry = async (id: string): Promise<void> => {
  await api.delete(`/knowledge/${encodeURIComponent(id)}`);
};
