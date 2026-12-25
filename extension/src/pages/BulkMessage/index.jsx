import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { BULK_PRESELECT_KEY } from '../Contacts/contactsModel';
import { debugLogger } from '../../utils/debug';
import { Pause, Play, X, Eye } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { usePrompt } from '../../hooks/usePrompt';
import { campaignService } from '../../services/campaignService';
import { countUnconfirmed, DEVICE_OFFLINE, isOffline, SCHEDULE_MISSED, WHATSAPP_NOT_ANSWERING } from '../../services/campaignResults';
import { CampaignRun, notSent, pauseInterrupted } from '../../services/campaignRun';
import { latestPausedCampaign } from '../../services/deletedCampaign';
import whatsappService from '../../services/whatsapp';
import { apiClient } from '../../services/apiClient';
import { mayUploadFiles, uploadAndStoreMedia } from '../../services/mediaService';
import { contactService } from '../../services/contactService';
import { captureBulkSession } from '../../services/bulkDispatchSession';
import { onePerPerson, otherContact, withDetailsOf } from '../../utils/contactPairs';
import { authService } from '../../services/authService';
import { cannotResumeCsv } from '../../services/csvCampaignRecovery';
import { lacksFiles } from '../../services/campaignMedia';
import { GUEST_LIMIT_REASON, admitBulkDispatch, allowBulkRecipients } from '../../services/guestBulkGate';
import { currentBulkTier, uploadsBulkMedia } from '../../services/bulkTier';
import { GUEST_BULK_CAMPAIGN_PAUSED } from '../../services/guestBulkLimit';
import SendCampaignMessage, { createSendCampaignMessage } from '../../services/sendCampaignMessage';
import Prompt from '../../components/ui/Prompt';
import CampaignModal from '../../components/campaign/CampaignModal';

// Import custom hooks
import { useContacts } from './hooks/useContacts';
import { useTemplates } from './hooks/useTemplates';
import { useCampaigns } from './hooks/useCampaigns';
import { useMessageComposer } from './hooks/useMessageComposer';
import { useCsvOperations } from './hooks/useCsvOperations';
import { useScheduling } from './hooks/useScheduling';
import { useCustomTags } from '../Contacts/hooks/useCustomTags';
import { useBatchSending } from './hooks/useBatchSending';
import { useContactFilters } from './hooks/useContactFilters';
// import { useSendingProtection } from './hooks/useSendingProtection';
// import SendingRecoveryDialog from './components/SendingRecoveryDialog';

// Import components
import ContactSelectorOriginal from './components/ContactSelectorOriginal';
import TemplateSelector from './components/TemplateSelector';
import MessageEditor from './components/MessageEditor';
import SendingControls, { SendingProgress } from './components/SendingControls';
import BulkSteps from './components/BulkSteps';
import ReviewStep from './components/ReviewStep';
import { summarizeMessage } from './utils/bulkSteps';
import MessagePreviewModal from './components/MessagePreviewModal';
import CsvModals from './components/CsvModals';
import CampaignProgressBar from './components/CampaignProgressBar';
import GuestQuotaPause from './components/GuestQuotaPause';

// Import functions from utils
import {
  getMessageType,
  hasPlaceholders,
  parseContent,
  replacePlaceholders,
  GetDisplayNameFromContact,
} from '../../utils/functions';
import { convertContactIdFromKey, convertContactIdToKey } from '../../utils/common';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import {
  getRecipientSafetyFlags,
  getRecipientSafetySummary,
  shouldBlockBulkSend
} from './utils/recipientSafety';
import { formatDate, formatDateTime } from '../../utils/localFormat';
import { campaignFailure, shownError } from '../../utils/failureText';

/**
 * Helper functions for contactResults format conversion
 */

// Convert old array format to new map format
// const convertArrayToMapFormat = (contactResults) => {
//   if (!contactResults) return {};

//   // If already in map format, return as is
//   if (typeof contactResults === 'object' && !Array.isArray(contactResults)) {
//     return contactResults;
//   }

//   // Convert array to map
//   const mapFormat = {};
//   contactResults.forEach(result => {
//     if (result && result.contactId) {
//       const contactKey = convertContactIdToKey(result.contactId);
//       if (!mapFormat[contactKey]) {
//         mapFormat[contactKey] = [];
//       }
//       mapFormat[contactKey].push({
//         status: result.status,
//         error: result.error,
//         sentAt: result.sentAt || result.timestamp,
//         mediaIndex: result.mediaIndex
//       });
//     }
//   });

//   return mapFormat;
// };

// Convert new map format to old array format (for compatibility)
// const convertMapToArrayFormat = (contactResultsMap) => {
//   if (!contactResultsMap) return [];

//   // If already in array format, return as is
//   if (Array.isArray(contactResultsMap)) {
//     return contactResultsMap;
//   }

//   // Convert map to array (flatten all results)
//   const arrayFormat = [];
//   Object.entries(contactResultsMap).forEach(([contactId, results]) => {
//     const contactKey = convertContactIdFromKey(contactId);
//     if (Array.isArray(results)) {
//       results.forEach(result => {
//         arrayFormat.push({
//           contactId: contactKey,
//           status: result.status,
//           error: result.error,
//           sentAt: result.sentAt || result.timestamp,
//           mediaIndex: result.mediaIndex
//         });
//       });
//     }
//   });

//   return arrayFormat;
// };

// Get normalized contact results for compatibility
// const getNormalizedContactResults = (campaign) => {
//   // If campaign has contactResults, normalize it
//   if (campaign.contactResults) {
//     // Check if it's already in map format
//     if (typeof campaign.contactResults === 'object' && !Array.isArray(campaign.contactResults)) {
//       return convertMapToArrayFormat(campaign.contactResults);
//     }
//     // Already in array format
//     return campaign.contactResults;
//   }

//   // Fallback to contactIds with unknown status
//   return (campaign.contactIds || []).map(id => ({ contactId: id, status: 'unknown' }));
// };

/** What the user has to know about a pause that nobody asked for. */
const PAUSE_TEXTS = {
  [WHATSAPP_NOT_ANSWERING]: 'campaignNoAnswer', [DEVICE_OFFLINE]: 'campaignOffline', [SCHEDULE_MISSED]: 'campaignScheduleMissed',
};

/** Why a paused campaign does not go on here any more. */
const ENDED_ELSEWHERE = { running: 'campaignSentElsewhere', cancelled: 'campaignCancelledElsewhere' };

/**
 * BulkMessage Component (Refactored - Complete Version - Fixed)
 *
 * This is the fully refactored version with all components and hooks.
 * Main component reduced from 5628 lines to ~400 lines.
 *
 * Architecture:
 * - 9 custom hooks for business logic
 * - 10 UI components for different sections
 * - Clean separation of concerns
 * - Responsive layout with side-by-side contact/message sections
 */
const BulkMessage = () => {
  // Global sender instance for pause/resume functionality
  const senderRef = useRef(null);
  const { t } = useTranslation();
  const { showAlert, showConfirm, showToast } = useNotification();
  const { prompt, input } = usePrompt();
  const { hasOperation } = useExtensionPermissions();
  const canSendBulkMessage = hasOperation('bulk-message:send');

  // Active tab and collapse states
  const [activeTab, setActiveTab] = useState('personal');
  // 1 = recipients, 2 = message, 3 = review and send
  const [step, setStep] = useState(1);
  const stepBodyRef = useRef(null);
  useLayoutEffect(() => {
    if (stepBodyRef.current) stepBodyRef.current.scrollTop = 0;
  }, [step]);

  // Prompt state
  const [promptState, setPromptState] = useState({
    isOpen: false,
    onCancel: null,
    onConfirm: null,
    title: '',
    message: '',
    type: 'info',
    confirmText: '',
    cancelText: '',
    placeholder: '',
    defaultValue: '',
    inputType: 'text',
    required: false,
    maxLength: null,
    validation: null,
    variant: 'default'
  });

  // Initialize all custom hooks
  const contactsHook = useContacts(showAlert, t);
  const {
    contacts,
    groups,
    closedGroups,
    readClosedGroups,
    contactMap,
    availableTags,
    loading,
    loadContacts,
    getContactById,
    setContacts
  } = contactsHook;

  const tagsHook = useCustomTags(setContacts, showAlert, t);

  const {
    customTags,
    tagColors,
    loadCustomTags,
  } = tagsHook;

  const composerHook = useMessageComposer(showAlert, t);
  const {
    messageContent,
    messageType,
    messageMedia,
    setMessageMedia,
    fileInputRef,
    isRandomTextMode,
    randomTexts,
    setRandomTexts,
    isGeneratingVariations,
    listConfig,
    setListConfig,
    updateListConfig,
    eventConfig,
    setEventConfig,
    updateEventConfig,
    startTimeMode,
    endTimeMode,
    startTimeRelative,
    endTimeRelative,
    setStartTimeMode,
    setEndTimeMode,
    setStartTimeRelative,
    setEndTimeRelative,
    updateStartTimeRelative,
    updateEndTimeRelative,
    validateEventTimes,
    eventTimeError,
    showImagePreview,
    previewImageUrl,
    previewingMedia,
    showMessagePreview,
    previewMessage,
    setMessageContent,
    setMessageType,
    handleRandomTextModeToggle,
    addListSection,
    removeListSection,
    updateListSection,
    addListRow,
    removeListRow,
    updateListRow,
    addRandomText,
    removeRandomText,
    updateRandomText,
    handleGenerateVariations,
    removeMedia,
    updateMediaCaption,
    toggleCaptionVariationMode,
    updateCaptionVariation,
    addCaptionVariation,
    removeCaptionVariation,
    handleGenerateCaptionVariations,
    openImagePreview,
    closeImagePreview,
    setShowMessagePreview,
    setPreviewMessage,
    handleMediaUpload,
    addMediaFromLibrary,
    resetComposer
  } = composerHook;

  const templatesHook = useTemplates(showAlert, t, setMessageContent, setMessageType, setListConfig, setEventConfig, handleRandomTextModeToggle, setRandomTexts, setStartTimeMode, setEndTimeMode, setStartTimeRelative, setEndTimeRelative, setMessageMedia);
  const {
    messageTemplates,
    selectedTemplate,
    loadTemplates,
    handleTemplateSelect
  } = templatesHook;

  const campaignsHook = useCampaigns(showAlert, t);
  const {
    campaigns,
    campaignName,
    setCampaignName,
    loadCampaigns,
    addCampaign
  } = campaignsHook;

  // We need to manage selectedContacts locally since it's shared between multiple hooks
  const [selectedContactsState, setSelectedContactsState] = useState(new Set());

  // Pause/Resume additional states from backup
  const [resumeFromIndex, setResumeFromIndex] = useState(0);
  const pauseRequestRef = useRef(false);
  const resumeInProgressRef = useRef(false);
  const [resuming, setResuming] = useState(false);

  // Track if template selection has been processed to avoid infinite loops
  const templateSelectionProcessedRef = useRef(false);

  // A person with two saved IDs can be selected with both, for example with a pasted number and then in the list. Only one counts.
  const oneOfEach = useCallback(
    ids => new Set(onePerPerson(Array.from(ids, id => contactMap.get(id) || { id }), contacts).map(({ id }) => id)), [contactMap, contacts]);
  const selectedContacts = useMemo(() => oneOfEach(selectedContactsState), [oneOfEach, selectedContactsState]);
  const setSelectedContacts = useCallback(update =>
    setSelectedContactsState(previous => (typeof update === 'function' ? update(oneOfEach(previous)) : update)), [oneOfEach]);
  useEffect(() => { readClosedGroups(); }, [activeTab, readClosedGroups]);
  const checkingGroupsRef = useRef(false);
  const picker = useContactFilters(contacts, groups, activeTab, selectedContacts, contactMap, closedGroups);
  const { filteredContacts, recipientTags: tagNames } = picker;
  const recipientSafetySummary = useMemo(() => {
    const selectedContactObjects = Array.from(selectedContacts)
      .map(contactId => picker.refused.get(contactId) || getContactById(contactId))
      .filter(Boolean);
    return getRecipientSafetySummary(selectedContactObjects);
  }, [selectedContacts, getContactById, picker.refused]);

  const schedulingHook = useScheduling(showAlert, t);
  const {
    isScheduled,
    scheduledDateTime,
    setIsScheduled,
    setScheduledDateTime,
    scheduleMessage
  } = schedulingHook;


  const sendingHook = useBatchSending(showAlert, showConfirm, t);
  const {
    isSending,
    sendingProgress,
    isPaused,
    canResume,
    setCanResume,
    sendTestMessage,
    messageDelay,
    pausedCampaign,
    setPausedCampaign,
    setSendTestMessage,
    setMessageDelay,
    setIsSending,
    setIsPaused,
    setSendingProgress,
    // sendMessages: sendMessagesHook,
    handlePause
    // handleResume removed - using sendMessagesMain directly
  } = sendingHook;

  useEffect(() => {
    let active = true;
    const onQuotaPause = async ({ detail: id }) => {
      const session = captureBulkSession();
      const campaign = await campaignService.get(id).catch(() => null);
      if (!active || !session.current() || campaign?.status !== 'paused' ||
          campaign.failureReason !== GUEST_LIMIT_REASON) return;
      setPausedCampaign((previous) => !previous || previous.id === id ? campaign : previous);
    };
    window.addEventListener(GUEST_BULK_CAMPAIGN_PAUSED, onQuotaPause);
    return () => {
      active = false;
      window.removeEventListener(GUEST_BULK_CAMPAIGN_PAUSED, onQuotaPause);
    };
  }, [setPausedCampaign]);

  // Campaign modal state
  const [selectedCampaignForModal, setSelectedCampaignForModal] = useState(null);

  // Sending protection and recovery
  // const [showRecoveryDialog, setShowRecoveryDialog] = useState(false);
  // const [recoveringCampaign, setRecoveringCampaign] = useState(null);

  // const sendingProtection = useSendingProtection(
  //   isSending,
  //   pausedCampaignId,
  //   sendingProgress
  // );

  // const { checkForInterruptedSending, clearSendingState } = sendingProtection;

  // Initialize on mount
  useEffect(() => {

    const initialize = async () => {
      await loadContacts();
      await loadCustomTags();
      await loadTemplates();
      await loadCampaigns();

      const campaignsData = await campaignService.getCampaigns();
      const pausedCampaigns = campaignsData.filter(c => c.status === 'paused');
      const runningCampaigns = campaignsData.filter(c => c.status === 'running');

      for (const { id } of runningCampaigns) {
        // Not a campaign that is still being sent, such as a scheduled one or one of another tab.
        const interrupted = await pauseInterrupted(id);
        if (!interrupted) continue;
        debugLogger.log('Found interrupted campaign:', id);
        pausedCampaigns.push(interrupted);
      }

      if (pausedCampaigns.length > 0) {
        const latestPaused = pausedCampaigns.sort((a, b) =>
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        )[0];

        setCanResume(true);
        setPausedCampaign(latestPaused);
        // setIsPaused(true);

        // let resumeIndex = 0;
        // const contactResults = latestPaused.contactResults || [];
        // if (contactResults.length > 0) {
        //   const successCount = contactResults.filter(r => r.status === 'success').length;
        //   resumeIndex = successCount;

        //   const totalContacts = latestPaused.contactIds?.length || 0;
        //   if (resumeIndex >= totalContacts) {
        //     resumeIndex = Math.max(0, totalContacts - 1);
        //   }
        // }
        // setResumeFromIndex(resumeIndex);
      }

      // Check for interrupted sending using protection hook
      // const interruptedData = await checkForInterruptedSending();
      // if (interruptedData) {
      //   setShowRecoveryDialog(true);
      //   setRecoveringCampaign(interruptedData.campaign);
      // }
    };

    initialize();
  }, []);

  // Contacts handed over from the Contacts page ("Add to bulk send").
  useEffect(() => {
    const raw = sessionStorage.getItem(BULK_PRESELECT_KEY);
    if (!raw) return;
    sessionStorage.removeItem(BULK_PRESELECT_KEY);
    try {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids) && ids.length > 0) {
        setSelectedContactsState(new Set(ids));
      }
    } catch (error) {
      debugLogger.warn('Ignoring invalid bulk preselection:', error);
    }
  }, []);

  useEffect(() => {
    const selectedTemplateId = sessionStorage.getItem('selectedTemplateId');
    if (selectedTemplateId && messageTemplates.length > 0 && !templateSelectionProcessedRef.current) {
      debugLogger.log('Processing template selection:', selectedTemplateId);
      handleTemplateSelect(selectedTemplateId);
      sessionStorage.removeItem('selectedTemplateId');
      templateSelectionProcessedRef.current = true;
    }
  }, [messageTemplates.length, handleTemplateSelect]);

  // Helper function to convert URL to base64
  const convertUrlToBase64 = async (url) => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      debugLogger.error('Failed to convert URL to base64:', error);
      throw new Error(`Failed to fetch media from URL: ${url}`);
    }
  };

  // Helper function to prepare media data for WhatsApp
  const prepareMediaForWhatsApp = async (media) => {
    if (!media) return null;
    if (media.data && media.data.startsWith('data:')) {
      return media;
    }

    if (media.data && media.data.startsWith('http')) {
      const base64Data = await convertUrlToBase64(media.data);
      return {
        ...media,
        data: base64Data,
        isConverted: true
      };
    }

    throw new Error('Invalid media data: cannot prepare for WhatsApp');
  };

  // Helper function to send WhatsApp message (from original)
  // `beforeRequest` is called directly before WhatsApp gets the message.
  const sendWhatsAppMessage = async (contactOrContactId, message, type = 'text', media = null, listConfig = null, eventConfig = null, beforeRequest = async () => {}) => {
    try {
      const session = captureBulkSession();
      session.assertCurrent();
      // Handle both contact object and contactId string
      let contact;
      let contactId;

      if (typeof contactOrContactId === 'string') {
        // Passed contactId (CSV case)
        contactId = contactOrContactId;
        contact = getContactById(contactId);
      } else {
        // Passed contact object (regular messaging case)
        contact = contactOrContactId;
        contactId = contact.id;
      }

      // A number of a file may have been added only now.
      const other = otherContact(contactId, contactMap.has(contactId) || !contact ? contacts : [...contacts, contact]);
      contact = withDetailsOf(contact, other);

      const request = async (action, payload) => {
        const live = await contactService.get(contactId);
        const liveOther = other && await contactService.get(other.id);
        session.assertCurrent();
        if (!live || [live, liveOther].some(each => each && getRecipientSafetyFlags(each).isHardBlocked)) throw shownError(t('csvBlockedRecipient'));
        await beforeRequest();
        return whatsappService.request(action, payload);
      };

      // Placeholder replacement function
      // const replacePlaceholders = (text, contact) => {
      //   if (!text || !contact) return text;
      //   return text
      //     .replace(/{name}/g, contact.contactInfo?.name || contact.contactInfo?.formattedName || contact.contactInfo?.phone || '')
      //     .replace(/{phone}/g, contact.contactInfo?.phone || '')
      //     .replace(/{email}/g, contact.contactInfo?.email || '')
      //     .replace(/{date}/g, new Date().toLocaleDateString())
      //     .replace(/{time}/g, new Date().toLocaleTimeString());
      // };

      if (type === 'list' && listConfig) {
        // Send list message using SEND_LIST_MESSAGE
        const listOptions = {
          buttonText: listConfig.buttonText,
          description: replacePlaceholders(listConfig.description, contact),
          title: replacePlaceholders(listConfig.title, contact),
          footer: replacePlaceholders(listConfig.footer, contact),
          sections: listConfig.sections.map(section => ({
            title: replacePlaceholders(section.title, contact),
            rows: section.rows.map(row => ({
              rowId: row.rowId,
              title: replacePlaceholders(row.title, contact),
              description: replacePlaceholders(row.description, contact)
            }))
          }))
        };

        const result = await request('SEND_LIST_MESSAGE', {
          contactId: contactId,
          listConfig: listOptions
        });

        if (!result) {
          throw notSent(`Failed to send list message to ${contact?.contactInfo?.name || contactId}`);
        }
        return result;
      } else if (type === 'event' && eventConfig) {
        // Send event message using SEND_EVENT_MESSAGE
        const eventOptions = {
          name: replacePlaceholders(eventConfig.name, contact),
          description: replacePlaceholders(eventConfig.description, contact),
          startTime: eventConfig.startTime ? Math.floor(new Date(eventConfig.startTime).getTime() / 1000) : undefined,
          endTime: eventConfig.endTime ? Math.floor(new Date(eventConfig.endTime).getTime() / 1000) : undefined
        };

        // Add location if provided
        if (eventConfig.location && (eventConfig.location.name || (eventConfig.location.degreesLatitude && eventConfig.location.degreesLongitude))) {
          eventOptions.location = {
            degreesLatitude: eventConfig.location.degreesLatitude ? parseFloat(eventConfig.location.degreesLatitude) : undefined,
            degreesLongitude: eventConfig.location.degreesLongitude ? parseFloat(eventConfig.location.degreesLongitude) : undefined,
            name: eventConfig.location.name ? replacePlaceholders(eventConfig.location.name, contact) : undefined
          };
        }

        // Add callType if provided
        if (eventConfig.callType) {
          eventOptions.callType = eventConfig.callType;
        }

        const result = await request('SEND_EVENT_MESSAGE', {
          contactId: contactId,
          options: eventOptions
        });

        if (!result) {
          throw notSent(`Failed to send event message to ${contact?.contactInfo?.name || contactId}`);
        }
        return result;
      } else if (type === 'media' && media) {
        // Prepare media data for WhatsApp (convert URLs to base64 if needed)
        const preparedMedia = await prepareMediaForWhatsApp(media);

        // Handle caption variations
        let captionText = message;
        if (preparedMedia.caption) {
          if (typeof preparedMedia.caption === 'string') {
            // Legacy format: caption is a string
            captionText = preparedMedia.caption;
          } else if (typeof preparedMedia.caption === 'object') {
            if (preparedMedia.caption.type === 'single') {
              // Single mode: extract value from array or use directly
              const captionValue = preparedMedia.caption.value;
              if (Array.isArray(captionValue)) {
                // Value is array format: [["text", "", ""]]
                captionText = captionValue[0]?.[0] || '';
              } else {
                // Value is direct string
                captionText = captionValue || '';
              }
            } else if (preparedMedia.caption.type === 'random') {
              // Random mode: select random variation
              const variations = preparedMedia.caption.value || [];
              const randomIndex = Math.floor(Math.random() * variations.length);
              captionText = variations[randomIndex] || '';
            }
          }
        }

        // Send file message using SEND_FILE_MESSAGE
        const result = await request('SEND_FILE_MESSAGE', {
          contactId: contactId,
          file: preparedMedia,
          caption: replacePlaceholders(captionText, contact)
        });

        if (!result) {
          throw notSent(`Failed to send file message to ${contact?.contactInfo?.name || contactId}`);
        }
        return result;
      } else {
        // Send text message
        const result = await request('SEND_MESSAGE', {
          contactId: contactId,
          message: replacePlaceholders(message, contact)
        });

        if (!result) {
          throw notSent(`Failed to send text message to ${contact?.contactInfo?.name || contactId}`);
        }
        return result;
      }
    } catch (error) {
      debugLogger.error(`Failed to send message:`, error);
      throw error;
    }
  };

  // CSV operations hook
  const csvOpsHook = useCsvOperations(contacts, groups, selectedContacts, setSelectedContacts, setContacts, activeTab, showAlert, showConfirm, showToast, t, sendWhatsAppMessage, async () => {
    // Callback function to refresh campaign statistics and history after CSV completion
    await loadCampaigns();

    // Clear selected contacts and message editor after CSV completion
    setSelectedContactsState(new Set());
    resetComposer();

    // Re-run paused campaign detection logic to ensure statistics are updated
    const campaignsData = await campaignService.getCampaigns();
    const pausedCampaigns = campaignsData.filter(c => c.status === 'paused');

    // If there are paused campaigns, update the UI with the latest one
    if (pausedCampaigns.length > 0) {
      const latestPaused = pausedCampaigns.sort((a, b) =>
        new Date(b.pausedAt || b.createdAt) - new Date(a.pausedAt || a.createdAt)
      )[0];
      setPausedCampaign(latestPaused);
    } else {
      setPausedCampaign(null);
    }
  }, {
    messageContent,
    messageType,
    randomTexts: isRandomTextMode ? randomTexts : null,
    messageMedia,
    listConfig,
    eventConfig
  });
  const {
    csvInputRef,
    phoneInputText,
    isProcessingPhones,
    csvData,
    showCsvConfirm,
    csvSending,
    csvSendProgress,
    setPhoneInputText,
    processPhoneNumbers,
    handleCsvUpload,
    confirmCsvSend,
    cancelCsvSend
  } = csvOpsHook;

  // Helper function to upload media files and return URLs (using public utility)
  const uploadMediaFiles = async (mediaArray) => {
    if (!mediaArray || mediaArray.length === 0) return [];
    // Without cloud media, or with Cloud Sync turned off, a send uses the local copies (data URLs) as they are.
    if (!uploadsBulkMedia() || !(await mayUploadFiles())) return mediaArray;

    // Filter only media that needs uploading (base64 data)
    const mediaToUpload = mediaArray
      .map((media, index) => ({ media, index }))
      .filter(({ media }) =>
        !media?.isUploaded && media.data && media.data.startsWith('data:')
      );

    if (mediaToUpload.length === 0) {
      // No media needs uploading, return original array
      return mediaArray;
    }

    try {
      // The files are listed in the media library, where the user can delete them.
      for (let i = 0; i < mediaToUpload.length; i++) {
        const { media, index } = mediaToUpload[i];
        const [{ file: uploadedFile }] = await uploadAndStoreMedia([media]);

        mediaArray[index] = {
          ...mediaArray[index],
          data: uploadedFile.url,
          isUploaded: true,
          id: uploadedFile.id,
          checksum: uploadedFile.checksum || mediaArray[index]?.checksum,
          mimeType: uploadedFile.mimeType || mediaArray[index]?.mimeType || mediaArray[index]?.type
        };
      }
      return mediaArray;
    } catch (error) {
      debugLogger.error('Failed to upload media files:', error);
      // Return original media array if upload fails
      return mediaArray;
    }
  };

  // Main sending function (refactored to use SendCampaignMessage service)
  // guestChargedOn: the day this send was counted against the daily allowance (stored on the
  // campaign so a same-day resume is not counted again).
  const sendMessagesMain = async (resumeMode = false, resumeCampaignId = null, admittedRecipients = null, guestChargedOn = undefined, session = captureBulkSession()) => {
    let campaignId;
    let uploadedMedia = []; // Will be populated with uploaded media URLs
    let existingCampaign = null;// SendCampaignMessage instance
    let run;

    try {
      // Load existing campaign first if in resume mode
      session.assertCurrent();
      if (resumeMode && resumeCampaignId) {
        existingCampaign = await campaignService.get(resumeCampaignId);
        session.assertCurrent();
        if (!existingCampaign || existingCampaign.status !== 'paused' ||
            !admittedRecipients?.length || existingCampaign.contactIds?.length !== admittedRecipients.length ||
            admittedRecipients.some((id, index) => existingCampaign.contactIds[index] !== id)) {
          showToast({
            title: t('error'),
            message: t('pausedCampaignNotFound'),
            type: 'error'
          });
          return;
        }

        if (cannotResumeCsv(existingCampaign)) {
          showToast({ type: 'warning', message: t('csvRecoveryBlocked') });
          return;
        }
        if (lacksFiles(existingCampaign)) {
          showToast({ type: 'warning', message: t('campaignFilesElsewhere') });
          return;
        }
        campaignId = resumeCampaignId;

        // Update campaign status to running
        run = new CampaignRun(campaignId, session);
        existingCampaign = await run.claim(row => row.status === 'paused' ? { resumedAt: new Date(), failureReason: '' } : null);
        if (!existingCampaign) {
          showToast({ title: t('error'), message: t('pausedCampaignNotFound'), type: 'error' });
          return;
        }
        setPausedCampaign(existingCampaign);
      } else {
        // Validate based on message type
        const isTextMode = messageType === 'text';
        const isListMode = messageType === 'list';
        const isEventMode = messageType === 'event';
        const isCurrentRandomTextMode = isRandomTextMode;
        let hasValidMessage = false;

        if (selectedContacts.size === 0) {
          showToast({
            title: t('warning'),
            message: t('noContactsSelected'),
            type: 'warning'
          });
          return;
        }

        // Validate message content based on type
        hasValidMessage =
          (messageType === 'text' && (
            isCurrentRandomTextMode
              ? randomTexts.some(text => text.trim())
              : messageContent.trim()
          )) ||
          (messageType === 'list' && listConfig?.buttonText && listConfig?.description) ||
          (messageType === 'event' && eventConfig?.name && eventConfig?.description);

        if (!hasValidMessage && messageMedia.length === 0) {
          showToast({
            title: t('warning'),
            message: t('noMessageContent'),
            type: 'warning'
          });
          return;
        }

        const validRandomTexts = randomTexts.filter(text => text.trim());

        // Fresh start mode - create campaign
        const savedMessageContent = messageType === 'event'
          ? JSON.stringify({ ...eventConfig, messageType: 'event' })
          : (messageType === 'list'
            ? JSON.stringify({ ...listConfig, messageType: 'list' })
            : (isRandomTextMode
              ? (validRandomTexts.length > 0 ? JSON.stringify(validRandomTexts) : '')
              : messageContent));

        // Upload media files before creating campaign
        if (messageMedia.length > 0) {
          uploadedMedia = await uploadMediaFiles(messageMedia);
        }

        session.assertCurrent();
        let contactResults = {};
        selectedContacts.forEach(contactId => {
          const contactKey = convertContactIdToKey(contactId);
          contactResults[contactKey] = [];
          if (savedMessageContent) {
            contactResults[contactKey].push({
              status: 'pending',
              error: null,
              sentAt: null,
              mediaIndex: -1,
              messageId: null
            });
          }

          if (messageMedia.length > 0) {
            for (let mm = 0; mm < messageMedia.length; mm++) {
              contactResults[contactKey].push({
                status: 'pending',
                error: null,
                sentAt: null,
                mediaIndex: mm,
                messageId: null
              });
            }
          }
        });



        if (isScheduled) {
          if (!scheduledDateTime) {
            showToast({
              type: 'warning',
              message: t('selectDateTimeForScheduled')
            });
            return;
          }

          const scheduledTime = new Date(scheduledDateTime);
          if (scheduledTime <= new Date()) {
            showToast({
              type: 'warning',
              message: t('scheduledTimeMustBeFuture')
            });
            return;
          }

          // Schedule the message using the hook
          await scheduleMessage(
            {
              name: campaignName || t('campaignDefaultName', { date: formatDate(new Date()) }),
              messageId: selectedTemplate,
              contactIds: Array.from(selectedContacts),
              messageContent: savedMessageContent,
              messageMedia: uploadedMedia,
              messageType: null,
              listConfig: null,
              messageDelay: messageDelay,
              contactResults: contactResults
            }
          );
          setSelectedContactsState(new Set());
          resetComposer();
          return;
        }

        // Create campaign record
        const created = await CampaignRun.create({
          ...(guestChargedOn ? { guestChargedOn } : {}),
          name: campaignName || t('campaignDefaultName', { date: formatDate(new Date()) }),
          messageId: selectedTemplate,
          contactIds: Array.from(selectedContacts),
          messageContent: savedMessageContent,
          messageMedia: uploadedMedia,
          messageType: null,
          listConfig: null,
          messageDelay: messageDelay,
          contactResults: contactResults
        }, session);
        run = created.run;
        campaignId = created.campaign.id;
        existingCampaign = created.campaign;
      }

      session.assertCurrent();
      // Initialize SendCampaignMessage service with progress callback
      senderRef.current = createSendCampaignMessage(
        existingCampaign,
        messageDelay,
        async (status) => {
          // Update progress in real-time
          setSendingProgress({
            sent: status.sentCount,
            total: status.total,
            success: status.successCount,
            failed: status.errorCount
          });
          const result = status.campaign;

          // Only remove sent contacts from selection on terminal states (paused/completed/failed)
          // to avoid O(N) traversal of contactResults on every message callback
          if (
            (result.status === 'paused' || result.status === 'completed' || result.status === 'failed') &&
            result.contactResults && selectedContacts.size > 0
          ) {
            const sentContacts = new Set();
            Object.entries(result.contactResults).forEach(([contactId, messageResults]) => {
              if (Array.isArray(messageResults)) {
                // Check if any message for this contact was successfully sent
                const wasSent = messageResults.some(msgResult =>
                  msgResult.status === 'success' || msgResult.status === 'failed'
                );
                if (wasSent) {
                  sentContacts.add(contactId);
                }
              }
            });

            // Remove sent contacts from selection
            if (sentContacts.size > 0) {
              setSelectedContacts(prev => {
                const newSelection = new Set(prev);
                sentContacts.forEach(id => newSelection.delete(id));
                return newSelection;
              });
            }
          }

          switch (result.status) {
            case 'running':
              setIsSending(true);
              if (pausedCampaign) {
                setPausedCampaign(result);
              }
              break;
            case 'paused':
              setIsPaused(true);
              setCanResume(true);
              setPausedCampaign(result);
              setIsSending(false);
              const status = senderRef.current.getSendStatus();
              showToast({
                title: t('sendingPaused'),
                message: PAUSE_TEXTS[result.failureReason]
                  ? t(PAUSE_TEXTS[result.failureReason])
                  : t('campaignPausedSummary', { sent: status.sentCount, failed: status.errorCount }),
                type: PAUSE_TEXTS[result.failureReason] ? 'warning' : 'info'
              });
              break;
            case 'completed':
              setIsSending(false);
              const finalStatus = senderRef.current.getSendStatus();
              const unconfirmed = countUnconfirmed(result);
              const summary = t('campaignCompletedMessage', {
                sentCount: finalStatus.successCount,
                errorCount: finalStatus.errorCount - unconfirmed
              });
              showToast({
                title: t('campaignCompleted'),
                // Somebody who reads only "failed" may send it to these people again.
                message: unconfirmed ? `${summary} ${t('campaignUnconfirmed', { count: unconfirmed })}` : summary,
                type: unconfirmed ? 'warning' : 'success'
              });
              senderRef.current = null;

              // Clear selected contacts and message content after sending completes
              setSelectedContactsState(new Set());
              resetComposer();

              // Reload campaigns to update history
              await loadCampaigns();

              await checkAndShowNextPausedCampaign();
              break;
            case 'failed':
              setIsSending(false);
              showToast({
                ...campaignFailure(result.failureReason, t),
                type: 'error'
              });

              // Clear sender reference on failure
              senderRef.current = null;
              await checkAndShowNextPausedCampaign();
              break;
            case 'cancelled':
              setIsSending(false);
              senderRef.current = null;
              await checkAndShowNextPausedCampaign();
              break;
          }

        },
        session,
        run
      );

      // Set initial progress using the service's calculated status
      const initialStatus = senderRef.current.getSendStatus();
      setSendingProgress({
        sent: initialStatus.sentCount,
        total: initialStatus.total,
        success: initialStatus.successCount,
        failed: initialStatus.errorCount
      });
      // Set sending state
      setIsSending(true);
      setIsPaused(false);


      // Use SendCampaignMessage service to handle all message sending
      const processMessages = async () => {
        try {
          // Process all messages using the SendCampaignMessage service
          await senderRef.current.process();
        } catch (error) {
          if (!session.current()) {
            setIsSending(false);
            senderRef.current = null;
            showToast({ title: t('warning'), message: t('bulkSessionChanged'), type: 'warning' });
            return;
          }
          debugLogger.error('Message sending failed:', error);
          setIsSending(false);
          showToast({
            ...campaignFailure(error.message, t),
            type: 'error'
          });
          throw error;
        }
      };

      return processMessages();
    } catch (error) {
      debugLogger.error('Campaign error:', error);
      run?.end();
      setIsSending(false);

      if (!session.current()) {
        showToast({ title: t('warning'), message: t('bulkSessionChanged'), type: 'warning' });
        return;
      }
      if (campaignId) {
        // Update campaign with error status
        await campaignService.updateCampaign(campaignId, {
          status: 'failed',
          failedAt: new Date(),
          failureReason: error.message
        });
        setPausedCampaign(null);
      }

      showToast({
        ...campaignFailure(error.message, t),
        type: 'error'
      });
    }
  };

  const checkMessageContentVaild = () => {
    if (isSending) {
      return false;
    }
    if (selectedContacts.size === 0) {
      showToast({
        type: 'warning',
        message: t('noContactsSelected')
      });
      return false;
    }
    const hasMedia = messageMedia.length > 0;
    if (messageType === 'text') {
      if (isRandomTextMode) {
        const hasRandomText = randomTexts.some(text => text.trim());
        if (!hasRandomText && !hasMedia) {
          showToast({
            type: 'warning',
            message: t('pleaseEnterTextFirst')
          });
          return false;
        }
      } else if (!messageContent.trim() && !hasMedia) {
        showToast({
          type: 'warning',
          message: t('noMessageContent')
        });
        return false;
      }
    }

    if (messageType === 'list') {
      if (!hasMedia && (!listConfig.buttonText?.trim() || !listConfig.description?.trim())) {
        showToast({
          type: 'warning',
          message: t('listMessageConfigRequired')
        });
        return false;
      }

      const hasValidRow = (listConfig.sections || []).some(section =>
        (section.rows || []).some(row => row.title?.trim())
      );

      if (!hasValidRow) {
        showToast({
          type: 'warning',
          message: t('listMessageConfigRequired')
        });
        return false;
      }
    }

    if (messageType === 'event') {
      const hasRequiredFields =
        eventConfig.name?.trim() &&
        eventConfig.description?.trim() &&
        eventConfig.startTime;

      if (!hasMedia && !hasRequiredFields) {
        showToast({
          type: 'warning',
          message: t('eventMessageConfigRequired')
        });
        return false;
      }
    }
    return true;
  }

  // What would be sent now. A click that has waited compares it with what it was made for.
  const draft = [
    selectedContactsState, messageType, messageContent, messageMedia, isRandomTextMode, randomTexts, listConfig, eventConfig,
    selectedTemplate, campaignName, isScheduled, scheduledDateTime, messageDelay,
  ];
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

  // Handler for sending messages (from original validation logic)
  const handleSendClick = async ({ confirmedRecipientRisk = false } = {}) => {
    if (!canSendBulkMessage) {
      showToast({ type: 'error', message: t('noPermissionTitle') });
      return;
    }
    if (!checkMessageContentVaild()) {
      return;
    }
    const session = captureBulkSession();
    const safetyBlock = shouldBlockBulkSend(recipientSafetySummary);
    if (safetyBlock?.reason === 'hard-blocked') {
      showToast({
        type: 'warning',
        message: t('recipientSafetyHardBlocked', {
          blocked: recipientSafetySummary.blockedCount,
          spam: recipientSafetySummary.spamCount,
        })
      });
      return;
    }
    if (checkingGroupsRef.current) return; // a click before is still waiting for WhatsApp
    const closedIn = groupsHere => Array.from(selectedContacts).filter(id => groupsHere.has(id));
    let closed = closedIn(closedGroups);
    if (closed.length > 0) {
      checkingGroupsRef.current = true;
      closed = closedIn(await readClosedGroups() ?? closedGroups);
      checkingGroupsRef.current = false;
      if (draft.some((part, index) => part !== latestDraft.current[index])) {
        showToast({ type: 'warning', message: t('gpChangedMeanwhile') });
        return;
      }
    }
    if (closed.length > 0) {
      const names = closed.slice(0, 3).map(id => GetDisplayNameFromContact(contactMap.get(id)?.contactInfo, id)).join(', ');
      showToast({ type: 'warning', message: t('gpClosedRecipients', { names: names + (closed.length > 3 ? ' …' : '') }) });
      return;
    }
    if (safetyBlock?.reason === 'too-many-high-risk') {
      showToast({
        type: 'warning',
        message: t('recipientSafetyTooManyHighRisk', {
          count: recipientSafetySummary.highRiskCount,
          limit: safetyBlock.limit
        })
      });
      return;
    }
    // Guests and Free workspaces have a limit per send and per day (contract §4.1.2).
    if (!allowBulkRecipients({ tier: currentBulkTier(), recipientCount: selectedContacts.size })) {
      return;
    }
    if (recipientSafetySummary.highRiskCount > 0 && !confirmedRecipientRisk) {
      const confirmed = await showConfirm({
        title: t('recipientSafetyReviewTitle'),
        message: t('recipientSafetyConfirmMessage', {
          highRisk: recipientSafetySummary.highRiskCount,
          manual: recipientSafetySummary.manualCount,
          nonContact: recipientSafetySummary.nonContactCount,
          noChat: recipientSafetySummary.noChatCount
        }),
        type: 'warning',
        confirmText: t('continueSending'),
        cancelText: t('cancel')
      });
      if (!confirmed) return;
    }
    if (!session.current()) {
      showToast({ type: 'warning', message: t('bulkSessionChanged') });
      return;
    }
    // An immediate send is charged now; a scheduled one when it becomes due.
    let guestChargedOn;
    if (!isScheduled) {
      const admission = admitBulkDispatch({ tier: currentBulkTier(), recipientCount: selectedContacts.size });
      if (!admission.allowed) return;
      guestChargedOn = admission.chargedOn;
    }
    // Send immediately with the complete sending logic
    await sendMessagesMain(false, null, null, guestChargedOn, session);
  };

  const handlePauseClick = async () => {
    if (isSending && senderRef.current) {
      const pauseResult = await senderRef.current.pause();
      debugLogger.log('Pause result:', pauseResult);
      // It was deleted or has just ended, and the page shows that already.
      if (pauseResult.status !== 'paused') return;
      handlePause();
      setPausedCampaign(pauseResult);
      setCanResume(true);
      setIsSending(false);
      showToast({
        title: t('info'),
        message: t('campaignPaused', { sentCount: pauseResult.successCount + pauseResult.failedCount, errorCount: pauseResult.failedCount }),
        type: 'info'
      });
      // Scroll the left panel to the top
      const leftDisplayArea = document.querySelector('#bulk-message-container');
      if (leftDisplayArea) {
        leftDisplayArea.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };


  const handleResumeClick = async () => {
    if (!pausedCampaign || isSending || resumeInProgressRef.current) return;
    if (!canSendBulkMessage) {
      showToast({ type: 'error', message: t('noPermissionTitle') });
      return;
    }

    resumeInProgressRef.current = true;
    setResuming(true);
    try {
      await resumePausedCampaign();
    } finally {
      resumeInProgressRef.current = false;
      setResuming(false);
    }
  };

  const resumePausedCampaign = async () => {
    if (isOffline()) {
      showToast({ type: 'warning', message: t('campaignOffline') });
      return;
    }
    const session = captureBulkSession();
    // Check the campaign as it is now (sync or another panel may have changed it), not the card.
    let current, isElsewhere;
    try {
      ({ campaign: current, isElsewhere } = await latestPausedCampaign(pausedCampaign.id));
    } catch (error) {
      debugLogger.warn('The campaign waits until the cloud answers:', error);
      showToast({ type: 'warning', message: t(session.current() ? 'campaignCloudUnavailable' : 'bulkSessionChanged') });
      return;
    }
    if (!session.current()) {
      showToast({ type: 'warning', message: t('bulkSessionChanged') });
      return;
    }
    if (isElsewhere) {
      showToast({ type: 'warning', message: t('campaignSentElsewhere') });
      setPausedCampaign(current);
      return;
    }
    if (!current || current.status !== 'paused') {
      // The card disappears, so say why.
      showToast({
        type: 'info',
        message: t(!current ? 'campaignDeletedStopped' : ENDED_ELSEWHERE[current.status] ?? 'campaignFinishedElsewhere'),
      });
      await checkAndShowNextPausedCampaign();
      return;
    }
    if (cannotResumeCsv(current)) {
      showToast({ type: 'warning', message: t('csvRecoveryBlocked') });
      return;
    }
    if (lacksFiles(current)) {
      showToast({ type: 'warning', message: t('campaignFilesElsewhere') });
      return;
    }
    // A campaign already charged today may be resumed; any other campaign (paused while there was
    // no limit) is charged now.
    const admission = admitBulkDispatch({
      tier: currentBulkTier(),
      recipientCount: current.contactIds?.length || 0,
      chargedOn: current.guestChargedOn,
    });
    if (!admission.allowed) {
      setPausedCampaign(current);
      return;
    }
    if (admission.charged || current.failureReason === GUEST_LIMIT_REASON) {
      // Best effort: if this cannot be saved, a later resume is counted again (never fewer).
      await campaignService.updateCampaign(pausedCampaign.id, {
        ...(admission.charged ? { guestChargedOn: admission.chargedOn } : {}),
        ...(current.failureReason === GUEST_LIMIT_REASON ? { failureReason: '' } : {}),
      }).catch((error) => {
        debugLogger.warn('BulkMessage: could not update the resumed campaign:', error);
      });
    }

    try {
      session.assertCurrent();
      // Use sendMessagesMain for resume functionality
      setIsPaused(false);
      if (senderRef.current) {
        // Resume existing sender instance
        // senderRef.current.resume();
        // setIsSending(true);
        senderRef.current = null;
      }
      // Create new sender instance for resume
      await sendMessagesMain(true, current.id, current.contactIds, undefined, session);


      // After completion, check for next paused campaigns (excluding the current one)
      //await checkAndShowNextPausedCampaign(pausedCampaign.id);
    } catch (error) {
      debugLogger.error('Failed to resume campaign:', error);
      showToast({
        title: t('error'),
        message: t('failedToResumeCampaign'),
        type: 'error'
      });
    }
  };

  // Function to check for and show next paused campaign
  const checkAndShowNextPausedCampaign = async (excludeCampaignId = null) => {
    try {
      const campaignsData = await campaignService.getCampaigns();
      const pausedCampaigns = campaignsData.filter(c => c.status === 'paused');

      // Exclude the specified campaign (usually the one that just completed or was cancelled)
      const availableCampaigns = pausedCampaigns.filter(c => c.id !== excludeCampaignId);

      if (availableCampaigns.length > 0) {
        // Sort by pausedAt date (latest first) to show the most recently paused
        const nextPaused = availableCampaigns.sort((a, b) =>
          new Date(b.pausedAt || b.createdAt) - new Date(a.pausedAt || a.createdAt)
        )[0];

        // Set the next paused campaign as the current one
        setPausedCampaign(nextPaused);

        showAlert({
          title: t('info'),
          message: t('nextPausedCampaignReady', {
            campaignName: nextPaused.name,
            campaignId: nextPaused.id
          }),
          type: 'info'
        });
      } else {
        // No more paused campaigns
        setPausedCampaign(null);
      }
    } catch (error) {
      debugLogger.error('Failed to check for next paused campaigns:', error);
      setPausedCampaign(null);
    }
  };

  // Handle view campaign details - show campaign modal
  const handleViewCampaignDetails = useCallback((campaignId) => {
    try {
      // Find the campaign from campaigns state - we need to load campaigns first
      const loadAndShowCampaign = async () => {
        const campaignsData = await campaignService.getCampaigns();
        const campaign = campaignsData.find(c => c.id === campaignId);
        if (campaign) {
          setSelectedCampaignForModal(campaign);
        }
      };

      loadAndShowCampaign();
    } catch (error) {
      debugLogger.error('Failed to show campaign details:', error);
      showAlert({
        title: t('error'),
        message: t('failedToLoadCampaign'),
        type: 'error'
      });
    }
  }, [showAlert, t]);

  const handleCancelPausedCampaign = async () => {
    if (!pausedCampaign) return;

    // Ask for confirmation
    const confirmed = await showConfirm({
      title: t('confirmCancelPausedCampaign'),
      message: t('confirmCancelPausedCampaignMessage'),
      type: 'warning',
      confirmText: t('cancel'),
      cancelText: t('keepCampaign')
    });

    if (!confirmed) return;

    try {
      await campaignService.updateCampaign(pausedCampaign.id, {
        status: 'cancelled'
      });

      showToast({
        title: t('success'),
        message: t('pausedCampaignCancelled'),
        type: 'success'
      });

      // Reset pause state
      setCanResume(false);
      setPausedCampaign(null);
      setIsPaused(false);
      setResumeFromIndex(0);
      pauseRequestRef.current = false;

      // Reload campaigns to reflect the change
      await loadCampaigns();

      // Check for next paused campaigns (excluding the cancelled one)
      await checkAndShowNextPausedCampaign(pausedCampaign.id);
    } catch (error) {
      debugLogger.error('Failed to cancel paused campaign:', error);
      showAlert({
        title: t('error'),
        message: t('failedToCancelCampaign'),
        type: 'error'
      });
    }
  };

  const handleCancelScheduledCampaign = async (campaignId) => {
    try {
      await campaignService.update(campaignId, { status: 'cancelled' });
      await loadCampaigns(); // Refresh the campaigns list
      showToast({
        title: t('success'),
        message: t('campaignCancelled') || 'Campaign cancelled successfully',
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to cancel campaign:', error);
      showToast({
        title: t('error'),
        message: t('failedToCancelCampaign') || 'Failed to cancel campaign',
        type: 'error'
      });
    }
  };

  const handlePreview = () => {
    // Get first selected contact or first contact for preview
    const contactId = selectedContacts.size > 0
      ? Array.from(selectedContacts)[0]
      : filteredContacts.length > 0
        ? filteredContacts[0].id
        : contacts.length > 0
          ? contacts[0].id
          : null;

    if (!contactId) {
      showAlert({
        title: t('info'),
        message: t('noContactsForPreview'),
        type: 'info'
      });
      return;
    }

    const contact = getContactById(contactId);
    if (!contact) return;

    // Replace placeholders
    const preview = replacePlaceholders(messageContent, withDetailsOf(contact, otherContact(contactId, contacts)));

    setPreviewMessage(preview);
    setShowMessagePreview(true);
  };

  // While sending, stay on the review step; once nobody is selected (a send finished
  // or was scheduled), start over from the recipients step.
  useEffect(() => {
    if (isSending) setStep(3);
    else if (selectedContacts.size === 0) setStep(1);
  }, [isSending, selectedContacts.size]);

  const messageSummary = useMemo(
    () => summarizeMessage({ messageType, messageContent, isRandomTextMode, randomTexts, messageMedia }),
    [messageType, messageContent, isRandomTextMode, randomTexts, messageMedia]
  );
  const recipientCount = selectedContacts.size;

  const messageStepSub = (() => {
    if (messageSummary.isEmpty) return t('bsStep2Empty');
    const parts = [];
    if (messageSummary.type === 'list') parts.push(t('bsPartList'));
    else if (messageSummary.type === 'event') parts.push(t('bsPartEvent'));
    else if (messageSummary.text) parts.push(t('bsPartText'));
    if (messageSummary.mediaCount > 0) parts.push(t('bsPartMedia'));
    return parts.join(t('bsListSeparator'));
  })();

  const steps = [
    {
      title: t('bsStep1'),
      sub: recipientCount > 0 ? t(recipientCount === 1 ? 'bsOneRecipient' : 'bsPeople', { count: recipientCount }) : t('bsStep1Empty'),
      complete: recipientCount > 0,
    },
    { title: t('bsStep2'), sub: messageStepSub, complete: !messageSummary.isEmpty },
    {
      title: t('bsStep3'),
      sub: isScheduled && scheduledDateTime
        ? t('bsStep3Scheduled', { time: formatDateTime(scheduledDateTime, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) })
        : t('bsStep3Now'),
      complete: false,
    },
  ];

  if (loading) {
    return (
      <div className="flex-1 overflow-y-auto p-6">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-wa-green" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#FAF9FF] dark:bg-gray-900">
      {/* Outside the scrolling area, so the title and steps stay put when the step changes. */}
      <header className="shrink-0 space-y-2 px-3 pt-3 sm:px-4 sm:pt-4">
        <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('bsTitle')}</h1>
        <div className="max-sm:[&_button]:flex-col max-sm:[&_button]:gap-1 max-sm:[&_button]:p-1 max-sm:[&_button]:text-center max-sm:[&_.truncate]:whitespace-normal max-sm:[&_.truncate]:text-xs max-sm:[&_.truncate:last-child]:sr-only">
          <BulkSteps steps={steps} current={step} onSelect={setStep} label={t('bsStepsLabel')} />
        </div>
      </header>

      <div
        ref={stepBodyRef}
        id="bulk-message-container"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3 pt-2 sm:px-4 sm:pb-4"
      >
        {/* Resume paused campaign notification */}
        {pausedCampaign && (
          <div className="card shrink-0 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-700 rounded-lg relative">
            {/* Cancel button */}
            <button
              onClick={handleCancelPausedCampaign}
              className="absolute top-2 right-2 p-1 text-yellow-600 hover:text-yellow-800 dark:text-yellow-400 dark:hover:text-yellow-200 transition-colors"
              title={t('cancel')}
            >
              <X size={16} />
            </button>

            {/* Title Section - Single Row */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center">
                <Pause size={16} className="text-yellow-600 mr-2" />
                <span className="text-sm font-medium text-yellow-800 dark:text-yellow-200">
                  {t('pausedCampaignAvailable')}
                </span>
              </div>

              {/* View Details Button */}
              <button
                onClick={() => handleViewCampaignDetails(pausedCampaign.id)}
                className="flex items-center space-x-1 text-xs text-yellow-700 dark:text-yellow-300 hover:text-yellow-900 dark:hover:text-yellow-100 transition-colors"
                title={t('viewDetails')}
              >
                <Eye size={14} />
                <span>{t('viewDetails')}</span>
              </button>
            </div>

            {cannotResumeCsv(pausedCampaign) && (
              <p role="alert" className="mb-2 text-sm text-yellow-900 dark:text-yellow-100">{t('csvRecoveryBlocked')}</p>
            )}
            {PAUSE_TEXTS[pausedCampaign.failureReason] && (
              <p role="alert" className="mb-2 text-sm text-yellow-900 dark:text-yellow-100">{t(PAUSE_TEXTS[pausedCampaign.failureReason])}</p>
            )}
            {pausedCampaign.failureReason === GUEST_LIMIT_REASON && !cannotResumeCsv(pausedCampaign) && (
              <GuestQuotaPause campaign={pausedCampaign} t={t} />
            )}

            {/* Progress Section */}
            <CampaignProgressBar
              campaign={pausedCampaign}
              size="sm"
              className="mt-2"
              showStats={true}
            />

            {/* ID and Action Buttons */}
            <div className="flex items-center justify-between mt-2">
              <div className="font-mono text-xs text-yellow-700 dark:text-yellow-300">
                {t('campaignIdLabel')}: {pausedCampaign.id}
              </div>
              <div className="flex items-center space-x-2">
                {isSending && (
                  <button
                    onClick={handlePauseClick}
                    disabled={isPaused}
                    className="btn-secondary flex items-center text-sm"
                  >
                    <Pause size={14} className="mr-1" />
                    {isPaused ? t('pausing') : t('pause')}
                  </button>
                )}
                <button
                  onClick={handleResumeClick}
                  className="btn-primary flex items-center text-sm"
                  disabled={isSending || resuming || cannotResumeCsv(pausedCampaign)}
                >
                  <Play size={14} className="mr-1" />
                  {isSending ? t('sending') : t('resumeSending')}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <ContactSelectorOriginal
            picker={picker}
            selectedContacts={selectedContacts}
            setSelectedContacts={setSelectedContacts}
            savedTags={customTags}
            availableTags={availableTags}
            tagColors={tagColors}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            phoneInputText={phoneInputText}
            isProcessingPhones={isProcessingPhones}
            onPhoneInputChange={setPhoneInputText}
            onProcessPhones={processPhoneNumbers}
            onCsvUpload={handleCsvUpload}
            csvFileInputRef={csvInputRef}
          />
        )}

        {step === 2 && (
          <section className="card">
            <h2 className="mb-4 text-lg font-semibold text-gray-900 dark:text-gray-100">{t('bsStep2')}</h2>
            <TemplateSelector
              campaignName={campaignName}
              selectedTemplate={selectedTemplate}
              messageTemplates={messageTemplates}
              onCampaignNameChange={setCampaignName}
              onTemplateSelect={handleTemplateSelect}
            />
            <MessageEditor
              // Message state
              messageType={messageType}
              messageContent={messageContent}
              messageMedia={messageMedia}
              isRandomTextMode={isRandomTextMode}
              randomTexts={randomTexts}
              isGeneratingVariations={isGeneratingVariations}
              fileInputRef={fileInputRef}
              onMessageTypeChange={setMessageType}
              onMessageContentChange={setMessageContent}
              onRandomTextModeChange={handleRandomTextModeToggle}

              // List message
              listConfig={listConfig}
              onListConfigChange={updateListConfig}
              onListAddSection={addListSection}
              onListRemoveSection={removeListSection}
              onListUpdateSection={updateListSection}
              onListAddRow={addListRow}
              onListRemoveRow={removeListRow}
              onListUpdateRow={updateListRow}

              // Event message
              eventConfig={eventConfig}
              startTimeMode={startTimeMode}
              endTimeMode={endTimeMode}
              startTimeRelative={startTimeRelative}
              endTimeRelative={endTimeRelative}
              onEventConfigChange={updateEventConfig}
              onStartTimeModeChange={setStartTimeMode}
              onEndTimeModeChange={setEndTimeMode}
              onStartTimeRelativeChange={updateStartTimeRelative}
              onEndTimeRelativeChange={updateEndTimeRelative}

              // Event validation
              eventTimeError={eventTimeError}
              onValidateEventTimes={validateEventTimes}

              // Random text
              onAddRandomText={addRandomText}
              onRemoveRandomText={removeRandomText}
              onUpdateRandomText={updateRandomText}
              onGenerateVariations={handleGenerateVariations}

              // Media
              onMediaUpload={handleMediaUpload}
              onRemoveMedia={removeMedia}
              onUpdateMediaCaption={updateMediaCaption}
              onToggleCaptionVariationMode={toggleCaptionVariationMode}
              onUpdateCaptionVariation={updateCaptionVariation}
              onAddCaptionVariation={addCaptionVariation}
              onRemoveCaptionVariation={removeCaptionVariation}
              onGenerateCaptionVariations={handleGenerateCaptionVariations}
              onLibraryMediaAdd={addMediaFromLibrary}

              // Preview
              onPreview={handlePreview}
              onImagePreview={openImagePreview}
              hasPlaceholders={hasPlaceholders}
              showImagePreview={showImagePreview}
              previewImageUrl={previewImageUrl}
              previewingMedia={previewingMedia}
              closeImagePreview={closeImagePreview}
            />
          </section>
        )}

        {step === 3 && (
          <ReviewStep
            recipientCount={recipientCount}
            tagNames={tagNames}
            campaignName={campaignName}
            message={messageSummary}
            messageDelay={messageDelay}
            onDelayChange={setMessageDelay}
            isScheduled={isScheduled}
            onScheduledChange={setIsScheduled}
            scheduledDateTime={scheduledDateTime}
            onScheduledDateTimeChange={setScheduledDateTime}
            recipientSafetySummary={recipientSafetySummary}
            onEditStep={setStep}
            disabled={isSending}
          />
        )}
      </div>

      <footer className="shrink-0 border-t border-gray-100 bg-white px-6 py-3 dark:border-gray-800 dark:bg-gray-800 max-sm:px-3">
        {isSending && <SendingProgress progress={sendingProgress} className="mb-3" />}
        <div className="flex items-center gap-3 max-sm:gap-1 max-sm:[&_button]:px-2">
          <p className="min-w-0 flex-1 truncate text-sm text-gray-600 dark:text-gray-300">
            {recipientCount > 0 ? t(recipientCount === 1 ? 'bsOneWillReceive' : 'bsWillReceive', { count: recipientCount }) : t('bsNoRecipients')}
          </p>
          {step > 1 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="h-10 flex-none rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              {t('bsBack')}
            </button>
          )}
          {step < 3 && !isSending ? (
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              disabled={step === 1 && recipientCount === 0}
              className="btn-primary h-10 flex-none whitespace-nowrap rounded-xl px-5 py-0 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('bsNext')}
            </button>
          ) : (
            <SendingControls
              variant="actions"
              isSending={isSending}
              sendingProgress={sendingProgress}
              isPaused={isPaused}
              canResume={false}
              selectedContactsCount={recipientCount}
              recipientSafetySummary={recipientSafetySummary}
              isScheduled={isScheduled}
              scheduledDateTime={scheduledDateTime}
              onScheduledChange={setIsScheduled}
              onScheduledDateTimeChange={setScheduledDateTime}
              messageDelay={messageDelay}
              onDelayChange={setMessageDelay}
              sendTestMessage={sendTestMessage}
              onTestMessageChange={setSendTestMessage}
              message={messageContent}
              messageType={messageType}
              mediaFile={messageMedia}
              mediaPreview={showImagePreview ? previewImageUrl : null}
              onSend={handleSendClick}
              onPause={handlePauseClick}
              onResume={handleResumeClick}
              canSend={canSendBulkMessage}
            />
          )}
        </div>
      </footer>

      {/* Message Preview Modal */}
      <MessagePreviewModal
        isOpen={showMessagePreview}
        onClose={() => setShowMessagePreview(false)}
        previewMessage={previewMessage}
        messageMedia={messageMedia}
        selectedContacts={selectedContacts}
        contacts={contacts}
        getContactById={getContactById}
      />

      {/* CSV Modals */}
      <CsvModals
        showCsvConfirm={showCsvConfirm}
        csvData={csvData}
        onCancel={cancelCsvSend}
        onConfirm={() => confirmCsvSend((recipientCount) => {
          if (!canSendBulkMessage) {
            showToast({ type: 'error', message: t('noPermissionTitle') });
            return { allowed: false, charged: false, reason: 'permission' };
          }
          return admitBulkDispatch({ tier: currentBulkTier(), recipientCount });
        })}
        csvSending={csvSending}
        csvSendProgress={csvSendProgress}
      />

      {/* Prompt Component */}
      <Prompt
        isOpen={promptState.isOpen}
        onClose={promptState.onCancel}
        onConfirm={promptState.onConfirm}
        onCancel={promptState.onCancel}
        title={promptState.title}
        message={promptState.message}
        type={promptState.type}
        confirmText={promptState.confirmText}
        cancelText={promptState.cancelText}
        placeholder={promptState.placeholder}
        defaultValue={promptState.defaultValue}
        inputType={promptState.inputType}
        required={promptState.required}
        maxLength={promptState.maxLength}
        validation={promptState.validation}
        variant={promptState.variant}
      />

      {/* Sending Recovery Dialog */}
      {/* {showRecoveryDialog && (
        <SendingRecoveryDialog
          onRecover={async (campaign) => {
            try {
              setPausedCampaignId(campaign.id);
              setCanResume(true);
              setShowRecoveryDialog(false);
              setRecoveringCampaign(null);

              showToast({
                title: t('campaignRecovered'),
                message: t('campaignReadyToResume', {
                  campaignName: campaign.name
                }),
                type: 'success'
              });
            } catch (error) {
              debugLogger.error('Failed to recover campaign:', error);
              showAlert({
                title: t('error'),
                message: t('failedToRecoverCampaign'),
                type: 'error'
              });
            }
          }}
          onDismiss={() => {
            setShowRecoveryDialog(false);
            setRecoveringCampaign(null);
            clearSendingState();
          }}
          t={t}
        />
      )} */}

      {/* Campaign Details Modal */}
      <CampaignModal
        isOpen={!!selectedCampaignForModal}
        onClose={() => setSelectedCampaignForModal(null)}
        campaign={selectedCampaignForModal}
        onCancelScheduledCampaign={handleCancelScheduledCampaign}
      />
    </div>
  );
};

export default BulkMessage;
