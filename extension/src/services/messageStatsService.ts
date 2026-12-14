import { debugLogger } from '../utils/debug';
import { db } from '../utils/database';
import type { DbContactDailyStats, DbGlobalDailyStats } from '../types/whatsapp/database';
import type { ChatMessage } from '../types/whatsapp';
import { contactService } from './contactService';

/**
 * Message Statistics Service
 * Handles daily statistics calculation for contacts and global metrics
 */
export const messageStatsService = {
  /**
   * Check and migrate database schema for contactDailyStats
   * This ensures the compound index [contactId+date] exists
   */
  async checkAndMigrateSchema(): Promise<boolean> {
    try {
      // Test if the compound index exists by trying to query
      // Use equals with a non-existent contactId to test the index without returning data
      await db.contactDailyStats.where('[contactId+date]').equals(['__test__', '2000-01-01']).limit(1).toArray();

      // Check for old format data in contactDailyStats (data with id field as string or wrong format)
      const allContactStats = await db.contactDailyStats.toArray();
      for (const stat of allContactStats) {
        // If stat has a string 'id' field (old contactId-as-key format)
        if ((stat as any).id && typeof (stat as any).id === 'string') {
          debugLogger.warn('[MessageStats] Old format contactDailyStats data detected, clearing all stats...');
          await db.contactDailyStats.clear();
          await db.globalDailyStats.clear();
          debugLogger.log('[MessageStats] Cleared old format stats data.');
          return false;
        }
      }

      // Check for old format globalDailyStats (should have 'id' field if using old schema)
      try {
        const allGlobalStats = await db.globalDailyStats.toArray();
        for (const stat of allGlobalStats) {
          // If stat has an 'id' field, it's using old schema
          if ((stat as any).id !== undefined) {
            debugLogger.warn('[MessageStats] Old format globalDailyStats data detected, clearing...');
            await db.globalDailyStats.clear();
            debugLogger.log('[MessageStats] Cleared old format globalDailyStats data.');
            return false;
          }
        }
      } catch (error: any) {
        // If we can't read globalDailyStats, it might have schema issues
        // Try to clear it as a safety measure
        debugLogger.warn('[MessageStats] Could not read globalDailyStats, attempting to clear...');
        try {
          await db.globalDailyStats.clear();
          debugLogger.log('[MessageStats] Cleared globalDailyStats due to schema issues.');
          return false;
        } catch (clearError) {
          debugLogger.error('[MessageStats] Failed to clear globalDailyStats:', clearError);
          // If we can't clear it, recommend hard reset
          debugLogger.warn('[MessageStats] Schema issue detected. Run: await window.messageStatsService.hardResetDatabase()');
        }
      }

      debugLogger.log('[MessageStats] Database schema is up-to-date');
      return true;
    } catch (error: any) {
      if (error.name === 'SchemaError' && error.message.includes('[contactId+date]')) {
        debugLogger.warn('[MessageStats] Old schema detected, clearing data...');

        // Clear old data
        await db.contactDailyStats.clear();
        await db.globalDailyStats.clear();

        debugLogger.log('[MessageStats] Cleared old stats data. Please refresh the page to apply database upgrade.');
        return false;
      }
      throw error;
    }
  },

  /**
   * Process messages for a contact and update daily statistics
   * @param contactId - Contact ID
   * @param messages - Array of chat messages to process
   * @param lastSyncedMessageId - Last synced message ID from previous batch
   *                             Format: "false_xxx" for received messages, "true_xxx" for sent messages
   *                             Used to calculate response times across batches
   */
  async processContactMessages(
    contactId: string,
    messages: ChatMessage[],
    lastSyncedMessageId: string,
    lastSyncedMessageTimestamp: number
  ): Promise<void> {
    if (!messages || messages.length === 0) {
      debugLogger.log('[MessageStats] No messages to process for contact:', contactId);
      return;
    }

    try {
      // Check database schema before processing
      const isSchemaValid = await this.checkAndMigrateSchema();
      if (!isSchemaValid) {
        debugLogger.warn('[MessageStats] Schema migration required, skipping stats processing until page refresh');
        return;
      }

      debugLogger.log(
        `[MessageStats] Processing ${messages.length} messages for contact: ${contactId}, lastSyncedMessageId: ${lastSyncedMessageId || 'none'}`
      );

      // Group messages by date
      const messagesByDate = this.groupMessagesByDate(messages);

      // Process each date with incremental statistics
      for (const [date, dateMessages] of Object.entries(messagesByDate)) {
        await this.calculateContactDailyStatsIncremental(
          contactId,
          date,
          dateMessages,
          lastSyncedMessageId,
          lastSyncedMessageTimestamp
        );
      }

      // Update global stats for affected dates
      const affectedDates = Object.keys(messagesByDate);
      await this.updateGlobalStats(affectedDates);

      debugLogger.log('[MessageStats] Successfully processed stats for contact:', contactId);
    } catch (error) {
      debugLogger.error('[MessageStats] Error processing contact messages:', contactId, error);
    }
  },

  /**
   * Group messages by date (YYYY-MM-DD)
   */
  groupMessagesByDate(messages: ChatMessage[]): Record<string, ChatMessage[]> {
    const grouped: Record<string, ChatMessage[]> = {};

    for (const message of messages) {
      if (!message.timestamp) continue;

      const date = new Date(message.timestamp * 1000); // Convert to date
      const dateKey = this.formatDateKey(date);

      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }

      grouped[dateKey].push(message);
    }

    return grouped;
  },

  /**
   * Format date as YYYY-MM-DD
   */
  formatDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  },

  /**
   * Calculate daily statistics for a contact (REPLACED BY INCREMENTAL VERSION)
   * @deprecated Use calculateContactDailyStatsIncremental instead
   */
  async calculateContactDailyStats(
    contactId: string,
    date: string,
    messages: ChatMessage[]
  ): Promise<void> {
    // Count all received and sent messages
    const receivedCount = messages.filter(msg => !msg.fromMe && msg.type === 'chat').length;
    const repliedCount = messages.filter(msg => msg.fromMe && msg.type === 'chat').length;

    // Calculate reply rate
    const replyRate = receivedCount > 0 ? (repliedCount / receivedCount) * 100 : 0;

    // Calculate response times and slow responses
    const { avgResponseTime, slowResponseCount } = this.calculateResponseTimes(messages);

    // Get the last message ID for incremental updates
    const sortedMessages = [...messages].sort((a, b) => (a.id || '0').localeCompare(b.id || '0'));
    const lastMessageId = sortedMessages[sortedMessages.length - 1]?.id;

    // Check if stats already exist for this date using compound index
    const existingStats = await db.contactDailyStats
      .where('[contactId+date]')
      .equals([contactId, date])
      .first();

    const statsData: DbContactDailyStats = {
      contactId,
      date,
      receivedCount,
      repliedCount,
      replyRate,
      avgResponseTime,
      slowResponseCount,
      lastMessageId,
      createdAt: existingStats?.createdAt || new Date(),
      updatedAt: new Date(),
    };

    // Use put() for upsert (auto-increment id will be generated)
    await db.contactDailyStats.put(statsData);

    debugLogger.log(
      `[MessageStats] Contact ${contactId} date ${date}:`,
      `${receivedCount} received, ${repliedCount} replied, ${replyRate.toFixed(1)}% reply rate`
    );
  },

  /**
   * Calculate daily statistics for a contact with incremental update
   * This method accumulates statistics on top of existing data
   * @param contactId - Contact ID
   * @param date - Date key (YYYY-MM-DD)
   * @param messages - New messages to process
   * @param prevLastSyncedMessageId - Last synced message ID from previous batch
   *                                    Format: "false_xxx" for received, "true_xxx" for sent
   */
  async calculateContactDailyStatsIncremental(
    contactId: string,
    date: string,
    messages: ChatMessage[],
    prevLastSyncedMessageId: string,
    prevLastSyncedMessageTimestamp: number
  ): Promise<void> {
    // Get existing stats for this date
    // Use compound index [contactId+date] for efficient query
    const existingStats = await db.contactDailyStats
      .where('[contactId+date]')
      .equals([contactId, date])
      .first();

    // Initialize counters with existing values
    let receivedCount = existingStats?.receivedCount || 0;
    let repliedCount = existingStats?.repliedCount || 0;
    const existingResponseTimes: number[] = [];
    let existingSlowResponses = existingStats?.slowResponseCount || 0;

    // Collect existing response times for recalculation
    if (existingStats?.avgResponseTime && existingStats.avgResponseTime > 0) {
      // We can't extract individual response times from average, so we keep the existing average
      // and add new response times to it
      existingResponseTimes.push(existingStats.avgResponseTime);
    }

    // Initialize response time tracking
    const responseTimes: number[] = [...existingResponseTimes];
    let slowResponses = existingSlowResponses;
    const ONE_HOUR = 60 * 60 * 1000; // 1 hour in milliseconds
    const ONE_DAY = 24 * ONE_HOUR; // 24 hours

    // Step 1: Count all received and replied messages
    // This counts ALL messages, not just paired ones
    for (const message of messages) {
      if (!message.fromMe && message.type === 'chat') {
        receivedCount++;
      } else if (message.fromMe && message.type === 'chat') {
        repliedCount++;
      }
    }

    // Step 2: Handle cross-batch response time
    // If previous batch ended with a received message (false_ prefix)
    // AND this batch starts with a reply (sent message)
    // This counts the response time for the cross-batch IN -> OUT pair
    if (prevLastSyncedMessageId && prevLastSyncedMessageId.startsWith('false_')) {
      const firstMessage = messages[0];
      if (firstMessage && firstMessage.fromMe && firstMessage.type === 'chat') {
        // Calculate cross-batch response time
        // timestamp is in seconds, convert to milliseconds
        const responseTime = ((firstMessage.timestamp || 0) - prevLastSyncedMessageTimestamp) * 1000;

        // Only count reasonable response times (within 24 hours)
        if (responseTime > 0 && responseTime <= ONE_DAY) {
          responseTimes.push(responseTime);

          // Count slow responses (> 1 hour)
          if (responseTime > ONE_HOUR) {
            slowResponses++;
          }

          debugLogger.log(`[MessageStats] Cross-batch response time: ${responseTime}ms (${(responseTime / 1000).toFixed(1)}s)`);
        }
      }
    }

    // Step 3: Process all messages with sequential IN -> OUT pairing
    // After finding an OUT, start looking for the next IN
    let lookingForIn = true;
    let currentInMessage: ChatMessage | null = null;
    let pairCount = 0;

    for (const message of messages) {
      if (lookingForIn) {
        // Looking for a received message (IN)
        if (!message.fromMe && message.type === 'chat') {
          currentInMessage = message;
          lookingForIn = false; // Now look for OUT
          debugLogger.log(`[MessageStats] Found IN message #${pairCount + 1} at ${new Date(((message.timestamp || 0) * 1000)).toLocaleTimeString()}`);
        }
      } else {
        // Looking for a sent message (OUT)
        if (message.fromMe && message.type === 'chat') {
          if (currentInMessage) {
            // Calculate response time - timestamp is in seconds, convert to milliseconds
            const responseTime = ((message.timestamp || 0) - (currentInMessage.timestamp || 0)) * 1000;

            // Only count reasonable response times (within 24 hours)
            if (responseTime > 0 && responseTime <= ONE_DAY) {
              responseTimes.push(responseTime);
              pairCount++;

              // Count slow responses (> 1 hour)
              if (responseTime > ONE_HOUR) {
                slowResponses++;
              }

              debugLogger.log(`[MessageStats] Pair #${pairCount}: IN->OUT response time = ${responseTime}ms (${(responseTime / 1000).toFixed(1)}s)`);
            }
          }

          // Reset to look for next IN
          currentInMessage = null;
          lookingForIn = true;
        }
      }
    }

    debugLogger.log(`[MessageStats] Total messages: ${receivedCount} received, ${repliedCount} replied, ${pairCount} pairs found`);

    // Calculate new reply rate
    const replyRate = receivedCount > 0 ? (repliedCount / receivedCount) * 100 : 0;

    // Calculate average response time
    const avgResponseTime =
      responseTimes.length > 0
        ? Math.round(responseTimes.reduce((sum, time) => sum + time, 0) / responseTimes.length)
        : 0;

    // Get the last message ID (messages are already sorted chronologically)
    const lastMessageId = messages[messages.length - 1]?.id;

    // Prepare stats data
    // IMPORTANT: Do NOT include 'id' field - let auto-increment handle it
    const statsData: DbContactDailyStats = {
      contactId,
      date,
      receivedCount,
      repliedCount,
      replyRate,
      avgResponseTime,
      slowResponseCount: slowResponses,
      lastMessageId,
      createdAt: existingStats?.createdAt || new Date(),
      updatedAt: new Date(),
    };

    // Debug: log the data being saved
    debugLogger.log(`[MessageStats] Saving stats for ${contactId} on ${date}:`, {
      receivedCount,
      repliedCount,
      replyRate: replyRate.toFixed(1),
      hasData: !!statsData
    });

    // Save to database using put() for upsert
    // The ++id auto-increment will generate the primary key
    await db.contactDailyStats.put(statsData);

    debugLogger.log(
      `[MessageStats] Contact ${contactId} date ${date}:`,
      `${receivedCount} received, ${repliedCount} replied, ${replyRate.toFixed(1)}% reply rate ` +
      `(added ${messages.length} new messages)`
    );
  },

  /**
   * Calculate response times and count slow responses (LEGACY METHOD)
   * @deprecated Use calculateContactDailyStatsIncremental instead
   * Response time = time between paired IN and OUT messages
   * After finding an OUT, start looking for the next IN
   *
   * Note: This method only returns response times, not counts
   * Use calculateContactDailyStatsIncremental for full statistics
   */
  calculateResponseTimes(messages: ChatMessage[]): {
    avgResponseTime: number;
    slowResponseCount: number;
  } {
    const responseTimes: number[] = [];
    let slowResponses = 0;
    const ONE_HOUR = 60 * 60 * 1000; // 1 hour in milliseconds
    const ONE_DAY = 24 * ONE_HOUR; // 24 hours

    // Messages are already sorted chronologically
    // After finding an OUT, start looking for the next IN
    let lookingForIn = true;
    let currentInMessage: ChatMessage | null = null;

    for (const message of messages) {
      if (lookingForIn) {
        // Looking for a received message (IN)
        if (!message.fromMe && message.type === 'chat') {
          currentInMessage = message;
          lookingForIn = false; // Now look for OUT
        }
      } else {
        // Looking for a sent message (OUT)
        if (message.fromMe && message.type === 'chat') {
          if (currentInMessage) {
            // Calculate response time - timestamp is in seconds, convert to milliseconds
            const responseTime = ((message.timestamp || 0) - (currentInMessage.timestamp || 0)) * 1000;

            // Only count reasonable response times (within 24 hours)
            if (responseTime > 0 && responseTime <= ONE_DAY) {
              responseTimes.push(responseTime);

              // Count slow responses (> 1 hour)
              if (responseTime > ONE_HOUR) {
                slowResponses++;
              }
            }
          }

          // Reset to look for next IN
          currentInMessage = null;
          lookingForIn = true;
        }
      }
    }

    // Calculate average response time
    const avgResponseTime =
      responseTimes.length > 0
        ? responseTimes.reduce((sum, time) => sum + time, 0) / responseTimes.length
        : 0;

    return {
      avgResponseTime: Math.round(avgResponseTime),
      slowResponseCount: slowResponses,
    };
  },

  /**
   * Update global daily statistics by aggregating contact stats
   */
  async updateGlobalStats(dates: string[]): Promise<void> {
    for (const date of dates) {
      // Get all contact stats for this date
      const contactStats = await db.contactDailyStats.where('date').equals(date).toArray();

      if (contactStats.length === 0) {
        debugLogger.log(`[MessageStats] No contact stats for date: ${date}`);
        continue;
      }

      // Calculate global stats
      const activeContacts = contactStats.length;
      const receivedCount = contactStats.reduce((sum, stat) => sum + stat.receivedCount, 0);
      const repliedCount = contactStats.reduce((sum, stat) => sum + stat.repliedCount, 0);
      const replyRate = receivedCount > 0 ? (repliedCount / receivedCount) * 100 : 0;

      // Calculate average response time (weighted by received count)
      let totalResponseTime = 0;
      let totalResponseCount = 0;
      for (const stat of contactStats) {
        if (stat.avgResponseTime && stat.avgResponseTime > 0) {
          totalResponseTime += stat.avgResponseTime * stat.receivedCount;
          totalResponseCount += stat.receivedCount;
        }
      }
      const avgResponseTime =
        totalResponseCount > 0 ? totalResponseTime / totalResponseCount : 0;

      const slowResponseCount = contactStats.reduce((sum, stat) => sum + stat.slowResponseCount, 0);

      // Check if global stats already exist for this date
      const existingStats = await db.globalDailyStats.get(date);

      const globalStatsData: DbGlobalDailyStats = {
        date,
        activeContacts,
        receivedCount,
        repliedCount,
        replyRate,
        avgResponseTime: Math.round(avgResponseTime),
        slowResponseCount,
        createdAt: existingStats?.createdAt || new Date(),
        updatedAt: new Date(),
      };

      // Use put() to save (date is primary key)
      await db.globalDailyStats.put(globalStatsData);

      debugLogger.log(
        `[MessageStats] Global stats for ${date}:`,
        `${activeContacts} active contacts, ${receivedCount} received, ${repliedCount} replied`
      );
    }
  },

  /**
   * Get contact daily statistics for a date range
   */
  async getContactStats(contactId: string, startDate: string, endDate: string) {
    return await db.contactDailyStats
      .where('id')
      .equals(contactId)
      .and(stat => stat.date >= startDate && stat.date <= endDate)
      .toArray();
  },

  /**
   * Get global daily statistics for a date range
   */
  async getGlobalStats(startDate: string, endDate: string) {
    return await db.globalDailyStats
      .where('date')
      .between(startDate, endDate, true, true)
      .toArray();
  },

  /**
   * Reset all statistics and sync-related data
   * This will:
   * 1. Clear all contact daily statistics
   * 2. Clear all global daily statistics
   * 3. Clear lastSyncedMessageId from contacts' customData
   * 4. Clear lastStatsMessageId from contacts' customData
   * 5. Clear other sync-related fields
   */
  async resetStats(): Promise<{ success: boolean; message: string; deletedCounts: { contacts: number; global: number } }> {
    try {
      debugLogger.log('[MessageStats] Starting stats reset...');

      // Count stats before deletion
      const contactsStatsCount = await db.contactDailyStats.count();
      const globalStatsCount = await db.globalDailyStats.count();

      // Step 1: Clear contact daily statistics
      await db.contactDailyStats.clear();
      debugLogger.log(`[MessageStats] Cleared ${contactsStatsCount} contact daily stats`);

      // Step 2: Clear global daily statistics
      await db.globalDailyStats.clear();
      debugLogger.log(`[MessageStats] Cleared ${globalStatsCount} global daily stats`);

      // Step 3: Clear sync-related fields from contacts' customData
      const contacts = await db.contacts.toArray();
      let updatedCount = 0;

      for (const contact of contacts) {
        const customData = contact.customData || {};
        let needsUpdate = false;
        if(contact.id == '6586424504@c.us') {
          debugLogger.log('[MessageStats] Found target contact', contact, customData);
        }
        // Clear sync-related fields
        if (customData.lastSyncedMessageId) {
          customData.lastSyncedMessageId = '';
          needsUpdate = true;
        }

        if (customData.lastSyncedMessageTimestamp) {
          customData.lastSyncedMessageTimestamp = 0;
          needsUpdate = true;
        }

        if (customData.lastStatsMessageId) {
          customData.lastStatsMessageId = '';
          needsUpdate = true;
        }

        if (needsUpdate) {
          await contactService.updateCustomData(contact.id, customData);
          updatedCount++;
        }
      }

      debugLogger.log(`[MessageStats] Cleared sync data from ${updatedCount} contacts`);

      return {
        success: true,
        message: `Stats reset completed. Deleted ${contactsStatsCount} contact stats and ${globalStatsCount} global stats. Updated ${updatedCount} contacts.`,
        deletedCounts: {
          contacts: contactsStatsCount,
          global: globalStatsCount
        }
      };
    } catch (error) {
      debugLogger.error('[MessageStats] Failed to reset stats:', error);
      return {
        success: false,
        message: `Failed to reset stats: ${error instanceof Error ? error.message : 'Unknown error'}`,
        deletedCounts: { contacts: 0, global: 0 }
      };
    }
  },

  /**
   * Reset statistics for a specific contact
   * @param contactId - Contact ID to reset stats for
   */
  async resetContactStats(contactId: string): Promise<{ success: boolean; message: string }> {
    try {
      debugLogger.log(`[MessageStats] Resetting stats for contact: ${contactId}`);

      // Step 1: Clear contact daily statistics for this contact
      const deletedCount = await db.contactDailyStats
        .where('contactId')
        .equals(contactId)
        .delete();

      debugLogger.log(`[MessageStats] Deleted ${deletedCount} daily stats for ${contactId}`);

      // Step 2: Clear sync-related fields from contact's customData
      const contact = await db.contacts.get(contactId);
      if (contact && contact.customData) {
        const customData = { ...contact.customData };
        let needsUpdate = false;

        if (customData.lastSyncedMessageId) {
          delete customData.lastSyncedMessageId;
          needsUpdate = true;
        }

        if (customData.lastSyncedMessageTimestamp) {
          delete customData.lastSyncedMessageTimestamp;
          needsUpdate = true;
        }

        if (customData.lastStatsMessageId) {
          delete customData.lastStatsMessageId;
          needsUpdate = true;
        }

        if (needsUpdate) {
          await db.contacts.update(contactId, { customData });
          debugLogger.log(`[MessageStats] Cleared sync data for ${contactId}`);
        }
      }

      // Step 3: Recalculate global stats for affected dates
      // This is optional, but keeps global stats consistent
      await this.recalculateGlobalStats();

      return {
        success: true,
        message: `Contact ${contactId} stats reset completed. Deleted ${deletedCount} daily stats.`
      };
    } catch (error) {
      debugLogger.error(`[MessageStats] Failed to reset stats for ${contactId}:`, error);
      return {
        success: false,
        message: `Failed to reset stats for ${contactId}: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  },

  /**
   * Recalculate global statistics from scratch
   * This can be called after bulk updates or resets to keep global stats consistent
   */
  async recalculateGlobalStats(): Promise<void> {
    try {
      debugLogger.log('[MessageStats] Recalculating global stats...');

      // Clear existing global stats
      await db.globalDailyStats.clear();

      // Get all unique dates from contact stats
      const contactStats = await db.contactDailyStats.toArray();
      const uniqueDates = [...new Set(contactStats.map(stat => stat.date))];

      // Recalculate global stats for each date
      for (const date of uniqueDates) {
        await this.updateGlobalStats([date]);
      }

      debugLogger.log(`[MessageStats] Recalculated global stats for ${uniqueDates.length} dates`);
    } catch (error) {
      debugLogger.error('[MessageStats] Failed to recalculate global stats:', error);
    }
  },

  /**
   * Delete and recreate the entire database (USE WITH CAUTION)
   * This is a last resort when schema upgrades fail
   * Call this from browser console: window.messageStatsService.hardResetDatabase()
   */
  async hardResetDatabase(): Promise<{ success: boolean; message: string }> {
    try {
      debugLogger.log('[MessageStats] Starting hard database reset...');

      // Delete the entire database
      await db.delete();
      debugLogger.log('[MessageStats] Database deleted successfully');

      // Reload the page to recreate with fresh schema
      setTimeout(() => {
        window.location.reload();
      }, 1000);

      return {
        success: true,
        message: 'Database deleted. Page will reload in 1 second to recreate database with fresh schema.'
      };
    } catch (error) {
      debugLogger.error('[MessageStats] Failed to delete database:', error);
      return {
        success: false,
        message: `Failed to delete database: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  },
};

// Expose service to window for emergency console access
if (typeof window !== 'undefined') {
  (window as any).messageStatsService = messageStatsService;

  // Defer db exposure to avoid initialization order issues
  // Use setTimeout to ensure db is fully initialized
  setTimeout(() => {
    try {
      (window as any).db = db;
    } catch (error) {
      console.warn('[messageStatsService] Failed to expose db to window:', error);
    }
  }, 0);
}

export default messageStatsService;
