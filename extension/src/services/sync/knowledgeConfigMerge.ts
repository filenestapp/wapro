export interface KnowledgeConfigEntry {
  id?: string;
  title?: unknown;
}

export interface KnowledgeConfigMergeResult<T extends KnowledgeConfigEntry> {
  entries: T[];
  duplicateLocalIds: string[];
  skippedDuplicateTitles: number;
}

/**
 * Uses the same comparison rules for public and local knowledge titles so that
 * harmless formatting differences cannot create duplicate entries.
 */
export const normalizeKnowledgeTitle = (title: unknown): string => String(title ?? '')
  .normalize('NFKC')
  .trim()
  .replace(/\s+/g, ' ')
  .toLowerCase();

/**
 * Makes the public configuration authoritative by title.
 *
 * A matching local entry keeps its local id and is overwritten by the public
 * entry. Extra local records with the same title are returned for cleanup.
 * Duplicate titles in one public payload are applied once, using the first
 * occurrence as the deterministic winner.
 */
export const mergeKnowledgeConfigByTitle = <T extends KnowledgeConfigEntry>(
  incoming: T[],
  local: KnowledgeConfigEntry[]
): KnowledgeConfigMergeResult<T> => {
  const localIdsByTitle = new Map<string, string[]>();

  for (const entry of local) {
    const titleKey = normalizeKnowledgeTitle(entry.title);
    if (!titleKey || !entry.id) {
      continue;
    }

    const ids = localIdsByTitle.get(titleKey) || [];
    ids.push(String(entry.id));
    localIdsByTitle.set(titleKey, ids);
  }

  const seenIncomingTitles = new Set<string>();
  const entries: T[] = [];
  const duplicateLocalIds: string[] = [];
  let skippedDuplicateTitles = 0;

  for (const entry of incoming) {
    const titleKey = normalizeKnowledgeTitle(entry.title);
    if (!titleKey) {
      continue;
    }

    if (seenIncomingTitles.has(titleKey)) {
      skippedDuplicateTitles += 1;
      continue;
    }
    seenIncomingTitles.add(titleKey);

    const localIds = localIdsByTitle.get(titleKey) || [];
    const targetId = localIds[0];
    entries.push(targetId ? { ...entry, id: targetId } : entry);
    duplicateLocalIds.push(...localIds.slice(1));
  }

  return { entries, duplicateLocalIds, skippedDuplicateTitles };
};
