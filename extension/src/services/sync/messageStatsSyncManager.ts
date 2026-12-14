import { debugLogger } from '../../utils/debug';
import { db } from '../../utils/database';
import { chatListSyncManager } from './chatListSyncManager';
import messageStatsService from '../messageStatsService';
import type { ChatMessage } from '../../types/whatsapp';

/**
 * Message Statistics Sync Manager
 * Handles syncing message statistics from WhatsApp to local database
 */
class MessageStatsSyncManager {
  private isProcessing = false;
  private processingQueue = new Map<string, Promise<void>>();

  /**
   * Sync message statistics for a contact
   * @param contactId - Contact ID to sync
   */
  async syncContactStats(contactId: string): Promise<void> {
    // Prevent concurrent syncs for the same contact
    if (this.processingQueue.has(contactId)) {
      debugLogger.log(`[MessageStatsSync] Already syncing ${contactId}, skipping`);
      return;
    }

    const syncPromise = this.doSyncContactStats(contactId);
    this.processingQueue.set(contactId, syncPromise);

    try {
      await syncPromise;
    } finally {
      this.processingQueue.delete(contactId);
    }
  }

  /**
   * Perform the actual sync for a contact
   */
  private async doSyncContactStats(contactId: string): Promise<void> {
    try {
      debugLogger.log(`[MessageStatsSync] Starting sync for contact: ${contactId}`);

      // Get all messages for this contact using chatListSyncManager
      const messages = await chatListSyncManager.getFirstTimeSyncMessages(
        contactId,
        -1, // Get all messages
        true, // parseQuoteMsg
        false // download - skip downloads for stats
      );

      if (!messages || messages.length === 0) {
        debugLogger.log(`[MessageStatsSync] No messages found for ${contactId}`);
        return;
      }

      debugLogger.log(
        `[MessageStatsSync] Processing ${messages.length} messages for ${contactId}`
      );

      // Get last message and format its ID with prefix
      let lastSyncedMessageId = '';
      let lastSyncedMessageTimestamp = 0;
      if (messages.length > 0) {
        const lastMessage = messages[messages.length - 1];
        const prefix = lastMessage?.fromMe ? 'true' : 'false';
        lastSyncedMessageId = `${prefix}_${lastMessage.id}`;
        lastSyncedMessageTimestamp = lastMessage.timestamp || 0;
      }

      // Process messages through stats service
      await messageStatsService.processContactMessages(contactId, messages, lastSyncedMessageId, lastSyncedMessageTimestamp);

      debugLogger.log(`[MessageStatsSync] Successfully synced stats for ${contactId}`);
    } catch (error) {
      debugLogger.error(`[MessageStatsSync] Error syncing ${contactId}:`, error);
    }
  }

  /**
   * Sync multiple contacts
   */
  async syncMultipleContacts(contactIds: string[]): Promise<void> {
    if (!contactIds?.length) {
      return;
    }

    debugLogger.log(
      `[MessageStatsSync] Syncing stats for ${contactIds.length} contacts`
    );

    // Process contacts in batches to avoid overwhelming the system
    const batchSize = 5;
    for (let i = 0; i < contactIds.length; i += batchSize) {
      const batch = contactIds.slice(i, i + batchSize);
      await Promise.all(
        batch.map(contactId => this.syncContactStats(contactId))
      );
    }

    debugLogger.log('[MessageStatsSync] All contact stats synced');
  }

  /**
   * Get contacts that need stats sync (simplified version)
   * Returns the provided contactIds that need stats sync
   */
  async getContactsNeedingStatsSync(contactIds: string[]): Promise<string[]> {
    if (!contactIds?.length) {
      return [];
    }

    try {
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);

      const todayKey = this.formatDateKey(today);
      const yesterdayKey = this.formatDateKey(yesterday);

      const contactsNeedingSync: string[] = [];

      for (const contactId of contactIds) {
        // Check if stats exist for recent dates
        const hasRecentStats = await db.contactDailyStats
          .where('id')
          .equals(contactId)
          .and(stat => stat.date === todayKey || stat.date === yesterdayKey)
          .count();

        if (hasRecentStats === 0) {
          contactsNeedingSync.push(contactId);
        }
      }

      debugLogger.log(
        `[MessageStatsSync] Found ${contactsNeedingSync.length} contacts needing stats sync out of ${contactIds.length}`
      );

      return contactsNeedingSync;
    } catch (error) {
      debugLogger.error('[MessageStatsSync] Error getting contacts needing sync:', error);
      return [];
    }
  }

  /**
   * Format date as YYYY-MM-DD
   */
  formatDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Force re-sync all stats for a date range
   * @param contactIds - Contact IDs to sync
   * @param startDate - Start date (YYYY-MM-DD)
   * @param endDate - End date (YYYY-MM-DD)
   */
  async resyncStats(
    contactIds: string[],
    startDate: string,
    endDate: string
  ): Promise<void> {
    try {
      debugLogger.log(
        `[MessageStatsSync] Resyncing stats from ${startDate} to ${endDate} for ${contactIds.length} contacts`
      );

      // Delete existing stats for the date range
      await db.contactDailyStats
        .where('date')
        .between(startDate, endDate, true, true)
        .delete();

      await db.globalDailyStats
        .where('date')
        .between(startDate, endDate, true, true)
        .delete();

      debugLogger.log('[MessageStatsSync] Deleted existing stats for date range');

      // Sync all provided contacts
      await this.syncMultipleContacts(contactIds);

      debugLogger.log('[MessageStatsSync] Resync completed');
    } catch (error) {
      debugLogger.error('[MessageStatsSync] Error resyncing stats:', error);
    }
  }
}

export default new MessageStatsSyncManager();
