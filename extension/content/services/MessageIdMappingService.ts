/**
 * MessageIdMappingService
 *
 * Persists shortId ↔ fullId message ID mappings in IndexedDB.
 * Decoupled from ChatMessageObserverUI so any module (WAProService, etc.)
 * can call `addMapping()` without importing the UI layer.
 *
 * Short ID:  "2A9A05F08DED242E613C"
 * Full ID:   "false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid"
 */

import Dexie, { Table } from 'dexie';
import { debugLogger } from '../utils/debug';
import { Singleton } from '../utils/Singleton';

// ---- Types ----

export interface MessageIdMapping {
  shortId: string;
  fullId: string;
  chatId: string;
  timestamp: number;
}

// ---- Dexie table ----

class MessageIdMappingDatabase extends Dexie {
  messageIdMap!: Table<MessageIdMapping, string>;

  constructor() {
    super('WAProMessageIdMap');
    this.version(1).stores({
      messageIdMap: 'shortId, fullId, chatId, timestamp',
    });
  }
}

// ---- Service ----

export class MessageIdMappingService extends Singleton<MessageIdMappingService> {
  private db: MessageIdMappingDatabase;
  private memCache: Map<string, string> = new Map();
  private readonly MAX_MEMORY_CACHE_SIZE = 1000;
  private readonly MAX_PRELOAD_PER_CHAT = 500;
  private readonly MAX_PROGRESSIVE_BATCHES = 20;

  protected constructor() {
    super();
    this.db = new MessageIdMappingDatabase();
  }

  // ---------- public API ----------

  /** Is this ID already in full serialized format? */
  isFullId(id: string): boolean {
    return id.includes('_') && id.includes('@');
  }

  /**
   * Extract short ID from full serialized ID.
   * "false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid"
   *  → "2A9A05F08DED242E613C"
   */
  extractShortId(fullId: string): string {
    const parts = fullId.split('_');
    return parts.length >= 3 ? parts[2] : fullId;
  }

  /**
   * Resolve a short DOM data-id to the full serialized ID.
   * Lookup order: in-memory → IndexedDB → progressive remote fetch.
   * Returns the raw shortId as fallback.
   */
  async resolve(
    rawId: string,
    currentChatId: string | undefined,
    fetchMessages: (chatId: string, options?: any) => Promise<{ id?: string }[]>,
  ): Promise<string> {
    if (this.isFullId(rawId)) return rawId;

    // 1. in-memory
    const mem = this.memCache.get(rawId);
    if (mem) return mem;

    // 2. IndexedDB
    try {
      const entry = await this.db.messageIdMap.get(rawId);
      if (entry) {
        this.memCache.set(rawId, entry.fullId);
        return entry.fullId;
      }
    } catch (e) {
      debugLogger.warn('[IdMapping] IndexedDB read failed:', e);
    }

    // 3. progressive remote fetch
    if (currentChatId) {
      const found = await this.progressiveFetch(currentChatId, rawId, fetchMessages);
      if (found) return found;
    }

    debugLogger.warn('[IdMapping] Could not resolve:', rawId);
    return rawId;
  }

  /**
   * Resolve only from memory/IndexedDB. This is safe for high-frequency DOM
   * injection because it never pages through WhatsApp history.
   */
  async resolveCached(rawId: string): Promise<string> {
    if (this.isFullId(rawId)) return rawId;

    const mem = this.memCache.get(rawId);
    if (mem) return mem;

    try {
      const entry = await this.db.messageIdMap.get(rawId);
      if (entry) {
        this.setMemory(entry.shortId, entry.fullId);
        return entry.fullId;
      }
    } catch (e) {
      debugLogger.warn('[IdMapping] IndexedDB cached read failed:', e);
    }

    return rawId;
  }

  /**
   * Add a single mapping. Persists to both memory and IndexedDB.
   * Safe to call from any module (e.g. WAProService new-message handler).
   */
  addMapping(fullId: string, chatId?: string): void {
    if (!this.isFullId(fullId)) return;
    const shortId = this.extractShortId(fullId);
    if (shortId === fullId) return;

    this.setMemory(shortId, fullId);
    this.db.messageIdMap
      .put({ shortId, fullId, chatId: chatId || '', timestamp: Date.now() })
      .catch((e: unknown) => debugLogger.warn('[IdMapping] IndexedDB write failed:', e));
  }

  /**
   * Preload all cached mappings for a given chat into in-memory cache.
   * Call when a chat is opened.
   */
  async preloadForChat(chatId: string): Promise<void> {
    try {
      const entries = await this.db.messageIdMap
        .where('chatId')
        .equals(chatId)
        .limit(this.MAX_PRELOAD_PER_CHAT)
        .toArray();
      for (const entry of entries) {
        if (!this.memCache.has(entry.shortId)) {
          this.setMemory(entry.shortId, entry.fullId);
        }
      }
      if (entries.length > 0) {
        debugLogger.log('[IdMapping] Preloaded', entries.length, 'entries for', chatId);
      }
    } catch (e) {
      debugLogger.warn('[IdMapping] Preload failed:', e);
    }
  }

  /** Clear in-memory cache (e.g. on init/reset). IndexedDB kept. */
  clearMemory(): void {
    this.memCache.clear();
  }

  private setMemory(shortId: string, fullId: string): void {
    if (this.memCache.has(shortId)) {
      this.memCache.delete(shortId);
    }
    this.memCache.set(shortId, fullId);
    while (this.memCache.size > this.MAX_MEMORY_CACHE_SIZE) {
      const oldestKey = this.memCache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.memCache.delete(oldestKey);
    }
  }

  // ---------- private ----------

  /**
   * Progressive batch fetch: 50 messages at a time using cursor pagination.
   * First batch: { count: 50 }
   * Later batches: { count: 50, direction: 'before', id: cursorId }
   * Stops when target is found or no more messages.
   */
  private async progressiveFetch(
    chatId: string,
    targetShortId: string,
    fetchMessages: (chatId: string, options?: any) => Promise<{ id?: string }[]>,
  ): Promise<string | null> {
    const BATCH_SIZE = 50;
    let cursorId: string | undefined;
    let batchIndex = 0;
    let totalNew = 0;

    try {
      while (batchIndex < this.MAX_PROGRESSIVE_BATCHES) {
        const options: any = { count: BATCH_SIZE };
        if (cursorId) {
          options.direction = 'before';
          options.id = cursorId;
        }

        const messages = await fetchMessages(chatId, options);
        if (!messages || messages.length === 0) break;

        const batch: MessageIdMapping[] = [];
        for (const msg of messages) {
          if (!msg.id) continue;
          const shortId = this.extractShortId(msg.id);
          if (shortId && shortId !== msg.id && !this.memCache.has(shortId)) {
            this.setMemory(shortId, msg.id);
            batch.push({ shortId, fullId: msg.id, chatId, timestamp: Date.now() });
            totalNew++;
          }
        }

        if (batch.length > 0) {
          await this.db.messageIdMap.bulkPut(batch);
        }

        if (this.memCache.has(targetShortId)) {
          debugLogger.log('[IdMapping] Resolved at batch', batchIndex, ':', totalNew, 'new');
          return this.memCache.get(targetShortId)!;
        }

        if (messages.length < BATCH_SIZE) break;

        const lastMsg = messages[messages.length - 1];
        if (lastMsg?.id) {
          cursorId = lastMsg.id;
        } else {
          break;
        }
        batchIndex++;
      }

      debugLogger.log('[IdMapping] Progressive fetch done:', totalNew, 'new entries');
    } catch (error) {
      debugLogger.error('[IdMapping] Progressive fetch failed:', error);
    }

    return null;
  }
}
