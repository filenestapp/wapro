import { useState, useCallback, useEffect, useMemo } from 'react';
import { debugLogger } from '../../../utils/debug';
import { CHATS_KNOWN_EVENT } from '../../../services/chatsKnown';
import { CONTACTS_CHANGED_EVENT } from '../../../services/sync/contactSyncManager';
import { contactService } from '../../../services/contactService';
import { isGroupContact } from '../../../utils/contactSelectorUtils';
import { tagsOf } from '../utils/recipientFilters';
import { closedGroupsOf } from '../../Groups/groupsModel';
import whatsappService from '../../../services/whatsapp';

/** So long a click on "Send" waits for WhatsApp. */
const GROUPS_WAIT_MS = 10_000;

/**
 * Custom hook for managing contacts and groups
 * Handles fetching contacts, groups, and contact lookup
 */
export const useContacts = (showAlert, t) => {
  const [contacts, setContacts] = useState([]);
  const [groups, setGroups] = useState([]);
  // Keep newly added and imported recipients available to review and safety checks.
  const contactMap = useMemo(() => new Map(
    [...contacts, ...groups].map(contact => [contact.id, contact])
  ), [contacts, groups]);
  const [availableTags, setAvailableTags] = useState([]);
  const [closedGroups, setClosedGroups] = useState(() => new Map());
  const [loading, setLoading] = useState(false);

  const readContacts = useCallback(async () => {
    const contactsData = await contactService.list();

    // Separate personal contacts and groups
    const personalContacts = contactsData.filter(c =>
      c.id && !isGroupContact(c) && c.id !== '0@c.us'
    );
    const groupContacts = contactsData.filter(c =>
      c.id && isGroupContact(c)
    );

    setContacts(personalContacts);
    setGroups(groupContacts);

    const tags = new Set(contactsData.flatMap(tagsOf));
    setAvailableTags([...tags]);
  }, []);

  // While the page is open the contacts are read again, and WhatsApp may finish loading the chats.
  useEffect(() => {
    const reload = () => readContacts().catch(error => debugLogger.warn('Failed to load contacts again:', error));
    const events = [CHATS_KNOWN_EVENT, CONTACTS_CHANGED_EVENT];
    events.forEach(event => window.addEventListener(event, reload));
    return () => events.forEach(event => window.removeEventListener(event, reload));
  }, [readContacts]);

  /** Asks WhatsApp again where nothing can be sent: the user can have become an admin. Null if it does not answer (soon). */
  const readClosedGroups = useCallback(() => {
    const read = whatsappService.request('GET_GROUPS', {}).then(infos => {
      if (!Array.isArray(infos)) return null;
      const closed = closedGroupsOf(infos);
      setClosedGroups(closed);
      return closed;
    }).catch(error => {
      debugLogger.warn('WhatsApp does not tell about the groups:', error);
      return null;
    });
    return Promise.race([read, new Promise(resolve => { setTimeout(() => resolve(null), GROUPS_WAIT_MS); })]);
  }, []);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    try {
      await readContacts();
    } catch (error) {
      debugLogger.error('Failed to load contacts:', error);
      showAlert({
        title: t('error'),
        message: t('failedToLoadContacts'),
        type: 'error'
      });
    } finally {
      setLoading(false);
    }
  }, [readContacts, showAlert, t]);

  const getContactById = useCallback((contactId) => {
    return contactMap.get(contactId);
  }, [contactMap]);

  return {
    contacts,
    groups,
    closedGroups,
    readClosedGroups,
    contactMap,
    availableTags,
    loading,
    loadContacts,
    getContactById,
    setContacts,
    setGroups
  };
};