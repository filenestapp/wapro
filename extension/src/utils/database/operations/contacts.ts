import ActionsConfig from '../../../config/actionsConfig';
import { debugLogger } from '../../../utils/debug';
import { getFilteredContact } from '../../common';
import { DefaultCustomData } from '../../functions';
import type { ContactFilter, ContactUpdateOptions } from '../../../services/dataProviders/types';
import type { DbContact, WAContact } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';
import { contactCache, getCacheKey, invalidateContactCache } from '../contactCache';
import { AUTOMATIC_CONTACT_FIELDS, isFilled, isMessagePosition } from '../hooks';
import { typedNames } from '../../ownContacts';

type Deps = { db: WAProDatabase; log: LogFn };

export const createContactOps = ({ db, log }: Deps) => ({
  async addContact(contact: Omit<DbContact, 'createdAt' | 'updatedAt'>): Promise<string> {
    try {
      await db.contacts.add(contact as DbContact);
      await log('info', `Contact added: ${contact.contactInfo?.name || contact.id}`, { contactId: contact.id });
      invalidateContactCache();
      return contact.id;
    } catch (error: any) {
      await log('error', 'Failed to add contact', { error: error.message });
      throw error;
    }
  },

  /** Adds what the user typed to a contact that WhatsApp has reported before. Returns false if it is not here. */
  async markAddedByHand({ id, contactInfo, customData }: DbContact): Promise<boolean> {
    const typed = Object.fromEntries(Object.entries(customData ?? {}).filter(([, value]) => isFilled(value)));
    const found = await db.contacts.where('id').equals(id).modify(contact => {
      contact.contactInfo = { ...contact.contactInfo, ...typedNames(contactInfo), isManual: true } as WAContact;
      contact.customData = { ...contact.customData, ...typed };
      contact.isActive = true;
    });
    if (found) invalidateContactCache();
    return found > 0;
  },

  async putContact(contact: Omit<DbContact, 'createdAt' | 'updatedAt'>): Promise<string> {
    try {
      await db.contacts.put(contact as DbContact);
      await log('info', `Contact put: ${contact.contactInfo?.name || contact.id}`, { contactId: contact.id });
      invalidateContactCache();
      return contact.id;
    } catch (error: any) {
      await log('error', 'Failed to put contact', { error: error.message });
      throw error;
    }
  },

  async addContactByPhoneNumber(phoneNumber: string, name?: string, server?: string): Promise<DbContact> {
    try {
      const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
      if (!server) {
        server = 'c.us';
      }
      const contactId = `${cleanPhone}@${server}`;
      const existingContact = await this.getContact(contactId);
      if (existingContact) {
        await log('info', `Contact already exists: ${contactId}`, { contactId });
        return existingContact;
      }
      const contact = {
        id: contactId,
        contactInfo: {
          id: contactId,
          server: server,
          name: name || cleanPhone,
          formattedName: name || cleanPhone,
          phone: cleanPhone,
          isGroup: false,
          isUser: true,
          isMe: false,
          isWAContact: false,
          isMyContact: false,
        },
        customData: {
          email: '',
          linkId: '',
          customTags: [],
          notes: '',
          language: '',
          functions: ActionsConfig.getDefaultCheckedActions(),
          isActive: true,
        },
      };
      await this.addContact(contact as DbContact);
      await log('info', `Contact added: ${contact.contactInfo?.name || contact.id}`, { contactId: contact.id });
      invalidateContactCache();
      return contact;
    } catch (error: any) {
      await log('error', 'Failed to add contact', { error: error.message });
      throw error;
    }
  },

  async updateContact(id: string, customData: Partial<DbContact['customData']>): Promise<boolean> {
    try {
      await db.contacts.update(id, {
        customData: customData,
        updatedAt: new Date(),
      });
      invalidateContactCache();
      await log('info', `Contact custom data updated: ${id}`, { customData });
      return true;
    } catch (error: any) {
      await log('error', `Failed to update contact: ${id}`, { error: error.message });
      throw error;
    }
  },

  async editContactTags(id: string, edit: NonNullable<ContactUpdateOptions['tagEdit']>) {
    const saved = await db.transaction('rw', db.contacts, db.settings, db.customTags, async () => {
      if (edit.tag && (await db.customTags.get(edit.tag.id))?.name !== edit.tag.name) return null;
      const link = edit.linkKey ? (await db.settings.get(edit.linkKey))?.value : undefined;
      const before = await db.contacts.get(id);
      if (!before) return null;
      const customTags = edit.apply(before, link);
      const changed = await db.contacts.update(id, {
        customData: { ...before.customData, customTags }, updatedAt: new Date(),
      });
      if (changed && edit.saved) await edit.saved(db, before, (await db.contacts.get(id))!);
      return changed ? { before, customTags } : null;
    });
    if (saved) {
      invalidateContactCache();
      edit.committed?.();
    }
    return saved;
  },

  async updateContactCustomData(id: string, updateDatas: { [key: string]: any }, contactInfo?: WAContact): Promise<boolean> {
    try {
      // In one step, or a message that arrives meanwhile would undo an edit.
      const found = await db.transaction('rw', db.contacts, async () => {
        const existingContact = await db.contacts.get(id);
        if (existingContact) {
          await db.contacts.update(id, {
            ...(contactInfo ? { contactInfo } : {}),
            customData: { ...existingContact.customData, ...updateDatas },
            updatedAt: new Date(),
          });
        }
        return !!existingContact;
      });
      if (!found) {
        await log('error', `Contact not found: ${id}`);
        return false;
      }

      invalidateContactCache();
      await log('info', `Contact custom data updated: ${id}`, { updateDatas });
      return true;
    } catch (error: any) {
      await log('error', `Failed to update contact: ${id}`, { error: error.message });
      throw error;
    }
  },

  /** Takes over what the cloud has. Only what arrived with messages, and what was changed since `sent` or is in `waiting`, stays. */
  async replaceContactContent(id: string, customData: DbContact['customData'], version: number, sent?: DbContact['customData'], waiting: string[] = []): Promise<void> {
    await db.transaction('rw', db.contacts, async () => {
      await db.contacts.where('id').equals(id).modify(contact => {
        const own = Object.fromEntries(Object.entries(contact.customData ?? {}).filter(([field, value]) =>
          AUTOMATIC_CONTACT_FIELDS.has(field) || waiting.includes(field) || (sent && JSON.stringify(value) !== JSON.stringify((sent as any)[field]))));
        // How far another device has got with the messages says nothing about this one.
        const content = Object.fromEntries(Object.entries(customData ?? {}).filter(([field]) => !isMessagePosition(field)));
        contact.customData = { ...DefaultCustomData(), ...content, ...own };
      });
      // By itself: it can be the present one, and then the change above counted as an edit.
      await db.contacts.update(id, { version });
    });
    invalidateContactCache();
  },

  async setContactVersion(id: string, version: number): Promise<void> {
    await db.contacts.update(id, { version });
    invalidateContactCache();
  },

  /** Saves the preview of a message that has just arrived, unless the saved one is newer, and whether the contact is blocked, if known. */
  async saveContactPreview(id: string, preview: { id: string; t: number; body: string; type: string }, isBlocked?: boolean): Promise<void> {
    await db.contacts.where('id').equals(id).modify(({ contactInfo }) => {
      contactInfo.hasChat = true;
      if (isBlocked !== undefined) contactInfo.isContactBlocked = isBlocked;
      const known = contactInfo.preview;
      if (preview.t >= (known?.t || known?.timestamp || 0)) contactInfo.preview = preview;
    });
    invalidateContactCache();
  },

  /** These contacts have no second ID any more. */
  async removeDuplicateIds(ids: string[]): Promise<void> {
    await db.contacts.where('id').anyOf(ids).modify(({ contactInfo }) => { contactInfo.duplicateIds = []; });
    invalidateContactCache();
  },

  async hasBlockedContacts(): Promise<boolean> {
    return !!(await db.contacts.filter(({ contactInfo }) => !!contactInfo?.isContactBlocked).first());
  },

  /** Saves which contacts are blocked. A change also goes to the cloud with the next contact sync. `unsure` ones stay as they are. */
  async saveBlockedContacts(ids: string[], unsure: string[] = []): Promise<void> {
    const blocked = new Set(ids);
    const unknown = new Set(unsure);
    const changed = await db.contacts
      .filter(({ id, contactInfo }) => !!contactInfo && !unknown.has(id) && !!contactInfo.isContactBlocked !== blocked.has(id))
      .modify(({ id, contactInfo }) => { contactInfo.isContactBlocked = blocked.has(id); });
    if (changed > 0) invalidateContactCache();
  },

  async upsertContactById(contactData: Omit<DbContact, 'createdAt' | 'updatedAt'>): Promise<string> {
    try {
      const existingContact = await db.contacts.get(contactData.id);
      let returnId = '';
      if (existingContact) {
        await db.contacts.update(contactData.id, {
          contactInfo: contactData.contactInfo,
          updatedAt: new Date(),
        });
        returnId = contactData.id;
      } else {
        const newContact: DbContact = {
          ...contactData,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db.contacts.add(newContact);
        returnId = contactData.id;
      }
      invalidateContactCache();
      return returnId;
    } catch (error: any) {
      await log('error', `Failed to upsert contact: ${contactData.contactInfo?.name || contactData.id}`, {
        error: error.message,
      });
      throw error;
    }
  },

  async batchUpsertContacts(
    contacts: Omit<DbContact, 'createdAt' | 'updatedAt'>[],
    batchSize: number = 100
  ): Promise<{ processed: number; added: number; updated: number }> {
    try {
      if (contacts.length === 0) {
        return { processed: 0, added: 0, updated: 0 };
      }

      invalidateContactCache();

      const existingIds = new Set();
      const existingContacts = await db.contacts.toArray();
      existingContacts.forEach(c => existingIds.add(c.id));

      const toAdd: DbContact[] = [];
      const toUpdate: { id: string; contactInfo: any }[] = [];

      for (const contact of contacts) {
        if (existingIds.has(contact.id)) {
          toUpdate.push({ id: contact.id, contactInfo: contact.contactInfo });
        } else {
          toAdd.push({
            ...contact,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      }

      let processed = 0;
      const added = toAdd.length;
      const updated = toUpdate.length;

      await db.transaction('rw', db.contacts, async () => {
        for (let i = 0; i < toAdd.length; i += batchSize) {
          const batch = toAdd.slice(i, i + batchSize);
          await db.contacts.bulkAdd(batch);
          processed += batch.length;
        }

        for (let i = 0; i < toUpdate.length; i += batchSize) {
          const batch = toUpdate.slice(i, i + batchSize);
          for (const contact of batch) {
            await db.contacts.update(contact.id, {
              contactInfo: contact.contactInfo,
              updatedAt: new Date(),
            });
          }
          processed += batch.length;
        }
      });

      await log('info', `Batch upsert completed: ${processed} contacts processed (${added} added, ${updated} updated)`);
      return { processed, added, updated };
    } catch (error: any) {
      await log('error', 'Batch upsert failed', { error: error.message });
      throw error;
    }
  },

  async deleteContact(id: string): Promise<boolean> {
    try {
      await db.contacts.delete(id);
      invalidateContactCache();
      await log('info', `Contact deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete contact: ${id}`, { error: error.message });
      throw error;
    }
  },

  async getContact(id: string, fromCache: boolean = true): Promise<DbContact | null> {
    try {
      if (fromCache) {
        const cached = contactCache.get(id);
        if (cached) {
          return cached[0];
        }
        const contact = await db.contacts.get(id);
        if (contact) {
          contactCache.set(id, [contact]);
        }
        return contact || null;
      }
      const contact = await db.contacts.get(id);
      return contact || null;
    } catch (error: any) {
      await log('error', `Failed to get contact: ${id}`, { error: error.message });
      throw error;
    }
  },

  async getContacts(filter: ContactFilter = {}): Promise<DbContact[]> {
    try {
      const cacheKey = getCacheKey(filter);
      const cachedData = contactCache.get(cacheKey);
      if (cachedData) {
        return cachedData;
      }

      let contacts: DbContact[];

      if (!filter.search && (!filter.tags || filter.tags.length === 0)) {
        contacts = await db.contacts.toArray();
      } else {
        const allContacts = await db.contacts.toArray();
        contacts = allContacts;

        if (filter.search) {
          const searchTerm = filter.search.toLowerCase();
          contacts = getFilteredContact(contacts, searchTerm);
        }

        if (filter.tags && filter.tags.length > 0) {
          contacts = contacts.filter(
            contact => contact.customData?.customTags && contact.customData.customTags.some(tag => filter.tags!.includes(tag))
          );
        }
      }

      contactCache.set(cacheKey, contacts);

      return [...contacts];
    } catch (error: any) {
      debugLogger.error('Failed to fetch contacts:', error);
      await log('error', 'Failed to fetch contacts', { error: error.message });
      return [];
    }
  },

  async getContactsCount(filter: ContactFilter = {}): Promise<number> {
    try {
      const contacts = await this.getContacts(filter);
      return contacts.length;
    } catch (error: any) {
      debugLogger.error('Failed to count contacts:', error);
      return 0;
    }
  },

  async syncWhatsAppContacts(
    whatsappContacts: any[],
    batchSize: number = 100,
    onProgress?: (progress: { current: number; total: number; phase: string }) => void,
    options?: { skipProfilePicture?: boolean }
  ): Promise<{ syncedCount: number; addedCount: number; updatedCount: number }> {
    try {
      invalidateContactCache();

      if (whatsappContacts.length === 0) {
        return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
      }

      onProgress?.({ current: 0, total: whatsappContacts.length, phase: 'Loading existing contacts' });

      const existingContactsMap = new Map<string, DbContact>();
      const existingContacts = await db.contacts.toArray();

      for (const contact of existingContacts) {
        existingContactsMap.set(contact.id, contact);
      }

      onProgress?.({ current: 0, total: whatsappContacts.length, phase: 'Processing contacts' });

      const contactsToAdd: DbContact[] = [];
      const contactsToUpdate: { id: string; contactInfo: any }[] = [];
      let processedCount = 0;
      let addedCount = 0;
      let updatedCount = 0;

      const defaultCustomData = DefaultCustomData();

      for (let i = 0; i < whatsappContacts.length; i += batchSize) {
        const batch = whatsappContacts.slice(i, i + batchSize);

        for (const waContact of batch) {
          try {
            const id = waContact.id;
            const existingContact = existingContactsMap.get(id);

            // Remove profile picture if skipProfilePicture is true
            const contactInfo = options?.skipProfilePicture && waContact.profilePicThumb
              ? { ...waContact, profilePicThumb: undefined }
              : { ...waContact };
            // WhatsApp may not say yet whether the contact is blocked.
            contactInfo.isContactBlocked ??= existingContact?.contactInfo?.isContactBlocked;

            if (existingContact?.customData) {
              contactsToUpdate.push({
                id,
                contactInfo: contactInfo,
              });
              updatedCount++;
            } else {
              const dbContact: DbContact = {
                id,
                contactInfo: contactInfo,
                customData: defaultCustomData,
                createdAt: new Date(),
                updatedAt: new Date(),
                isActive: true,
              };
              contactsToAdd.push(dbContact);
              addedCount++;
            }
            processedCount++;

            if (processedCount % 50 === 0) {
              onProgress?.({ current: processedCount, total: whatsappContacts.length, phase: 'Processing contacts' });
            }
          } catch (error) {
            debugLogger.error(`Failed to prepare contact ${waContact.name || waContact.id}:`, error);
          }
        }
      }

      onProgress?.({ current: processedCount, total: whatsappContacts.length, phase: 'Saving to database' });

      let syncedCount = 0;

      await db.transaction('rw', db.contacts, async () => {
        if (contactsToAdd.length > 0) {
          for (let i = 0; i < contactsToAdd.length; i += 50) {
            const addBatch = contactsToAdd.slice(i, i + 50);
            try {
              await db.contacts.bulkAdd(addBatch);
              syncedCount += addBatch.length;
              onProgress?.({ current: syncedCount, total: processedCount, phase: 'Adding new contacts' });
            } catch (error) {
              for (const contact of addBatch) {
                try {
                  await db.contacts.add(contact);
                  syncedCount++;
                } catch (individualError) {
                  debugLogger.error(`Failed to add contact ${contact.id}:`, individualError);
                }
              }
            }
          }
        }

        if (contactsToUpdate.length > 0) {
          for (let i = 0; i < contactsToUpdate.length; i += 50) {
            const updateBatch = contactsToUpdate.slice(i, i + 50);
            try {
              for (const contact of updateBatch) {
                await db.contacts.update(contact.id, {
                  contactInfo: contact.contactInfo,
                  updatedAt: new Date(),
                });
              }
              syncedCount += updateBatch.length;
              onProgress?.({ current: syncedCount, total: processedCount, phase: 'Updating existing contacts' });
            } catch (error) {
              for (const contact of updateBatch) {
                try {
                  await db.contacts.update(contact.id, {
                    contactInfo: contact.contactInfo,
                    updatedAt: new Date(),
                  });
                  syncedCount++;
                } catch (individualError) {
                  debugLogger.error(`Failed to update contact ${contact.id}:`, individualError);
                }
              }
            }
          }
        }
      });

      onProgress?.({ current: syncedCount, total: processedCount, phase: 'Completed' });

      if (syncedCount > 0) {
        await log('info', `Synced ${syncedCount} contacts from WhatsApp`, {
          totalWhatsAppContacts: whatsappContacts.length,
          syncedContacts: syncedCount,
          newContacts: addedCount,
          updatedContacts: updatedCount,
          batchSize,
        });
        contactCache.invalidateAll();
      }

      return { syncedCount, addedCount, updatedCount };
    } catch (error) {
      debugLogger.error('WhatsApp contact sync failed:', error);
      await log('error', 'WhatsApp contact sync failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    }
  },

  async cleanupContacts(): Promise<{ removed: number; duplicatesRemoved: number }> {
    try {
      const allContacts = await db.contacts.toArray();
      const seenIds = new Set<string>();
      const duplicateIds: string[] = [];

      for (const contact of allContacts) {
        if (seenIds.has(contact.id)) {
          duplicateIds.push(contact.id);
        } else {
          seenIds.add(contact.id);
        }
      }

      let removed = 0;
      let duplicatesRemoved = 0;

      if (duplicateIds.length > 0) {
        await db.contacts.bulkDelete(duplicateIds);
        duplicatesRemoved = duplicateIds.length;
        removed += duplicatesRemoved;
      }

      await log('info', `Cleanup completed: ${removed} contacts removed (${duplicatesRemoved} duplicates)`);
      return { removed, duplicatesRemoved };
    } catch (error: any) {
      await log('error', 'Contact cleanup failed', { error: error.message });
      throw error;
    }
  },
});

// Export type for IDE support
export type ContactOps = ReturnType<typeof createContactOps>;
