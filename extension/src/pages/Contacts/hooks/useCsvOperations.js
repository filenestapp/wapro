import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { parseCsv } from '../utils/csvParser';
import { isOwnContact } from '../../../utils/ownContacts';
import { editContact } from '../utils/editContact';

/**
 * Custom hook for CSV import/export operations
 * Handles CSV file upload, parsing, and data validation
 */
export const useCsvOperations = (contacts, contactService, loadContacts, showAlert, t) => {
  const [csvData, setCsvData] = useState([]);
  const [showCsvConfirm, setShowCsvConfirm] = useState(false);
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvUploadProgress, setCsvUploadProgress] = useState({ updated: 0, total: 0, failed: 0 });

  const handleCsvUpload = useCallback((event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.csv')) {
      showAlert({
        title: t('error'),
        message: t('pleaseSelectCsvFile') || 'Please select a CSV file',
        type: 'error'
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const csvText = e.target.result;
        const parsedData = parseCsv(csvText);

        if (parsedData.length === 0) {
          showAlert({
            title: t('error'),
            message: t('csvFileEmpty') || 'CSV file is empty',
            type: 'error'
          });
          return;
        }

        // Validate data
        const invalidData = parsedData.filter(row => (!row.phone && !row.whatsappId) || !row.name);
        if (invalidData.length > 0) {
          showAlert({
            title: t('error'),
            message: t('csvDataInvalid', { count: invalidData.length }) || `${invalidData.length} rows have missing required fields (Name and either Phone or WhatsApp ID)`,
            type: 'error'
          });
          return;
        }

        setCsvData(parsedData);
        setShowCsvConfirm(true);
      } catch (error) {
        debugLogger.error('Error parsing CSV:', error);
        showAlert({
          title: t('error'),
          message: t('csvParseError') || 'Failed to parse CSV file',
          type: 'error'
        });
      }
    };
    reader.readAsText(file);

    // Clear input
    event.target.value = '';
  }, [showAlert, t]);

  const confirmCsvUpload = useCallback(async () => {
    setShowCsvConfirm(false);
    setCsvUploading(true);
    setCsvUploadProgress({ updated: 0, total: csvData.length, failed: 0 });

    try {
      let updatedCount = 0;
      let failedCount = 0;
      // Also the people that the import left out.
      const known = [...contacts, ...contactService.notImported()];

      for (let i = 0; i < csvData.length; i++) {
        const csvRow = csvData[i];

        try {
          let contact = null;

          if (csvRow.whatsappId) {
            contact = known.find(c => c.id === csvRow.whatsappId);
          }

          if (!contact && csvRow.phone) {
            contact = known.find(c =>
              c.contactInfo?.phone === csvRow.phone ||
              c.contactInfo?.phone?.replace(/[^\d+]/g, '') === csvRow.phone
            );
          }

          if (contact) {
            const { email, linkId, tags: customTags, birthday, notes } = csvRow;
            const filled = Object.entries({ email, linkId, customTags, birthday, notes }).filter(([, value]) => value?.length > 0);
            if (!isOwnContact(contact)) {
              // It is only here because WhatsApp reported it. Now the user adds it.
              const contactInfo = { ...contact.contactInfo, name: csvRow.name, formattedName: csvRow.name, isManual: true };
              await contactService.create({ id: contact.id, contactInfo, customData: Object.fromEntries(filled) });
            } else if (filled.length > 0) await editContact(contactService, contact, Object.fromEntries(filled));
            updatedCount++;
          } else {
            debugLogger.warn(`Contact not found for phone: ${csvRow.phone}`);
            failedCount++;
          }

          setCsvUploadProgress(prev => ({
            ...prev,
            updated: updatedCount,
            failed: failedCount
          }));

        } catch (error) {
          debugLogger.error(`Failed to update contact for ${csvRow.phone}:`, error);
          failedCount++;
          setCsvUploadProgress(prev => ({
            ...prev,
            failed: failedCount
          }));
        }

        if (i < csvData.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }

      await loadContacts();

      showAlert({
        title: t('csvUploadComplete') || 'CSV Upload Complete',
        message: t(failedCount > 0 ? 'csvContactsUpdatedPartly' : 'csvContactsUpdated', { count: updatedCount, failed: failedCount }),
        type: failedCount === 0 ? 'success' : 'warning'
      });

    } catch (error) {
      debugLogger.error('CSV upload error:', error);
      showAlert({
        title: t('error'),
        message: t('csvUploadError') || 'Failed to upload CSV data',
        type: 'error'
      });
    } finally {
      setCsvUploading(false);
      setCsvData([]);
    }
  }, [csvData, contacts, contactService, loadContacts, showAlert, t]);

  const cancelCsvUpload = useCallback(() => {
    setShowCsvConfirm(false);
    setCsvData([]);
  }, []);

  const exportContacts = useCallback((filteredContacts) => {
    const csvContent = [
      ['Name', 'Phone', 'Email', 'Link ID', 'Tags', 'Birthday', 'Notes', 'WhatsApp ID', 'Server'].join(','),
      ...filteredContacts.map(contact => [
        contact.contactInfo?.name || '',
        contact.contactInfo?.phone || '',
        contact.customData?.email || '',
        contact.customData?.linkId || '',
        (contact.customData?.customTags || []).join('; '),
        contact.customData?.birthday || '',
        contact.customData?.notes || '',
        contact.id || '',
        contact.contactInfo?.serverName || contact.contactInfo?.server || ''
      ].map(field => `"${field}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wa-plus-contacts-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    showAlert({
      title: t('success'),
      message: t('contactsExported'),
      type: 'success'
    });
  }, [showAlert, t]);

  return {
    csvData,
    showCsvConfirm,
    csvUploading,
    csvUploadProgress,
    handleCsvUpload,
    confirmCsvUpload,
    cancelCsvUpload,
    exportContacts,
  };
};