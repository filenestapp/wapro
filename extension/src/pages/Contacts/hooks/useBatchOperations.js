import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { watchAccount } from '../../../services/currentAccount';
import { getOpenNumber } from '../../../services/auth/sessionStore';
import { tagLinks } from '../../../services/tagLinks';
import { editTags } from '../utils/editContact';

/**
 * Custom hook for batch operations on contacts
 * Adds a tag to several contacts, or takes it from them
 */
export const useBatchOperations = (
  contacts,
  contactService,
  loadContacts,
  showAlert,
  t
) => {
  const [showBatchOperations, setShowBatchOperations] = useState(false);
  const [batchSelectedTags, setBatchSelectedTags] = useState([]);
  const [batchOperationMode, setBatchOperationMode] = useState('add');
  const [batchProcessing, setBatchProcessing] = useState(false);

  const executeBatchTagOperation = useCallback(async (selectedContactIds) => {
    if (selectedContactIds.size === 0) return;

    setBatchProcessing(true);
    const successCount = { success: 0, failed: 0, contacts: [] };
    const contactIds = Array.from(selectedContactIds);
    const number = getOpenNumber();
    const same = number && watchAccount();
    const current = () => getOpenNumber() === number && (!same || same());

    try {
      await tagLinks.whileTagsChange(async () => {
        for (const contactId of contactIds) {
          if (!current()) return;
          try {
            const contact = contacts.find(c => c.id === contactId);
            if (!contact) continue;

            await editTags(contactService, contact, tags => (batchOperationMode === 'add'
              ? [...tags, ...batchSelectedTags]
              : tags.filter(tag => !batchSelectedTags.includes(tag))));

            successCount.success++;
            successCount.contacts.push({
              id: contactId,
              name: GetDisplayNameFromContact(contact?.contactInfo),
              action: batchOperationMode === 'add' ? 'tags added' : 'tags removed'
            });
          } catch (error) {
            if (!current()) return;
            debugLogger.error(`Failed to ${batchOperationMode} tags for contact ${contactId}:`, error);
            successCount.failed++;
            successCount.contacts.push({
              id: contactId,
              name: GetDisplayNameFromContact(contacts.find(c => c.id === contactId)?.contactInfo),
              error: error.message
            });
          }
        }
      });

      if (!current()) return;
      await loadContacts();

      showAlert({
        title: t('batchOperationComplete'),
        message: t(successCount.failed > 0 ? 'csvContactsUpdatedPartly' : 'csvContactsUpdated', { count: successCount.success, failed: successCount.failed }),
        type: successCount.failed === 0 ? 'success' : 'warning'
      });

      // Clear batch operation state
      setBatchSelectedTags([]);
      setShowBatchOperations(false);

      return successCount;
    } catch (error) {
      debugLogger.error('Batch operation failed:', error);
      showAlert({
        title: t('error'),
        message: t('batchOperationFailed'),
        type: 'error'
      });
      throw error;
    } finally {
      setBatchProcessing(false);
    }
  }, [
    contacts,
    batchOperationMode,
    batchSelectedTags,
    contactService,
    loadContacts,
    showAlert,
    t
  ]);

  return {
    showBatchOperations,
    setShowBatchOperations,
    batchSelectedTags,
    setBatchSelectedTags,
    batchOperationMode,
    setBatchOperationMode,
    batchProcessing,
    executeBatchTagOperation,
  };
};
