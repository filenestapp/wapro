/**
 * Message Index Service
 * Manages messageId-to-campaign mapping for efficient read receipt tracking
 * Uses IndexedDB for persistent storage
 */

import { debugLogger } from '../utils/debug';
import { db } from '../utils/database';

export interface MessageIndexEntry {
  messageId: string;
  campaignId: string;
  contactId: string;
  messageIndex?: number;
  mediaIndex?: number;
  timestamp: number;
}

export const normalizeMessageId = (value: any): string => {
  const rawValue = typeof value === 'string'
    ? value
    : value?._serialized || value?.id?._serialized || value?.id || '';
  const raw = String(rawValue || '').trim();
  if (!raw) return '';

  const withoutTrailingSeparator = raw.replace(/_+$/, '');
  const parts = withoutTrailingSeparator.split('_');
  if ((parts[0] === 'true' || parts[0] === 'false') && parts.length >= 3) {
    return parts[2];
  }

  return withoutTrailingSeparator;
};

class MessageIndexService {
  /**
   * Add or update a message index entry
   */
  async addEntry(entry: MessageIndexEntry): Promise<void> {
    try {
      const messageId = normalizeMessageId(entry.messageId);
      if (!messageId) {
        debugLogger.warn('[MessageIndex] Skip empty message id:', entry.messageId);
        return;
      }

      await db.messageIndex.put({
        messageId: messageId,
        campaignId: entry.campaignId,
        contactId: entry.contactId,
        messageIndex: entry.messageIndex,
        mediaIndex: entry.mediaIndex,
        timestamp: entry.timestamp
      });
      debugLogger.log('[MessageIndex] Added entry to DB:', entry.messageId, '→ campaign:', entry.campaignId);
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to add entry:', error);
    }
  }

  /**
   * Add multiple entries in batch
   */
  async addEntries(entries: MessageIndexEntry[]): Promise<void> {
    try {
      const dbEntries = entries
        .map(entry => ({
          messageId: normalizeMessageId(entry.messageId),
          campaignId: entry.campaignId,
          contactId: entry.contactId,
          messageIndex: entry.messageIndex,
          mediaIndex: entry.mediaIndex,
          timestamp: entry.timestamp
        }))
        .filter(entry => entry.messageId);
      await db.messageIndex.bulkPut(dbEntries);
      debugLogger.log('[MessageIndex] Added', entries.length, 'entries to DB');
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to add entries:', error);
    }
  }

  /**
   * Look up a message by its ID
   */
  async lookup(messageId: string): Promise<MessageIndexEntry | undefined> {
    try {
      const entry = await db.messageIndex.get(normalizeMessageId(messageId));
      if (!entry) return undefined;

      return {
        messageId: entry.messageId,
        campaignId: entry.campaignId,
        contactId: entry.contactId,
        messageIndex: entry.messageIndex,
        mediaIndex: entry.mediaIndex,
        timestamp: entry.timestamp
      };
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to lookup message:', error);
      return undefined;
    }
  }

  /**
   * Look up multiple messages by their IDs
   */
  async lookupMultiple(messageIds: string[]): Promise<MessageIndexEntry[]> {
    try {
      const normalizedIds = Array.from(new Set(messageIds.map(normalizeMessageId).filter(Boolean)));
      // Use Dexie's bulkGet for efficient multiple lookups
      const entries = await db.messageIndex.bulkGet(normalizedIds);

      return entries
        .filter((e): e is Exclude<typeof e, undefined> => e !== undefined)
        .map(entry => ({
          messageId: entry.messageId,
          campaignId: entry.campaignId,
          contactId: entry.contactId,
          messageIndex: entry.messageIndex,
          mediaIndex: entry.mediaIndex,
          timestamp: entry.timestamp
        }));
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to lookup multiple messages:', error);
      return [];
    }
  }

  /**
   * Remove entries for a specific campaign
   */
  async removeByCampaign(campaignId: string): Promise<number> {
    try {
      // Use where clause to find all entries for this campaign
      const entries = await db.messageIndex.where('campaignId').equals(campaignId).toArray();

      if (entries.length === 0) {
        debugLogger.log('[MessageIndex] No entries to remove for campaign:', campaignId);
        return 0;
      }

      // Delete all found entries
      const keys = entries.map(e => e.messageId);
      await db.messageIndex.bulkDelete(keys);

      debugLogger.log('[MessageIndex] Removed', keys.length, 'entries for campaign:', campaignId);
      return keys.length;
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to remove campaign entries:', error);
      return 0;
    }
  }

  /**
   * Clear all entries
   */
  async clear(): Promise<void> {
    try {
      await db.messageIndex.clear();
      debugLogger.log('[MessageIndex] Cleared all entries');
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to clear entries:', error);
    }
  }

  /**
   * Get index size
   */
  async size(): Promise<number> {
    try {
      return await db.messageIndex.count();
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to get count:', error);
      return 0;
    }
  }

  /**
   * Get all entries
   */
  async getAllEntries(): Promise<MessageIndexEntry[]> {
    try {
      const entries = await db.messageIndex.toArray();
      return entries.map(entry => ({
        messageId: entry.messageId,
        campaignId: entry.campaignId,
        contactId: entry.contactId,
        messageIndex: entry.messageIndex,
        mediaIndex: entry.mediaIndex,
        timestamp: entry.timestamp
      }));
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to get all entries:', error);
      return [];
    }
  }

  /**
   * Cleanup old entries (older than specified days)
   */
  async cleanup(olderThanDays: number = 30): Promise<number> {
    try {
      const cutoffTime = Date.now() - (olderThanDays * 24 * 60 * 60 * 1000);

      // Find all entries older than cutoff time
      const oldEntries = await db.messageIndex.where('timestamp').below(cutoffTime).toArray();

      if (oldEntries.length === 0) {
        return 0;
      }

      // Delete old entries
      const keys = oldEntries.map(e => e.messageId);
      await db.messageIndex.bulkDelete(keys);

      debugLogger.log('[MessageIndex] Cleaned up', keys.length, 'old entries (older than', olderThanDays, 'days)');
      return keys.length;
    } catch (error) {
      debugLogger.error('[MessageIndex] Failed to cleanup:', error);
      return 0;
    }
  }
}

// Export singleton instance
const messageIndexService = new MessageIndexService();
export default messageIndexService;
