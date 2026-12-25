import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { contactService } from '../../../services/contactService';
import whatsappService from '../../../services/whatsapp';

/**
 * Custom hook for managing contacts
 * Handles loading, syncing, and organizing contacts
 */
export const useContacts = (showAlert, t) => {
  const [contacts, setContacts] = useState([]);
  const [contactsByServer, setContactsByServer] = useState({});
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncStatus, setSyncStatus] = useState(() => t('initializing'));

  const loadContacts = useCallback(async () => {
    try {
      setSyncStatus(t('loadingContactsFromDatabase'));
      setSyncProgress(20);

      const contactsData = await contactService.list();
      setContacts(contactsData);

      setSyncStatus(t('loadingCompleted'));
      setSyncProgress(100);

      setTimeout(() => {
        setLoading(false);
        setSyncProgress(0);
        setSyncStatus(t('initializing'));
      }, 500);
    } catch (error) {
      debugLogger.error('Failed to load contacts:', error);
      setSyncStatus(t('errorLoadingContacts'));
      setTimeout(() => {
        setLoading(false);
        setSyncProgress(0);
        setSyncStatus(t('initializing'));
      }, 1000);
    }
  }, [t]);

  const syncWhatsAppContacts = useCallback(async () => {
    try {
      setLoading(true);
      setSyncStatus(t('syncingWhatsAppContacts'));
      setSyncProgress(30);

      const whatsappContacts = await whatsappService.getAllContacts();
      setSyncProgress(50);

      const result = await contactService.syncWhatsAppContacts(whatsappContacts);
      setSyncProgress(80);

      await loadContacts();

      showAlert({
        title: t('success'),
        message: t('whatsAppContactsSynced'),
        type: 'success'
      });

      return result;
    } catch (error) {
      debugLogger.error('Failed to sync WhatsApp contacts:', error);
      showAlert({
        title: t('error'),
        message: t('failedToSyncWhatsAppContacts'),
        type: 'error'
      });
      setLoading(false);
      return { syncedCount: 0, addedCount: 0, updatedCount: 0 };
    }
  }, [t, showAlert, loadContacts]);

  const organizeContactsByServer = useCallback(() => {
    const organized = {};
    let myContact = null;

    contacts.forEach(contact => {
      const serverName = contact.contactInfo?.serverName || 'Manual';

      if (!organized[serverName]) {
        organized[serverName] = [];
      }

      if (contact.contactInfo?.id !== '0@c.us') {
        if (contact.contactInfo?.isMe) {
          myContact = contact;
        } else {
          organized[serverName].push(contact);
        }
      }
    });

    if (myContact) {
      if (!organized['Personal']) {
        organized['Personal'] = [];
      }
      organized['Personal'].unshift(myContact);
    }

    setContactsByServer(organized);
  }, [contacts]);

  const deleteContact = useCallback(async (contact) => {
    try {
      await contactService.delete(contact.id);
      setContacts(prev => prev.filter(item => item.id !== contact.id));
      return true;
    } catch (error) {
      debugLogger.error('Failed to delete contact:', error);
      throw error;
    }
  }, []);

  const deleteMultipleContacts = useCallback(async (contactIds) => {
    const failedIds = [];

    for (const id of contactIds) {
      try {
        await contactService.delete(id);
      } catch (error) {
        debugLogger.error(`Failed to delete contact ${id}:`, error);
        failedIds.push(id);
      }
    }

    const idsToRemove = new Set(contactIds.filter(id => !failedIds.includes(id)));
    if (idsToRemove.size > 0) {
      setContacts(prev => prev.filter(contact => !idsToRemove.has(contact.id)));
    }

    return { failedIds, successCount: idsToRemove.size };
  }, []);

  return {
    contacts,
    setContacts,
    contactsByServer,
    currentUser,
    setCurrentUser,
    loading,
    syncProgress,
    syncStatus,
    loadContacts,
    syncWhatsAppContacts,
    organizeContactsByServer,
    deleteContact,
    deleteMultipleContacts,
  };
};
