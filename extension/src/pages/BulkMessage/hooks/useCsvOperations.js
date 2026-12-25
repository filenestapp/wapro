import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { debugLogger } from '../../../utils/debug';
import { contactService } from '../../../services/contactService';
import { isOwnContact, typedNames } from '../../../utils/ownContacts';
import { campaignService } from '../../../services/campaignService';
import { authService } from '../../../services/authService';
import { getFilteredContact } from '../../../utils/common';
import { GetDisplayNameFromContact, parseContent, selectRandomText } from '../../../utils/functions';
import { watchCampaignDeletion } from '../../../services/deletedCampaign';
import { captureBulkSession } from '../../../services/bulkDispatchSession';
import { countUnconfirmed, hasWaiting, DEVICE_OFFLINE, isOffline, WHATSAPP_NOT_ANSWERING } from '../../../services/campaignResults';
import { CampaignRun, RunEnded } from '../../../services/campaignRun';
import { refusedContacts } from '../../../utils/contactPairs';
import { parseBulkCsvWithPlaceholders } from '../utils/csvPlaceholders';

/**
 * Custom hook for managing CSV operations
 * Handles CSV import/export and phone number processing
 */
export const useCsvOperations = (contacts, groups, selectedContacts, setSelectedContacts, setContacts, activeTab, showAlert, showConfirm, showToast, t, sendWhatsAppMessage, onCampaignComplete = null, messageConfig = {}) => {
  const csvInputRef = useRef(null);
  const csvDispatching = useRef(false);
  const csvWaitingForSignInRef = useRef(false);
  const contactsById = useMemo(() => new Map(contacts.map(contact => [contact.id, contact])), [contacts]);
  const [csvData, setCsvData] = useState([]);
  const [showCsvConfirm, setShowCsvConfirm] = useState(false);
  const [csvSending, setCsvSending] = useState(false);
  const [csvSendProgress, setCsvSendProgress] = useState({
    total: 0,
    sent: 0,
    success: 0,
    failed: 0
  });

  // Phone number input
  const [showPhoneInput, setShowPhoneInput] = useState(false);
  const [phoneInputText, setPhoneInputText] = useState('');
  const [isProcessingPhones, setIsProcessingPhones] = useState(false);

  // Helper function to normalize phone numbers (from backup)
  const normalizePhoneNumber = useCallback((phone) => {
    // Remove all non-numeric characters
    const cleanPhone = phone.replace(/[^0-9]/g, '');

    // Check if the result is a valid number
    if (!cleanPhone || !/^\d+$/.test(cleanPhone)) {
      return null; // Return null for invalid phone numbers
    }

    if(cleanPhone.length < 8) {
      return null; // Return null for invalid phone numbers
    }

    // If it's 8 digits, add Singapore country code (65)
    if (cleanPhone.length === 8) {
      return `65${cleanPhone}`;
    }

    return cleanPhone;
  }, []);

  // Helper function to create contact from phone (from backup)
  const createContactFromPhone = useCallback(async (normalizedPhone, typedName) => {
    const contactId = `${normalizedPhone}@c.us`;
    // WhatsApp can know the name of somebody that the import left out.
    const known = contactService.notImported().find(({ id, contactInfo }) => id === contactId || contactInfo?.duplicateIds?.includes(contactId));
    const displayName = typedNames({ name: typedName }).name || typedNames({ name: GetDisplayNameFromContact(known?.contactInfo, '') }).name || typedName;

    const contactPayload = {
      id: contactId,
      contactInfo: {
        id: contactId,
        server: 'c.us',
        serverName: 'Personal',
        name: displayName?.trim() || normalizedPhone,
        formattedName: displayName?.trim() || normalizedPhone,
        phone: normalizedPhone,
        isGroup: false,
        isUser: true,
        isMe: false,
        isWAContact: false,
        isMyContact: true,
        isManual: true,
      },
      customData: {
        isActive: true
      }
    };

    return contactService.create(contactPayload);
  }, []);

  // Helper function to search contacts by text (from backup)
  const searchContactsByText = useCallback((searchTerm) => {
    const lowerSearchTerm = searchTerm.toLowerCase();

    // Use the same filtering logic as getFilteredContacts for current tab
    let filteredContacts = activeTab === 'personal' ? contacts : groups;

    // Filter personal contacts to only include server=c.us and exclude id='0@c.us'
    if (activeTab === 'personal') {
      filteredContacts = filteredContacts.filter(contact => {
        // Exclude specific problematic contact
        if (contact.id === '0@c.us') return false;

        // Only include contacts with server=c.us (personal contacts)
        const contactServer = contact.contactInfo?.id?.server || contact.id?.split('@')[1] || 'c.us';
        return contactServer === 'c.us';
      });

      // Remove duplicate Me contacts - keep only one
      const meContacts = filteredContacts.filter(contact => contact.contactInfo?.isMe);
      const otherContacts = filteredContacts.filter(contact => !contact.contactInfo?.isMe);

      // Keep only the first Me contact to avoid duplicates
      const uniqueMe = meContacts.length > 0 ? [meContacts[0]] : [];

      filteredContacts = [...uniqueMe, ...otherContacts];
    }

    // Apply search filter
    return getFilteredContact(filteredContacts, searchTerm);
  }, [contacts, groups, activeTab]);

  // Process contacts helper function (from backup)
  const processContacts = useCallback(async (entries, options = {}) => {
    const {
      onProgress = null,
      successMessage = 'processedEntries',
      allowSearchByName = true,
      clearInput = true,
      dispatchSession = null,
      selectContacts = true
    } = options;

    if (!entries || entries.length === 0) return { success: 0, existing: 0, failed: 0 };

    try {
      const newSelectedContacts = new Set(selectedContacts);
      const contactsCache = new Map(contacts.map(contact => [contact.id, contact]));
      const newlyCreatedContacts = [];

      let existingCount = 0;
      let addedCount = 0;
      let failedCount = 0;

      for (let i = 0; i < entries.length; i++) {
        dispatchSession?.assertCurrent();
        const entry = entries[i];
        const { phone, name, originalText } = entry;

        // Report progress if callback provided
        if (onProgress) {
          onProgress(i + 1, entries.length);
        }

        // Try to normalize as phone number first
        const normalizedPhone = normalizePhoneNumber(phone || originalText);

        if (normalizedPhone) {
          // It's a valid phone number
          const contactId = `${normalizedPhone}@c.us`;
          // One that is only here because WhatsApp reported it is added like a new one.
          if (contactsCache.has(contactId) && isOwnContact(contactsCache.get(contactId))) {
            existingCount++;
          } else {
            try {
              const displayName = name || originalText || phone;
              const newContact = await createContactFromPhone(normalizedPhone, displayName);
              contactsCache.set(contactId, newContact);
              newlyCreatedContacts.push(newContact);
              addedCount++;
            } catch (error) {
              debugLogger.error(`Failed to add contact for phone ${phone || originalText}:`, error);
              failedCount++;
              continue;
            }
          }

          if (selectContacts) {
            newSelectedContacts.add(contactId);
          }
        } else if (allowSearchByName) {
          // Not a valid phone number, try to search existing contacts by name/text
          const foundContacts = searchContactsByText(originalText || phone);
          if (foundContacts.length > 0) {
            // Select all found contacts
            foundContacts.forEach(contact => {
              newSelectedContacts.add(contact.id);
            });
            existingCount += foundContacts.length;
          } else {
            // No contacts found, count as failed
            failedCount++;
          }
        } else {
          // Not a valid phone number and search not allowed
          failedCount++;
        }
      }

      dispatchSession?.assertCurrent();
      if (newlyCreatedContacts.length > 0) {
        setContacts(prev => {
          const added = new Map(newlyCreatedContacts.map(contact => [contact.id, contact]));
          return [...prev.filter(contact => !added.has(contact.id)), ...added.values()];
        });
      }

      if (selectContacts) {
        setSelectedContacts(newSelectedContacts);
      }

      return {
        success: addedCount,
        existing: existingCount,
        failed: failedCount,
        total: addedCount + existingCount + failedCount
      };

    } catch (error) {
      debugLogger.error('Failed to process contacts:', error);
      throw error;
    }
  }, [selectedContacts, contacts, normalizePhoneNumber, createContactFromPhone, searchContactsByText, setContacts, setSelectedContacts]);

  const createCsvContact = useCallback((row) => {
    const contactId = `${row.phone}@c.us`;
    const existingContact = contactsById.get(contactId);
    return {
      ...(existingContact || {}),
      id: contactId,
      contactInfo: {
        ...(existingContact?.contactInfo || {}),
        id: contactId,
        phone: row.phone,
        name: row.placeholders?.name || existingContact?.contactInfo?.name || row.phone,
        formattedName: row.placeholders?.name || existingContact?.contactInfo?.formattedName || row.phone,
      },
      customData: {
        ...(existingContact?.customData || {}),
        placeholders: row.placeholders || {},
      },
    };
  }, [contactsById]);

  const getCsvMessageConfig = useCallback(() => {
    const rawContent = messageConfig.messageContent || '';
    const configuredType = messageConfig.messageType || 'text';
    if (configuredType === 'list') {
      return { type: 'list', content: null, listConfig: messageConfig.listConfig };
    }
    if (configuredType === 'event') {
      return { type: 'event', content: null, eventConfig: messageConfig.eventConfig };
    }
    if (configuredType === 'media') {
      return { type: 'media', content: rawContent, media: Array.isArray(messageConfig.messageMedia) ? messageConfig.messageMedia[0] : messageConfig.messageMedia };
    }

    const parsed = Array.isArray(messageConfig.randomTexts)
      ? { type: 'random-text', content: messageConfig.randomTexts }
      : parseContent(rawContent);
    if (parsed.type === 'random-text') {
      const variants = Array.isArray(parsed.content)
        ? parsed.content.filter(text => typeof text === 'string' && text.trim())
        : [];
      return { type: 'random-text', content: variants.length > 0 ? variants : null };
    }
    return parsed;
  }, [messageConfig]);

  const handleCsvUpload = useCallback((e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target.result;
        const parsedData = parseBulkCsvWithPlaceholders(text, normalizePhoneNumber);

        if (parsedData.length === 0) {
          showAlert({
            title: t('error'),
            message: t('csvNoValidData'),
            type: 'error'
          });
          return;
        }

        csvWaitingForSignInRef.current = false;
        setCsvData(parsedData);
        setShowCsvConfirm(true);
      } catch (error) {
        debugLogger.error('CSV parsing error:', error);
        showAlert({
          title: t('error'),
          message: t('csvParseError'),
          type: 'error'
        });
      }
    };

    reader.onerror = () => {
      showAlert({
        title: t('error'),
        message: t('csvReadError'),
        type: 'error'
      });
    };

    reader.readAsText(file);

    // Reset input
    e.target.value = '';
  }, [normalizePhoneNumber, showAlert, t]);

  // admit(recipientCount) -> { allowed, charged }: the guest send gate (contract §4.1.2), run after
  // the message is validated. When refused, the confirmation closes (the CSV stays loaded) so the
  // sign-in prompt is not hidden behind it.
  // A CSV send refused by the guest limit comes back to its confirmation after sign-in.
  useEffect(() => {
    // Sent by the sign-in dialog after it has closed, so the confirmation does not cover it.
    const reopen = () => {
      // Only if the account may send bulk messages (a Free plan may not).
      const canSend = authService.getState().lastPermissions?.operations?.['bulk-message:send'] === true;
      if (csvWaitingForSignInRef.current && csvData.length > 0 && canSend) {
        csvWaitingForSignInRef.current = false;
        setShowCsvConfirm(true);
      }
    };
    const restoreReview = () => {
      if (!csvWaitingForSignInRef.current || !csvData.length) return;
      csvWaitingForSignInRef.current = false;
      setShowCsvConfirm(true);
    };
    window.addEventListener('auth:dialog-dismissed', restoreReview);
    window.addEventListener('auth:dialog-signed-in', reopen);
    return () => {
      window.removeEventListener('auth:dialog-dismissed', restoreReview);
      window.removeEventListener('auth:dialog-signed-in', reopen);
    };
  }, [csvData]);

  const confirmCsvSend = useCallback(async (admit) => {
    if (csvDispatching.current || !csvData.length) return;
    const csvMessageConfig = getCsvMessageConfig();
    if (!csvMessageConfig.content && !csvMessageConfig.listConfig && !csvMessageConfig.eventConfig && !csvMessageConfig.media) {
      showAlert({
        title: t('error'),
        message: t('messageContentRequired') || 'Please enter a message template before sending CSV.',
        type: 'error'
      });
      return;
    }

    const session = captureBulkSession();
    if (!session.current()) {
      showAlert({ title: t('warning'), message: t('noPermissionTitle'), type: 'warning' });
      return;
    }
    // Also a number that is not saved yet can be the other ID of a contact.
    const refused = refusedContacts([...new Map([...contacts, ...csvData.map(createCsvContact)].map(contact => [contact.id, contact])).values()]);
    const refusedPhones = [...new Set(csvData.map(row => row.phone))].filter(phone => refused.has(`${phone}@c.us`));
    if (refusedPhones.length) {
      const numbers = refusedPhones.slice(0, 5).join(', ') + (refusedPhones.length > 5 ? ' …' : '');
      showAlert({ title: t('warning'), message: t('csvBlockedNumbers', { numbers }), type: 'warning' });
      return;
    }
    const admission = typeof admit === 'function' ? admit(csvData.length) : { allowed: true, charged: false };
    if (!admission.allowed) {
      // The plans open on top of the review, which stays as it is.
      if (admission.reason === 'upgrade') return;
      setShowCsvConfirm(false);
      // Refused by the guest limit: come back here after sign-in. Not for a missing permission.
      csvWaitingForSignInRef.current = admission.reason !== 'permission';
      return;
    }
    csvWaitingForSignInRef.current = false;

    const isRandomText = csvMessageConfig.type === 'random-text';
    const campaignMessageContent = isRandomText
      ? JSON.stringify(csvMessageConfig.content)
      : ['event', 'list'].includes(csvMessageConfig.type)
        ? JSON.stringify({ ...(csvMessageConfig.listConfig || csvMessageConfig.eventConfig || csvMessageConfig.content), messageType: csvMessageConfig.type })
        : messageConfig.messageContent || '';

    csvDispatching.current = true;
    setShowCsvConfirm(false);
    setCsvSending(true);
    setCsvSendProgress({
      total: csvData.length,
      sent: 0,
      success: 0,
      failed: 0
    });

    let run;
    try {
      // First, process contacts from CSV data
      const entries = csvData.map(row => ({
        phone: row.phone,
        originalText: row.phone,
        placeholders: row.placeholders
      }));

      const contactResult = await processContacts(entries, {
        dispatchSession: session,
        allowSearchByName: false, // CSV should only use phone numbers
        clearInput: false,
        selectContacts: false // We don't need to select them, just ensure they exist
      });

      session.assertCurrent();
      if (contactResult.failed > 0) {
        showAlert({
          title: t('warning'),
          message: t('csvContactProcessResult', {
            total: contactResult.total,
            success: contactResult.success,
            existing: contactResult.existing,
            failed: contactResult.failed
          }),
          type: 'warning'
        });
      }

      // Create contact results with individual message content
      const contactResults = csvData.map(row => {
        const normalizedPhone = normalizePhoneNumber(row.phone);
        if (!normalizedPhone) {
          return {
            contactId: null, // Invalid phone
            status: 'failed',
            error: 'Invalid phone number',
            sentAt: null,
            messageContent: campaignMessageContent,
            placeholders: row.placeholders || {}
          };
        }

        const contactId = `${normalizedPhone}@c.us`;

        return {
          contactId: contactId,
          status: 'pending',
          error: null,
          sentAt: null,
          csvMessageType: csvMessageConfig.type,
          messageContent: isRandomText
            ? selectRandomText(csvMessageConfig.content).selectedText
            : campaignMessageContent,
          placeholders: row.placeholders || {}
        };
      });

      // Create campaign first
      const campaignName = `CSV Campaign ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}`;
      const created = await CampaignRun.create({
        name: campaignName,
        messageId: null, // No template used for CSV
        contactIds: contactResults.filter(r => r.contactId).map(r => r.contactId),
        contactResults: contactResults,
        messageContent: campaignMessageContent,
        messageMedia: messageConfig.messageMedia || [],
        messageDelay: 2, // Fixed 2 second delay for CSV
        ...(admission.charged ? { guestChargedOn: admission.chargedOn } : {})
      }, session);
      run = created.run;
      session.assertCurrent();
      const wasDeleted = watchCampaignDeletion(created.campaign);
      let saved = await run.start();

      // Now send messages to valid contacts and update campaign
      for (let i = 0; i < contactResults.length; i++) {
        session.assertCurrent();
        const { contactId, messageContent } = contactResults[i];
        // Skip invalid phone numbers
        if (!contactId) continue;

        const deleted = await wasDeleted();
        session.assertCurrent();
        if (deleted) throw new RunEnded(null);

        if (isOffline()) throw new RunEnded(await run.change({ status: 'paused', pausedAt: new Date(), failureReason: run.offlineReason }));

        const { campaign } = await run.send({ index: i }, take => {
          const currentContact = createCsvContact(csvData[i]);
          const { type, content } = csvMessageConfig;
          if (type === 'list') {
            return sendWhatsAppMessage(currentContact, null, type, null, csvMessageConfig.listConfig || content, null, take);
          }
          if (type === 'event') {
            return sendWhatsAppMessage(currentContact, null, type, null, null, csvMessageConfig.eventConfig || content, take);
          }
          if (type === 'media') {
            return sendWhatsAppMessage(currentContact, content, type, csvMessageConfig.media, null, null, take);
          }
          return sendWhatsAppMessage(currentContact, isRandomText ? messageContent : content, 'text', null, null, null, take);
        });
        saved = campaign;
        setCsvSendProgress(prev => ({ ...prev, sent: i + 1, success: saved.successCount, failed: saved.failedCount }));
        await run.publish();

        session.assertCurrent();
        if (run.isUnanswered && hasWaiting(saved)) {
          throw new RunEnded(await run.change({ status: 'paused', pausedAt: new Date(), failureReason: WHATSAPP_NOT_ANSWERING }));
        }
        // Add delay between messages to avoid rate limiting
        if (i < contactResults.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay
        }
      }

      // Update campaign status as completed
      const completed = await run.change({ status: 'completed', completedAt: new Date() });

      session.assertCurrent();
      const { successCount: sentCount, failedCount: errorCount } = completed;
      const unconfirmed = countUnconfirmed(completed);
      const result = t('csvSendResult', { total: csvData.length, success: sentCount, failed: errorCount - unconfirmed });
      showAlert({
        title: t('csvSendComplete'),
        message: unconfirmed ? `${result} ${t('campaignUnconfirmed', { count: unconfirmed })}` : result,
        type: errorCount === 0 ? 'success' : 'warning'
      });

      // Call the completion callback to refresh campaign statistics and history
      if (onCampaignComplete) {
        await onCampaignComplete();
      }

    } catch (error) {
      if (error instanceof RunEnded) {
        // Deleted, paused because of WhatsApp, or paused, cancelled or taken over by another panel.
        const message = !error.campaign ? 'campaignDeletedStopped'
          : { [WHATSAPP_NOT_ANSWERING]: 'campaignNoAnswer', [DEVICE_OFFLINE]: 'campaignOffline' }[error.campaign.failureReason] ?? 'csvSendStopped';
        showAlert({ title: t('warning'), message: t(message), type: 'warning' });
        if (onCampaignComplete) await onCampaignComplete();
        return;
      }
      debugLogger.error('CSV sending error:', error);
      showAlert({
        title: t('error'),
        message: t(session.current() ? 'csvSendError' : 'bulkSessionChanged'),
        type: 'error'
      });
    } finally {
      await run?.publish().catch(error => debugLogger.warn('Failed to upload the last results:', error));
      run?.end();
      csvDispatching.current = false;
      setCsvSending(false);
      setCsvData([]);
    }
  }, [csvData, contacts, showAlert, t, processContacts, normalizePhoneNumber, getCsvMessageConfig, messageConfig, createCsvContact, sendWhatsAppMessage, onCampaignComplete]);

  const cancelCsvSend = useCallback(() => {
    csvWaitingForSignInRef.current = false;
    setShowCsvConfirm(false);
    setCsvData([]);
  }, []);

  const exportContactsToCsv = useCallback((contacts) => {
    const csvContent = [
      ['Phone', 'Name', 'Tags', 'Email'].join(','),
      ...contacts.map(contact => [
        contact.contactInfo?.phone || '',
        contact.contactInfo?.name || '',
        contact.customData?.customTags?.join(';') || '',
        contact.customData?.email || ''
      ].join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `contacts_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    window.URL.revokeObjectURL(url);

    showAlert({
      title: t('success'),
      message: t('contactsExported'),
      type: 'success'
    });
  }, [showAlert, t]);

  // Process phone numbers function (from backup)
  const processPhoneNumbers = useCallback(async () => {
    if (!phoneInputText.trim()) return;

    setIsProcessingPhones(true);
    try {
      const phoneLines = phoneInputText.split('\n').filter(line => line.trim());
      const entries = phoneLines.map(line => ({
        originalText: line.trim(),
        phone: line.trim()
      }));

      const result = await processContacts(entries, {
        allowSearchByName: true,
        clearInput: false, // We'll handle clearing manually
        selectContacts: true
      });

      setPhoneInputText('');
      setShowPhoneInput(false);

      // Show detailed statistics using toast
      let message = t('processedEntries', { total: result.total });
      let details = [];
      if (result.existing > 0) details.push(`• ${t('existing')}: ${result.existing}`);
      if (result.success > 0) details.push(`• ${t('added')}: ${result.success}`);
      if (result.failed > 0) details.push(`• ${t('failed')}: ${result.failed}`);
      if (details.length > 0) message += '\n' + details.join('\n');

      showToast({
        title: result.failed > 0 ? t('completedWithIssues') : t('success'),
        message: message,
        type: result.failed > 0 ? 'warning' : 'success',
        duration: 6000
      });

    } catch (error) {
      showAlert({
        title: t('error'),
        message: t('failedToProcessPhoneNumbers'),
        type: 'error'
      });
    } finally {
      setIsProcessingPhones(false);
    }
  }, [phoneInputText, processContacts, showToast, showAlert, t]);

  return {
    csvInputRef,
    csvData,
    showCsvConfirm,
    csvSending,
    csvSendProgress,
    handleCsvUpload,
    confirmCsvSend,
    cancelCsvSend,
    exportContactsToCsv,

    // Phone number input
    showPhoneInput,
    phoneInputText,
    isProcessingPhones,
    setShowPhoneInput,
    setPhoneInputText,
    processPhoneNumbers
  };
};
