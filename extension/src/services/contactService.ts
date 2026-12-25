import type { DbContact, WAContact } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type { ContactFilter, ContactSyncOptions, ContactUpdateOptions } from './dataProviders/types';
import whatsappService from './whatsapp';
import { dbUtils, getCurrentDatabase } from '../utils/database';
import { debugLogger } from '../utils/debug';
import messageStatsService from './messageStatsService';
import { chatListSyncManager } from './sync/chatListSyncManager';
import { isCloudSyncEnabled } from './syncTimeManager';
import { watchAccount } from './currentAccount';
import { getCover } from './access';
import { areChatsKnown, setChatsKnown } from './chatsKnown';
import { CONTACTS_CHANGED_EVENT } from './sync/contactSyncManager';
import { skippedKey, updateSkipped } from './sync/skippedContacts';
import { isOldLink, noteReported } from '../utils/contactPairs';
import { isOwnContact, typedNames } from '../utils/ownContacts';
import { removeDuplicates, withKnownIds, withSureDuplicates } from './contactDuplicates';

const PROFILE_PICTURE_UPDATE_DELAY = 200; // 200ms delay between updates
const PROFILE_PICTURE_MAX_AGE = 24 * 60 * 60 * 1000;

/** Whom the last import did not add, and whether the account is still the same. */
let left: { contacts: WAContact[]; isSame: () => boolean } = { contacts: [], isSame: () => false };

type ImportOptions = ContactSyncOptions & { addOthers?: boolean };

/** The contacts whose pictures are still loaded, for one account. */
type PictureRun = { isSame: () => boolean; ids: Set<string>; done: Promise<void> };
let pictureRun: PictureRun | null = null;

/** Loads the pictures one after the other. That can take minutes, and ends when the account changes. */
function updateProfilePictures(ids: string[]): Promise<void> {
  const before = pictureRun;
  if (before?.isSame()) {
    ids.forEach(id => before.ids.add(id));
    return before.done;
  }
  const run: PictureRun = { isSame: watchAccount(), ids: new Set(ids), done: Promise.resolve() };
  pictureRun = run;
  run.done = (async () => {
    await before?.done;
    // It also reaches the ones that are added meanwhile.
    for (const id of run.ids) {
      if (!run.isSame()) break;
      try {
        if (await updateProfilePicture(id, run.isSame)) await new Promise(resolve => setTimeout(resolve, PROFILE_PICTURE_UPDATE_DELAY));
      } catch (error) {
        debugLogger.warn(`Failed to update profile picture for ${id}:`, error);
      }
      run.ids.delete(id);
    }
    if (pictureRun === run) pictureRun = null;
  })();
  return run.done;
}

/** At most once a day, and only for own contacts. Returns whether WhatsApp was asked. */
async function updateProfilePicture(contactId: string, isSame: () => boolean): Promise<boolean> {
  const contact = await contactService.get(contactId);
  if (!contact || !isOwnContact(contact) || !isSame()) return false;
  const lastUpdate = contact.customData?.lastProfilePictureUpdate;
  if (lastUpdate && lastUpdate > Date.now() - PROFILE_PICTURE_MAX_AGE) return false;

  const profilePicUrl = await whatsappService.getProfilePicture(contactId);
  if (isSame()) {
    await contactService.update(contactId, {
      lastProfilePictureUpdate: Date.now(),
      profilePicThumb: profilePicUrl || contact.customData?.profilePicThumb || ''
    });
  }
  return true;
}

// Pictures and message statistics of the contacts
async function queueUpdates(contacts: WAContact[]): Promise<void> {
  const found = (contacts ?? []).filter(contact => contact?.id);
  await Promise.all([
    updateProfilePictures(found.map(({ id }) => id)),
    ...found.map(contact => queueMessageStatsUpdatesForContact(contact).catch(error => {
      debugLogger.warn(`Message stats update failed for ${contact.id}:`, error);
    })),
  ]);
}

/** After which times the contacts are read again while WhatsApp still loads the chats. The last one repeats. */
const READ_AGAIN_AFTER_MS = [30_000, 60_000, 120_000, 300_000];
/** Once more after the chats are known: a very large account may still have been loading them. */
const READ_LAST_AFTER_MS = 300_000;
let readAgainTimer: ReturnType<typeof setTimeout> | undefined;
/** An account that always gets new chats never has as many as the time before. After so many readings it is enough. */
const MAX_LAST_READINGS = 6;
/**
 * How far the readings of a database are. `chats`: how many there were the last time, if WhatsApp could list them.
 * `isDone`: the contacts are not read again. `isSure`: a chat that is missing does not exist.
 */
const newReadings = (database = '') => ({ database, chats: undefined as number | undefined, lastOnes: 0, isDone: false, isSure: false });
let readings = newReadings();
const readingsOf = (database: string) => (readings.database === database ? readings : (readings = newReadings(database)));

/** Goes on after a sign-in or sign-out: the contacts belong to the WhatsApp number. */
function readAgain(attempt = 0): void {
  clearTimeout(readAgainTimer);
  const database = getCurrentDatabase().name;
  if (readingsOf(database).isDone) return;
  const isLast = areChatsKnown();
  readAgainTimer = setTimeout(async () => {
    const isSameNumber = () => getCurrentDatabase().name === database;
    if (!isSameNumber()) return;
    // A covered panel waits until it goes on.
    const isCovered = !!getCover();
    if (!isCovered) {
      try {
        const isSame = watchAccount();
        const contacts = await whatsappService.getAllContacts();
        if (isSame()) {
          await syncContacts(contacts, undefined, isLast ? 'last' : 'again');
          window.dispatchEvent(new CustomEvent(CONTACTS_CHANGED_EVENT));
        }
      } catch (error) {
        if (isSameNumber()) Object.assign(readingsOf(database), { isDone: false, isSure: false });
        debugLogger.warn('Failed to read the contacts again:', error);
      }
    }
    if (isSameNumber()) readAgain(isCovered ? attempt : attempt + 1);
  }, isLast ? READ_LAST_AFTER_MS : READ_AGAIN_AFTER_MS[Math.min(attempt, READ_AGAIN_AFTER_MS.length - 1)]);
}

/**
 * Uploads a contact's new chat messages, if cloud sync is on. A chat that was never uploaded is left
 * to the runs over all chats.
 * Can be used for any contact type (individual, group, etc.)
 */
export async function syncChatMessagesToCloud(contactId: string): Promise<void> {
  if (!(await isCloudSyncEnabled())) {
    return;
  }
  const dbContact = await contactService.get(contactId);
  if (!dbContact) {
    debugLogger.log('[CloudSync] Contact not found in database');
    return;
  }
  const { success, messageCount } = await chatListSyncManager.syncContactMessages(dbContact, 200, false, false, true);
  debugLogger.log(`[CloudSync] ${messageCount} messages uploaded, success: ${success}`);
}

/**
 * Queue message statistics updates for contacts (with WAContact objects)
 * Only processes individual contacts (c.us or lid format)
 * Uses incremental sync - only fetches new messages since last sync
 * The statistics have their own cursor in contact.customData, separate from the upload
 *
 * @param contact - WhatsApp contact object
 */
async function queueMessageStatsUpdatesForContact(contact: WAContact): Promise<void> {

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

  try {
    if (individualContact) {
      if (messages.length > 0) {
        await messageStatsService.processContactMessages(contact.id, messages, syncResult.lastSyncedMessageId, syncResult.lastSyncedMessageTimestamp);
        debugLogger.log(`[MessageStats] Processed ${messages.length} messages for ${contactId}`);
      } else {
        debugLogger.log(`[MessageStats] No new messages for ${contactId}`);
      }
    }

    await syncChatMessagesToCloud(contactId);

  } catch (error) {
    debugLogger.warn(`[MessageStats] Failed to process ${contact.id}:`, error);
  }
}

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

  async refresh(id: string): Promise<void> {
    await getDataProvider().contacts.refresh?.(id);
  },

  async create(contact: Partial<DbContact>): Promise<DbContact> {
    return getDataProvider().contacts.create(contact);
  },

  async updateCustomData(id: string, payload: Partial<DbContact['customData']>, options?: ContactUpdateOptions): Promise<void> {
    return getDataProvider().contacts.update(id, payload, undefined, options);
  },

  async update(id: string, payload: Partial<DbContact['customData']>, contactInfo?: WAContact): Promise<void> {
    return getDataProvider().contacts.update(id, payload, contactInfo);
  },


  async delete(id: string): Promise<void> {
    return getDataProvider().contacts.delete(id);
  },

  /** Updates the contacts that are here, and adds the new ones that the user has anything to do with, or with `addOthers` all. */
  async syncWhatsAppContacts(
    reported: WAContact[],
    options?: ImportOptions
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
    try {
      return await syncContacts(reported, options);
    } finally {
      this.readAgainLater();
    }
  },

  /** The people WhatsApp knows that the last import did not add. Without those in `saved`, who may have been added since. */
  notImported(saved: Array<Pick<DbContact, 'id'> & Partial<DbContact>> = []): Array<Pick<DbContact, 'id'> & Partial<DbContact>> {
    if (!left.isSame()) return [];
    const here = new Set(saved.flatMap(({ id, contactInfo }) => [id, ...(contactInfo?.duplicateIds ?? [])]));
    return left.contacts.filter(({ id, duplicateIds = [] }) => ![id, ...duplicateIds].some(each => here.has(each)))
      .map(contactInfo => ({ id: contactInfo.id, contactInfo }));
  },

  async importOthers(): Promise<void> {
    if (left.isSame()) await syncContacts(left.contacts, { addOthers: true }, 'again');
  },

  /** Until the chats are known, and then once more. */
  readAgainLater(): void {
    try {
      readAgain();
    } catch (error) {
      debugLogger.warn('The contacts are not read again:', error);
    }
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

async function syncContacts(
  reported: WAContact[],
  { addOthers = false, ...options }: ImportOptions = {},
  reading: 'first' | 'again' | 'last' = 'first'
): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
  if (!reported?.length) {
    return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
  }

  const isSame = watchAccount();
  const skipped = skippedKey();
  const areAllKnown = reported.every(({ hasChat }) => hasChat !== undefined);
  const state = readingsOf(getCurrentDatabase().name);
  const chats = areAllKnown ? reported.filter(({ hasChat }) => hasChat).length : undefined;
  if (reading === 'last' && areAllKnown) {
    // WhatsApp may have loaded more chats since the one before.
    state.isSure = state.chats === chats;
    state.lastOnes += 1;
    state.isDone = state.isSure || state.lastOnes >= MAX_LAST_READINGS;
  }
  if (!addOthers) state.chats = chats;

  const contactsProvider = getDataProvider().contacts;
  const saved = await contactsProvider.list();
  const here = new Set(saved.map(({ id }) => id));
  const all = withSavedState(withKnownIds(withSureDuplicates(reported), saved), saved);
  const isWanted = (contact: WAContact) => addOthers || here.has(contact.id) || isOwnContact({ id: contact.id, contactInfo: contact });
  // The others can have been saved since they were read, for example with a message. Then that is newer.
  const contacts = all.filter(contact => isWanted(contact) && !(addOthers && here.has(contact.id)));
  if (isSame()) updateSkipped(skipped, contacts);
  const contactsToSync = await getContactsNeedingSync(contactsProvider.list.bind(contactsProvider), contacts);

  let result = { syncedCount: 0, addedCount: 0, updatedCount: 0 };
  if (addOthers && !isSame()) return result;
  if (contactsToSync.length > 0) {
    // Perform main sync (excluding profile pictures for performance)
    result = await contactsProvider.syncWhatsAppContacts(contactsToSync, {
      ...options,
      skipProfilePicture: true // Skip profile picture fetching during main sync
    });
  }
  // An early list can be without the contact that lists a number, and then one person would look like two.
  if (!addOthers && areAllKnown && isSame()) noteReported(all.map(({ id }) => id));
  if (reading === 'last' && state.isDone && isSame()) await removeOldLinks(all, saved);
  left = { contacts: all.filter(contact => !isWanted(contact)), isSame };
  // Only once they are saved. What was known stays known: a list that is not complete replaces nothing.
  if (!addOthers && isSame() && areAllKnown) setChatsKnown(true);

  removeDuplicates(contacts).catch(error => {
    debugLogger.warn('Failed to remove duplicate contacts:', error);
  });

  // Not awaited: pictures and statistics take longer than the contacts.
  queueUpdates(reading === 'first' ? contacts : contactsToSync).catch(error => {
    debugLogger.warn('Profile picture update queue error:', error);
  });

  return result;
}

/**
 * A number can get a new owner. The contact of the former one is not reported any more and still lists the number, while
 * WhatsApp reports the number as a contact of its own. They are two people, and a message must not leave out the new one.
 * The list of a contact that is reported now is new. If they are one person, that contact lists the other one.
 */
async function removeOldLinks(contacts: WAContact[], saved: DbContact[]): Promise<void> {
  const reported = new Set(contacts.map(({ id }) => id));
  const old = saved.filter(({ id, contactInfo }) => contactInfo?.duplicateIds?.some(other => isOldLink(id, other, reported)));
  if (old.length) await dbUtils.removeDuplicateIds(old.map(({ id }) => id));
}

/**
 * What WhatsApp does not say stays as it was saved: everything about a chat that may not be loaded yet
 * (nobody loses the chat before the last reading), and that a person
 * was added by hand, with the name. That matters until there is a chat or the number is saved on the phone.
 */
function withSavedState(contacts: WAContact[], saved: DbContact[]): WAContact[] {
  const infos = new Map(saved.map(({ id, contactInfo }) => [id, contactInfo]));
  const { isSure } = readingsOf(getCurrentDatabase().name);
  return contacts.map(contact => {
    const info = infos.get(contact.id);
    const isChatUnclear = contact.hasChat === undefined || (!contact.hasChat && !!info?.hasChat && !isSure);
    const added = [contact.id, ...contact.duplicateIds ?? []].map(id => infos.get(id)).find(other => other?.isManual);
    return {
      ...contact,
      ...(info && isChatUnclear && { hasChat: info.hasChat, preview: info.preview, pin: info.pin, spam: info.spam }),
      ...(added && !contact.hasChat && !contact.isMyContact && { isManual: true, ...typedNames(added) }),
    };
  });
}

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
    if (key === 'isContactBlocked' && newContact.isContactBlocked === undefined) continue; // WhatsApp does not say yet
    if (key === "labels" || key === "duplicateIds") {
      if (compareStringArrays(existingContact[key] || [], newContact[key] || [])) {
        // They are the same, skip comparison
        continue;
      }
      // If they are different, we still want to sync the contact
      return true;
    }
    const value1 = existingContact[key as keyof WAContact];
    const value2 = newContact[key as keyof WAContact];
    // The preview of the last message is an object.
    if (value1 !== value2 && JSON.stringify(value1) !== JSON.stringify(value2)) {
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
