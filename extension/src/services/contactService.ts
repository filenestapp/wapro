import type { DbContact, WAContact, ChatMessage } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type { ContactFilter, ContactSyncOptions } from './dataProviders/types';
import whatsappService from './whatsapp';
import { debugLogger } from '../utils/debug';
import messageStatsService from './messageStatsService';
import { chatListSyncManager } from './sync/chatListSyncManager';
import { apiClient } from './apiClient';
import { db } from '../utils/database';
import { isCloudSyncEnabled } from './syncTimeManager';

// Profile picture update queue
const PROFILE_PICTURE_UPDATE_QUEUE = new Map<string, Promise<void>>();
const PROFILE_PICTURE_UPDATE_DELAY = 200; // 200ms delay between updates
let activeUpdateCount = 0; // Track number of updates that pass 1-day check

// Async queue for single profile picture update
async function queueProfilePictureUpdate(contactId: string): Promise<void> {
  const contact = await contactService.get(contactId);

  if (!contact) {
    //debugLogger.log(`Contact ${contactId} not found, skipping profile picture update`);
    return;
  }

  // Check if already in queue
  if (PROFILE_PICTURE_UPDATE_QUEUE.has(contactId)) {
    return PROFILE_PICTURE_UPDATE_QUEUE.get(contactId);
  }

  const updatePromise = (async () => {
    try {

      // Check 1-day rule to reduce API calls
      const lastUpdate = contact.customData?.lastProfilePictureUpdate;
      const oneDayAgo = Date.now() - 1 * 24 * 60 * 60 * 1000;

      if (lastUpdate && lastUpdate > oneDayAgo) {
        // debugLogger.log(`Skipping profile picture update for ${contactId} (updated within 1 day)`);
        return;
      }

      // Increment counter for actual updates
      const currentIndex = activeUpdateCount++;

      // Add delay before actual update (except for first one)
      if (currentIndex > 0) {
        await new Promise(resolve => setTimeout(resolve, PROFILE_PICTURE_UPDATE_DELAY));
      }

      // Fetch profile picture from WhatsApp
      debugLogger.log(`Fetching profile picture for ${contactId}`);
      const profilePicUrl = await whatsappService.getProfilePicture(contactId);

      // Update contact with new profile picture in customData (for reliable updates)
      await contactService.update(contactId, {
        lastProfilePictureUpdate: Date.now(),
        profilePicThumb: profilePicUrl || contact.customData?.profilePicThumb || ''
      });

      debugLogger.log(`Profile picture updated for ${contactId}`, profilePicUrl);

    } catch (error) {
      debugLogger.warn(`Failed to update profile picture for ${contactId}:`, error);
    } finally {
      // Remove from queue after completion
      PROFILE_PICTURE_UPDATE_QUEUE.delete(contactId);
    }
  })();

  PROFILE_PICTURE_UPDATE_QUEUE.set(contactId, updatePromise);
  return updatePromise;
}

// Batch queue profile picture updates for multiple contacts
async function queueUpdates(contacts: WAContact[]): Promise<void> {
  if (!contacts?.length) {
    return;
  }

  debugLogger.log(`Queueing profile picture updates for ${contacts.length} contacts`);

  // Reset counter for new batch
  activeUpdateCount = 0;

  // Read all synced message IDs once at the beginning (avoid repeated reads in loop)
  const allSyncedRecords = await db.excludeMessageIds.toArray();
  const syncedMessageIdSet = new Set(allSyncedRecords.map(record => record.messageId));
  debugLogger.log(`Loaded ${syncedMessageIdSet.size} synced message IDs from excludeMessageIds table`);

  // Queue all updates in parallel
  // Only contacts that pass 1-day check will have delays
  const updatePromises = contacts.map((contact) => {
    if (!contact?.id) return Promise.resolve();
    return Promise.all([
      queueProfilePictureUpdate(contact.id).catch(error => {
        debugLogger.warn(`Profile picture update failed for ${contact.id}:`, error);
      }),
      queueMessageStatsUpdatesForContact(contact, syncedMessageIdSet).catch(error => {
        debugLogger.warn(`Message stats update failed for ${contact.id}:`, error);
      })
    ]);
  });

  await Promise.all(updatePromises);

  debugLogger.log('All updates processed (profile pictures + message stats)');
}

/**
 * Sync chat messages to cloud server
 * Filters out already synced messages using excludeMessageIds table
 * Updates excludeMessageIds table after successful sync
 * Splits messages into batches of max 200 messages per batch
 *
 * @param contactId - Contact ID for logging
 * @param messages - Messages to sync
 * @param syncedMessageIdSet - Set of already synced message IDs (optional, will be read if not provided)
 * @returns Promise<void>
 */
async function syncChatMessagesToCloud(
  contactId: string,
  syncedMessageIdSet?: Set<string>
): Promise<void> {

  const isCloudSync = await isCloudSyncEnabled();
  if (!isCloudSync) {
    return;
  }
  const dbContact = await contactService.get(contactId);

  if (!dbContact) {
    debugLogger.log(`[MessageStats] Contact ${contactId} not found in database`);
    return;
  }
  const syncResult = await chatListSyncManager.syncContactMessages(dbContact, 200, false, false, true);
  if (syncResult.messageCount > 0) {
    debugLogger.log(`[MessageStats] Sync result for ${contactId}:`, syncResult);
  }
  const messages = syncResult.messages;

  if (!messages || messages.length <= 0) {
    return;
  }

  try {
    // Read synced message IDs if not provided
    let effectiveSyncedSet = syncedMessageIdSet;

    if (!effectiveSyncedSet) {
      const allSyncedRecords = await db.excludeMessageIds.toArray();
      effectiveSyncedSet = new Set(allSyncedRecords.map(record => record.messageId));
    }

    // Filter out already synced messages
    const unsyncedMessages = messages.filter(m => !effectiveSyncedSet.has(m.id));

    if (unsyncedMessages.length === 0) {
      debugLogger.log(`[CloudSync] All ${messages.length} messages already synced for ${contactId}`);
      return;
    }

    debugLogger.log(`[CloudSync] Syncing ${unsyncedMessages.length} unsynced messages to cloud for ${contactId}`);

    // Split into batches of max 200 messages
    const batchSize = 200;
    const batches: ChatMessage[][] = [];

    for (let i = 0; i < unsyncedMessages.length; i += batchSize) {
      batches.push(unsyncedMessages.slice(i, i + batchSize));
    }

    debugLogger.log(`[CloudSync] Split into ${batches.length} batches for ${contactId} (max ${batchSize} messages per batch)`);

    // Collect all successfully synced message IDs
    const successfullySyncedMessageIds: Array<{ messageId: string; timestamp: number }> = [];
    let totalSyncedCount = 0;

    // Sync each batch
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batch = batches[batchIndex];
      const batchNumber = batchIndex + 1;
      const batchCount = batches.length;

      try {
        debugLogger.log(`[CloudSync] Syncing batch ${batchNumber}/${batchCount} (${batch.length} messages) for ${contactId}`);

        // Sync this batch to cloud using HTTP (skip WebSocket)
        await apiClient.request('/user/sync/chat-messages', {
          method: 'POST',
          body: {
            messages: batch
          }
        });

        debugLogger.log(`[CloudSync] Successfully synced batch ${batchNumber}/${batchCount} for ${contactId}`);

        // Collect message IDs from this batch
        successfullySyncedMessageIds.push(
          ...batch.map(m => ({
            messageId: m.id,
            timestamp: m.timestamp || Date.now()
          }))
        );

        totalSyncedCount += batch.length;
      } catch (error) {
        debugLogger.warn(`[CloudSync] Failed to sync batch ${batchNumber}/${batchCount} for ${contactId}:`, error);
        // Continue with next batch even if this batch failed
      }
    }

    // Batch update excludeMessageIds table with all successfully synced messages
    if (successfullySyncedMessageIds.length > 0) {
      const recordsToAdd = successfullySyncedMessageIds.map(item => ({
        id: item.messageId,
        messageId: item.messageId,
        timestamp: item.timestamp,
        createdAt: new Date()
      }));
      await db.excludeMessageIds.bulkPut(recordsToAdd);

      debugLogger.log(`[CloudSync] Added ${successfullySyncedMessageIds.length} message IDs to excludeMessageIds table for ${contactId} (${totalSyncedCount}/${unsyncedMessages.length} total synced)`);
    }

    debugLogger.log(`[CloudSync] Completed syncing ${totalSyncedCount}/${unsyncedMessages.length} messages for ${contactId}`);
  } catch (error) {
    debugLogger.warn(`[CloudSync] Failed to sync messages to cloud for ${contactId}:`, error);
    throw error; // Re-throw to let caller handle the error
  }
}

/**
 * Queue message statistics updates for contacts (with WAContact objects)
 * Only processes individual contacts (c.us or lid format)
 * Uses incremental sync - only fetches new messages since last sync
 * Reads and updates lastStatsMessageId from contact.customData
 *
 * @param contact - WhatsApp contact object
 * @param syncedMessageIdSet - Set of already synced message IDs (shared across all contacts to avoid repeated reads)
 */
async function queueMessageStatsUpdatesForContact(
  contact: WAContact,
  syncedMessageIdSet: Set<string>
): Promise<void> {

  if (!contact.hasChat || !contact.preview?.id) {
    return;
  }

  const contactId = contact?.id || '';
  const individualContact = contactId.includes('@c.us') || contactId.includes('@lid');

  const dbContact = await contactService.get(contactId);

  if (!dbContact) {
    debugLogger.log(`[MessageStats] Contact ${contactId} not found in database`);
    return;
  }

  debugLogger.log(`[MessageStats] Processing sync for ${contactId}`);
  const syncResult = await chatListSyncManager.syncContactMessages(dbContact, 200, false, false);
  if (syncResult.messageCount > 0) {
    debugLogger.log(`[MessageStats] Sync result for ${contactId}:`, syncResult);
  }
  const messages = syncResult.messages;

  if (!messages || messages.length <= 0) {
    return;
  }

  try {
    if (individualContact) {
      // Get contact from database to access customData
      if (messages && messages.length > 0) {
        // Sync messages to cloud using the shared function
        await messageStatsService.processContactMessages(contact.id, messages, syncResult.lastSyncedMessageId, syncResult.lastSyncedMessageTimestamp);
        debugLogger.log(`[MessageStats] Processed ${messages.length} messages for ${contactId}`);
      } else {
        debugLogger.log(`[MessageStats] No new messages for ${contactId}`);
      }
    }

    await syncChatMessagesToCloud(contactId, syncedMessageIdSet);

  } catch (error) {
    debugLogger.warn(`[MessageStats] Failed to process ${contact.id}:`, error);
  }
}

/**
 * Export syncChatMessagesToCloud function for public use
 * Can be used to sync messages for any contact type (individual, group, etc.)
 */
export { syncChatMessagesToCloud };

/**
 * Queue message statistics updates for multiple contacts (by contactIds)
 * This is a legacy method for backward compatibility
 */
export async function queueMessageStatsUpdates(contactIds: string[]): Promise<void> {
  if (!contactIds?.length) {
    return;
  }

  debugLogger.log(`Queueing message stats updates for ${contactIds.length} contacts`);

  // Import dynamically to avoid circular dependencies
  const { default: messageStatsSyncManager } = await import('./sync/messageStatsSyncManager');

  // Process contacts in batches
  const batchSize = 5;
  for (let i = 0; i < contactIds.length; i += batchSize) {
    const batch = contactIds.slice(i, i + batchSize);
    await Promise.all(
      batch.map(contactId => messageStatsSyncManager.syncContactStats(contactId))
    );
  }

  debugLogger.log('All message stats updates queued');
}

export const contactService = {
  async list(filter: ContactFilter = {}): Promise<DbContact[]> {
    return getDataProvider().contacts.list(filter);
  },

  async get(id: string): Promise<DbContact | null> {
    return getDataProvider().contacts.get(id);
  },

  async create(contact: Partial<DbContact>): Promise<DbContact> {
    return getDataProvider().contacts.create(contact);
  },

  async updateCustomData(id: string, payload: Partial<DbContact['customData']>): Promise<void> {
    return getDataProvider().contacts.update(id, payload);
  },

  async update(id: string, payload: Partial<DbContact['customData']>, contactInfo?: WAContact): Promise<void> {
    return getDataProvider().contacts.update(id, payload, contactInfo);
  },


  async delete(id: string): Promise<void> {
    return getDataProvider().contacts.delete(id);
  },

  async syncWhatsAppContacts(
    contacts: WAContact[],
    options?: ContactSyncOptions
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
    if (!contacts?.length) {
      return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    }

    const contactsProvider = getDataProvider().contacts;
    const contactsToSync = await getContactsNeedingSync(contactsProvider.list.bind(contactsProvider), contacts);

    let result = { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    if (contactsToSync.length > 0) {
      // Perform main sync (excluding profile pictures for performance)
      result = await contactsProvider.syncWhatsAppContacts(contactsToSync, {
        ...options,
        skipProfilePicture: true // Skip profile picture fetching during main sync
      });
    }

    // After main sync, queue profile picture updates asynchronously for ALL contacts
    // The 1-day rule inside queueUpdate will reduce unnecessary API calls
    queueUpdates(contacts).catch(error => {
      debugLogger.warn('Profile picture update queue error:', error);
    });

    return result;
  },

  /**
   * Reset message statistics for all contacts
   * Clears all daily stats and sync-related fields
   */
  async resetMessageStats(): Promise<{ success: boolean; message: string }> {
    const result = await messageStatsService.resetStats();
    return result;
  },

  /**
   * Reset message statistics for a specific contact
   * @param contactId - Contact ID to reset stats for
   */
  async resetContactMessageStats(contactId: string): Promise<{ success: boolean; message: string }> {
    const result = await messageStatsService.resetContactStats(contactId);
    return result;
  },

};

async function getContactsNeedingSync(
  listContacts: () => Promise<DbContact[]>,
  incomingContacts: WAContact[]
): Promise<WAContact[]> {
  try {
    const existingContacts = await listContacts();
    // debugLogger.warn('need sync check', existingContacts.length, incomingContacts.length);
    if (!existingContacts.length) {
      return incomingContacts;
    }

    const existingSignatures = new Map<string, WAContact>();
    for (const contact of existingContacts) {
      if (contact?.id && contact.contactInfo) {
        existingSignatures.set(contact.id, contact.contactInfo);
      }
    }

    const contactsNeedingSync: WAContact[] = [];
    const keys = Object.keys(incomingContacts[0] || {}) as (keyof WAContact)[];

    for (const contact of incomingContacts) {
      if (!contact?.id) continue;
      const existingSignature = existingSignatures.get(contact.id);

      if (!existingSignature || diffContactInfo(keys, existingSignature, contact)) {
        // debugLogger.warn('Contact need sync:', contact.id);
        contactsNeedingSync.push(contact);
      }

      if(contact.duplicateIds && contact.duplicateIds.length > 0) {
        debugLogger.log('Contact has duplicates:', contact.id, contact.duplicateIds);
        for (const did of contact.duplicateIds) {
          contactService.delete(did);
        }
      }

    }
    debugLogger.log('Contact need sync length:', contactsNeedingSync.length);
    return contactsNeedingSync;
  } catch (error) {
    debugLogger.warn('Failed to diff contacts before sync. Falling back to full sync.', error);
    return incomingContacts;
  }
}

function diffContactInfo(keys: (keyof WAContact)[], existingContact: WAContact, newContact: WAContact): boolean {
  // const keys = ['name', 'displayName', 'phone', 'formattedPhone', 'pushname', 'shortName', 'formattedName', 'notifyName', 'status'] as const;
  //如何获得 WaContact的key（类型安全）
  for (const key of keys) {
    if (key == "id") continue;
    // if ( key == 'isMyContact') continue;
    if (key == "profilePicThumb") {
      // Always skip profile picture comparison as it's handled by async update queue
      continue;
    }
    if (key === "labels") {
      if (compareStringArrays(existingContact.labels || [], newContact.labels || [])) {
        // Labels are the same, skip comparison
        continue;
      }
      // If labels are different, we still want to sync the contact
      return true;
    }
    const value1 = existingContact[key as keyof WAContact];
    const value2 = newContact[key as keyof WAContact];
    if (value1 !== value2) {
      // debugLogger.warn(`Contact ${existingContact.id} ${key} changed:`, value1, value2);
      return true;
    }
  }
  return false;
}

//对比两个string[]是否相关
function compareStringArrays(arr1: string[], arr2: string[]): boolean {
  if (arr1.length !== arr2.length) {
    return false;
  }

  // Create sets for efficient comparison
  const set1 = new Set(arr1);
  const set2 = new Set(arr2);

  // Check if sets are equal
  if (set1.size !== set2.size) {
    return false;
  }

  for (const item of set1) {
    if (!set2.has(item)) {
      return false;
    }
  }

  return true;
}

// function createContactSignature(contact: WAContact): string {
//   if (!contact) {
//     return '';
//   }

//   const normalizeValue = (value: any): any => {
//     if (Array.isArray(value)) {
//       return value.map((item) => normalizeValue(item));
//     }
//     if (value && typeof value === 'object') {
//       return Object.keys(value)
//         .sort()
//         .reduce((acc, key) => {
//           const normalized = normalizeValue(value[key as keyof typeof value]);
//           if (normalized !== undefined) {
//             acc[key] = normalized;
//           }
//           return acc;
//         }, {} as Record<string, unknown>);
//     }
//     return value;
//   };

//   const normalizedContact = Object.keys(contact)
//     .sort()
//     .reduce((acc, key) => {
//       const normalizedValue = normalizeValue((contact as Record<string, any>)[key]);
//       if (normalizedValue !== undefined) {
//         acc[key] = normalizedValue;
//       }
//       return acc;
//     }, {} as Record<string, unknown>);

//   return JSON.stringify(normalizedContact);
// }
