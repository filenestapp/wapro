import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { contactService } from '../../../services/contactService';
import whatsappService from '../../../services/whatsapp';

/**
 * Custom hook for managing contacts and groups
 * Handles fetching contacts, groups, and contact lookup
 */
export const useContacts = (showAlert, t) => {
  const [contacts, setContacts] = useState([]);
  const [groups, setGroups] = useState([]);
  const [contactMap, setContactMap] = useState(new Map());
  const [availableTags, setAvailableTags] = useState([]);
  const [whatsappLabels, setWhatsappLabels] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    try {
      const contactsData = await contactService.list();

      // Separate personal contacts and groups
      const personalContacts = contactsData.filter(c =>
        !c.contactInfo?.isGroup && c.id !== '0@c.us'
      );
      const groupContacts = contactsData.filter(c =>
        c.contactInfo?.isGroup
      );

      setContacts(personalContacts);
      setGroups(groupContacts);

      // Create contact map for quick lookup
      const newContactMap = new Map();
      contactsData.forEach(contact => {
        newContactMap.set(contact.id, contact);
      });
      setContactMap(newContactMap);

      // Extract unique tags
      const tags = new Set();
      contactsData.forEach(contact => {
        if (contact.customData?.customTags) {
          contact.customData.customTags.forEach(tag => tags.add(tag));
        }
      });
      setAvailableTags([...tags]);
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

    // The full WhatsApp label list (names and colours), loaded even if contacts failed,
    // so the label filter is not limited to labels cached on some contacts.
    try {
      const whatsappLabelsData = await whatsappService.request('GET_ALL_LABELS');
      debugLogger.log('Loaded WhatsApp labels:', whatsappLabelsData);
      setWhatsappLabels(Array.isArray(whatsappLabelsData) ? whatsappLabelsData : []);
    } catch (labelError) {
      debugLogger.warn('Failed to load WhatsApp labels:', labelError);
      setWhatsappLabels([]);
    }
  }, [showAlert, t]);

  const getContactById = useCallback((contactId) => {
    return contactMap.get(contactId);
  }, [contactMap]);

  return {
    contacts,
    groups,
    contactMap,
    availableTags,
    whatsappLabels,
    loading,
    loadContacts,
    getContactById,
    setContacts,
    setGroups
  };
};