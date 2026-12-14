import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { GetDisplayNameFromContact } from '../../../utils/functions';

/**
 * Custom hook for batch operations on contacts
 * Handles batch tag and label operations
 */
export const useBatchOperations = (
  contacts,
  contactService,
  assignLabelsToContact,
  loadContacts,
  showAlert,
  t
) => {
  const [showBatchOperations, setShowBatchOperations] = useState(false);
  const [batchSelectedTags, setBatchSelectedTags] = useState([]);
  const [batchSelectedLabels, setBatchSelectedLabels] = useState([]);
  const [batchOperationType, setBatchOperationType] = useState('tags');
  const [batchOperationMode, setBatchOperationMode] = useState('add');
  const [batchProcessing, setBatchProcessing] = useState(false);

  const executeBatchTagOperation = useCallback(async (selectedContactIds) => {
    if (selectedContactIds.size === 0) return;

    setBatchProcessing(true);
    const successCount = { success: 0, failed: 0, contacts: [] };
    const contactIds = Array.from(selectedContactIds);

    try {
      if (batchOperationType === 'tags') {
        // Batch Custom Tags operation
        for (const contactId of contactIds) {
          try {
            const contact = contacts.find(c => c.id === contactId);
            if (!contact) continue;

            const currentTags = contact.customData?.customTags || [];
            let updatedTags;

            if (batchOperationMode === 'add') {
              updatedTags = [...new Set([...currentTags, ...batchSelectedTags])];
            } else {
              updatedTags = currentTags.filter(tag => !batchSelectedTags.includes(tag));
            }

            await contactService.updateCustomData(contactId, {
              ...contact.customData,
              customTags: updatedTags
            });

            successCount.success++;
            successCount.contacts.push({
              id: contactId,
              name: GetDisplayNameFromContact(contact?.contactInfo),
              action: batchOperationMode === 'add' ? 'tags added' : 'tags removed'
            });
          } catch (error) {
            debugLogger.error(`Failed to ${batchOperationMode} tags for contact ${contactId}:`, error);
            successCount.failed++;
            successCount.contacts.push({
              id: contactId,
              name: GetDisplayNameFromContact(contacts.find(c => c.id === contactId)?.contactInfo),
              error: error.message
            });
          }
        }

        await loadContacts();

        showAlert({
          title: t('batchOperationComplete'),
          message: `${successCount.success} contacts updated successfully${successCount.failed > 0 ? `, ${successCount.failed} failed` : ''}`,
          type: successCount.failed === 0 ? 'success' : 'warning'
        });

      } else if (batchOperationType === 'labels') {
        // Batch WhatsApp Labels operation
        const labelChanges = batchSelectedLabels.map(labelId => ({
          labelId,
          type: batchOperationMode
        }));

        const whatsappContactIds = [];
        const nonWhatsappContacts = [];

        for (const contactId of contactIds) {
          const contact = contacts.find(c => c.id === contactId);
          if (contact?.contactInfo?.id) {
            whatsappContactIds.push(contact.contactInfo.id);
          } else {
            nonWhatsappContacts.push(contactId);
          }
        }

        if (whatsappContactIds.length > 0) {
          try {
            await assignLabelsToContact(whatsappContactIds, labelChanges);
            successCount.success += whatsappContactIds.length;
            successCount.contacts.push({
              count: whatsappContactIds.length,
              action: `${batchOperationMode}ed WhatsApp labels`
            });
          } catch (error) {
            debugLogger.error('Failed to update WhatsApp labels:', error);
            successCount.failed += whatsappContactIds.length;
            successCount.contacts.push({
              error: error.message,
              action: 'WhatsApp labels update failed'
            });
          }
        }

        if (nonWhatsappContacts.length > 0) {
          successCount.failed += nonWhatsappContacts.length;
          successCount.contacts.push({
            count: nonWhatsappContacts.length,
            action: 'Non-WhatsApp contacts (labels not supported)'
          });
        }

        showAlert({
          title: t('batchOperationComplete'),
          message: `${successCount.success} contacts updated successfully${successCount.failed > 0 ? `, ${successCount.failed} failed (non-WhatsApp contacts)` : ''}`,
          type: successCount.failed === 0 ? 'success' : 'warning'
        });
      }

      // Clear batch operation state
      setBatchSelectedTags([]);
      setBatchSelectedLabels([]);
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
    batchOperationType,
    batchOperationMode,
    batchSelectedTags,
    batchSelectedLabels,
    contactService,
    assignLabelsToContact,
    loadContacts,
    showAlert,
    t
  ]);

  return {
    showBatchOperations,
    setShowBatchOperations,
    batchSelectedTags,
    setBatchSelectedTags,
    batchSelectedLabels,
    setBatchSelectedLabels,
    batchOperationType,
    setBatchOperationType,
    batchOperationMode,
    setBatchOperationMode,
    batchProcessing,
    executeBatchTagOperation,
  };
};
