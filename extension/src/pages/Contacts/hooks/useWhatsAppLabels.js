import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import whatsappService from '../../../services/whatsapp';

/**
 * Custom hook for managing WhatsApp labels
 * Handles label CRUD operations and assignment to contacts
 */
export const useWhatsAppLabels = (loadContacts, showAlert, showConfirm, t) => {
  const [whatsappLabels, setWhatsappLabels] = useState([]);
  const [selectedLabel, setSelectedLabel] = useState(null);
  const [showLabelManager, setShowLabelManager] = useState(false);
  const [showLabelSection, setShowLabelSection] = useState(true);
  const [loadingLabels, setLoadingLabels] = useState(false);
  const [editingLabel, setEditingLabel] = useState(null);

  const loadWhatsappLabels = useCallback(async () => {
    try {
      setLoadingLabels(true);
      const labels = await whatsappService.request('GET_ALL_LABELS');
      debugLogger.log('Loaded WhatsApp labels:', labels);
      setWhatsappLabels(labels || []);
    } catch (error) {
      debugLogger.error('Failed to load WhatsApp labels:', error);
      setWhatsappLabels([]);
    } finally {
      setLoadingLabels(false);
    }
  }, []);

  const addWhatsappLabel = useCallback(async (labelName) => {
    if (!labelName || !labelName.trim()) return;

    try {
      const result = await whatsappService.request('CREATE_LABEL', {
        name: labelName,
        labelColor: '#3b82f6'
      });

      if (result) {
        await loadWhatsappLabels();
        showAlert({
          title: t('success'),
          message: t('labelCreated', { name: labelName }),
          type: 'success'
        });
      } else {
        throw new Error('Failed to create label');
      }
    } catch (error) {
      debugLogger.error('Failed to add WhatsApp label:', error);
      showAlert({
        title: t('error'),
        message: t('labelCreateFailed'),
        type: 'error'
      });
    }
  }, [loadWhatsappLabels, showAlert, t]);

  const editWhatsappLabel = useCallback(async (labelId, name, color) => {
    try {
      const result = await whatsappService.request('EDIT_LABEL', {
        labelId,
        name,
        labelColor: color
      });

      if (result !== false) {
        await loadWhatsappLabels();
        setEditingLabel(null);
        showAlert({
          title: t('success'),
          message: t('labelUpdated'),
          type: 'success'
        });
      } else {
        throw new Error('Failed to edit label');
      }
    } catch (error) {
      debugLogger.error('Failed to edit WhatsApp label:', error);
      showAlert({
        title: t('error'),
        message: t('labelEditFailed'),
        type: 'error'
      });
    }
  }, [loadWhatsappLabels, showAlert, t]);

  const deleteWhatsappLabel = useCallback(async (labelId) => {
    try {
      const confirmed = await showConfirm({
        title: t('confirmDelete'),
        message: t('confirmDeleteWhatsAppLabel'),
        type: 'danger',
        confirmText: t('delete'),
        cancelText: t('cancel')
      });

      if (!confirmed) return;

      const result = await whatsappService.request('DELETE_LABEL', { labelId });

      if (result !== false) {
        await loadWhatsappLabels();

        if (selectedLabel === labelId) {
          setSelectedLabel(null);
        }

        showAlert({
          title: t('success'),
          message: t('labelDeleted'),
          type: 'success'
        });
      } else {
        throw new Error('Failed to delete label');
      }
    } catch (error) {
      debugLogger.error('Failed to delete WhatsApp label:', error);
      showAlert({
        title: t('error'),
        message: t('labelDeleteFailed'),
        type: 'error'
      });
    }
  }, [selectedLabel, loadWhatsappLabels, showAlert, showConfirm, t]);

  const assignLabelsToContact = useCallback(async (contactId, labelChanges) => {
    try {
      const contactIds = Array.isArray(contactId) ? contactId : [contactId];

      const result = await whatsappService.request('ADD_OR_REMOVE_LABELS', {
        contacts: contactIds,
        labels: labelChanges
      });

      if (result) {
        await loadContacts();
        showAlert({
          title: t('success'),
          message: t('contactLabelsUpdated'),
          type: 'success'
        });
      } else {
        throw new Error('Failed to update contact labels');
      }
    } catch (error) {
      debugLogger.error('Failed to assign labels to contact:', error);
      showAlert({
        title: t('error'),
        message: t('contactLabelsFailed'),
        type: 'error'
      });
    }
  }, [loadContacts, showAlert, t]);

  return {
    whatsappLabels,
    selectedLabel,
    setSelectedLabel,
    showLabelManager,
    setShowLabelManager,
    showLabelSection,
    setShowLabelSection,
    loadingLabels,
    editingLabel,
    setEditingLabel,
    loadWhatsappLabels,
    addWhatsappLabel,
    editWhatsappLabel,
    deleteWhatsappLabel,
    assignLabelsToContact,
  };
};
