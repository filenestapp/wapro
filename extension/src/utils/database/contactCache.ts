import type { DbContact } from '../../types/whatsapp';
import type { ContactFilter } from '../../services/dataProviders/types';

interface CacheEntry {
  data: DbContact[];
  lastUpdated: number;
}

const CACHE_TTL = 5 * 60 * 1000;

const cache = new Map<string, CacheEntry>();

export const contactCache = {
  get(key: string): DbContact[] | null {
    const entry = cache.get(key);
    if (!entry) return null;
    return [...entry.data];
  },
  set(key: string, data: DbContact[]) {
    cache.set(key, { data: [...data], lastUpdated: Date.now() });
  },
  invalidateKey(key: string) {
    cache.delete(key);
  },
  invalidate() {
    cache.clear();
  },
  invalidateAll() {
    cache.clear();
  },
};

export const invalidateContactCache = (key?: string) => {
  if (key) {
    contactCache.invalidateKey(key);
  } else {
    contactCache.invalidateAll();
  }
};

export const getCacheKey = (filter: ContactFilter): string =>
  JSON.stringify({
    search: filter.search || '',
    tags: (filter.tags || []).sort(),
  });
