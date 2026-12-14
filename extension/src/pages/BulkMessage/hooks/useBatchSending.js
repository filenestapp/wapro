import { useState, useCallback, useRef } from 'react';
import { debugLogger } from '../../../utils/debug';
import whatsappService from '../../../services/whatsapp';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing batch message sending
 * Handles sending progress, pause/resume, and test messages
 */
export const useBatchSending = (showAlert, showConfirm, t) => {
  const [isSending, setIsSending] = useState(false);
  const [sendingProgress, setSendingProgress] = useState({
    total: 0,
    sent: 0,
    success: 0,
    failed: 0
  });
  const [isPaused, setIsPaused] = useState(false);
  const [canResume, setCanResume] = useState(false);
  const [pausedCampaign, setPausedCampaign] = useState(null);
  const [sendTestMessage, setSendTestMessage] = useState(false);
  const [messageDelay, setMessageDelay] = useState(10);

  const pauseRequested = useRef(false);
  const currentlySendingRef = useRef(null);

  const replacePlaceholders = useCallback((message, contact) => {
    if (!message || !contact) return message;

    let result = message;
    const replacements = {
      '{name}': contact.contactInfo?.name || contact.contactInfo?.formattedName || 'there',
      '{phone}': contact.contactInfo?.phone || '',
      '{email}': contact.customData?.email || '',
      '{linkId}': contact.customData?.linkId || '',
      '{birthday}': contact.customData?.birthday || ''
    };

    Object.entries(replacements).forEach(([placeholder, value]) => {
      result = result.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), value);
    });

    return result;
  }, []);

  // const sendSingleMessage = useCallback(async (contactId, messageData, contact) => {
  //   try {
  //     // Replace placeholders in message content
  //     if (messageData.message) {
  //       messageData.message = replacePlaceholders(messageData.message, contact);
  //     }

  //     // Send text message
  //     if (messageData.message) {
  //       await whatsappService.request('SEND_MESSAGE', {
  //         chatId: contactId,
  //         message: messageData.message
  //       });
  //     }

  //     // Send media files
  //     if (messageData.media && messageData.media.length > 0) {
  //       for (const media of messageData.media) {
  //         await whatsappService.request('SEND_MEDIA', {
  //           chatId: contactId,
  //           media: media.data,
  //           caption: replacePlaceholders(media.caption || '', contact),
  //           fileName: media.name
  //         });

  //         // Delay between media files
  //         await new Promise(resolve => setTimeout(resolve, 1000));
  //       }
  //     }

  //     // Send list message
  //     if (messageData.listMessage) {
  //       await whatsappService.request('SEND_LIST_MESSAGE', {
  //         chatId: contactId,
  //         ...messageData.listMessage
  //       });
  //     }

  //     // Send event message
  //     if (messageData.eventMessage) {
  //       await whatsappService.request('SEND_EVENT_MESSAGE', {
  //         chatId: contactId,
  //         ...messageData.eventMessage
  //       });
  //     }

  //     return { success: true };
  //   } catch (error) {
  //     debugLogger.error(`Failed to send to ${contactId}:`, error);
  //     return { success: false, error: error.message };
  //   }
  // }, [replacePlaceholders]);

  // const sendMessages = useCallback(async ({
  //   selectedContacts,
  //   messageContent,
  //   messageType,
  //   messageMedia,
  //   listConfig,
  //   eventConfig,
  //   randomTexts,
  //   isRandomTextMode,
  //   campaignName,
  //   getContactById,
  //   addCampaign
  // }) => {
  //   if (selectedContacts.size === 0) {
  //     showAlert({
  //       title: t('error'),
  //       message: t('noContactsSelected'),
  //       type: 'error'
  //     });
  //     return;
  //   }

  //   // Validate message content
  //   if (messageType === 'text' && !messageContent && messageMedia.length === 0 && !isRandomTextMode) {
  //     showAlert({
  //       title: t('error'),
  //       message: t('messageContentRequired'),
  //       type: 'error'
  //     });
  //     return;
  //   }

  //   if (messageType === 'list' && (!listConfig.buttonText || !listConfig.description)) {
  //     showAlert({
  //       title: t('error'),
  //       message: t('listMessageIncomplete'),
  //       type: 'error'
  //     });
  //     return;
  //   }

  //   if (messageType === 'event' && (!eventConfig.name || !eventConfig.description || !eventConfig.startTime)) {
  //     showAlert({
  //       title: t('error'),
  //       message: t('eventMessageIncomplete'),
  //       type: 'error'
  //     });
  //     return;
  //   }

  //   // Test message mode
  //   if (sendTestMessage) {
  //     const confirmed = await showConfirm({
  //       title: t('testMessage'),
  //       message: t('testMessageConfirm'),
  //       type: 'info',
  //       confirmText: t('sendTest'),
  //       cancelText: t('cancel')
  //     });

  //     if (!confirmed) return;

  //     try {
  //       const firstContactId = Array.from(selectedContacts)[0];
  //       const contact = getContactById(firstContactId);

  //       const messageData = {
  //         message: isRandomTextMode
  //           ? randomTexts[Math.floor(Math.random() * randomTexts.length)]
  //           : messageContent,
  //         media: messageMedia,
  //         listMessage: messageType === 'list' ? listConfig : null,
  //         eventMessage: messageType === 'event' ? eventConfig : null
  //       };

  //       const result = await sendSingleMessage(firstContactId, messageData, contact);

  //       if (result.success) {
  //         showAlert({
  //           title: t('success'),
  //           message: t('testMessageSent'),
  //           type: 'success'
  //         });
  //       } else {
  //         showAlert({
  //           title: t('error'),
  //           message: t('testMessageFailed'),
  //           type: 'error'
  //         });
  //       }
  //     } catch (error) {
  //       debugLogger.error('Test message failed:', error);
  //       showAlert({
  //         title: t('error'),
  //         message: t('testMessageFailed'),
  //         type: 'error'
  //       });
  //     }

  //     return;
  //   }

  //   // Create campaign
  //   const contactResultsMap = {};
  //   Array.from(selectedContacts).forEach(contactId => {
  //     contactResultsMap[contactId] = [{
  //       contactId,
  //       status: 'pending',
  //       error: null,
  //       sentAt: null,
  //       mediaIndex: 0
  //     }];
  //   });

  //   const campaign = await addCampaign({
  //     id: `2_campaign_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
  //     name: campaignName || `Campaign ${new Date().toLocaleString()}`,
  //     messageType,
  //     messageContent: isRandomTextMode ? null : messageContent,
  //     messageMedia,
  //     listConfig: messageType === 'list' ? listConfig : null,
  //     eventConfig: messageType === 'event' ? eventConfig : null,
  //     randomTexts: isRandomTextMode ? randomTexts : null,
  //     status: 'running',
  //     messageDelay,
  //     contactIds: Array.from(selectedContacts),
  //     contactResultsMap,
  //     successCount: 0,
  //     failedCount: 0,
  //     createdAt: new Date().toISOString(),
  //     updatedAt: new Date().toISOString(),
  //     version: 1
  //   });

  //   currentlySendingRef.current = campaign.id;
  //   setPausedCampaignId(campaign.id);
  //   setIsSending(true);
  //   setCanResume(false);
  //   pauseRequested.current = false;

  //   const contactIds = Array.from(selectedContacts);
  //   setSendingProgress({
  //     total: contactIds.length,
  //     sent: 0,
  //     success: 0,
  //     failed: 0
  //   });

  //   // Send messages
  //   for (let i = 0; i < contactIds.length; i++) {
  //     // Check if pause was requested
  //     if (pauseRequested.current) {
  //       setIsPaused(false);
  //       setIsSending(false);
  //       setCanResume(true);

  //       await campaignService.update(campaign.id, {
  //         status: 'paused',
  //         pausedAt: new Date().toISOString()
  //       });

  //       showAlert({
  //         title: t('info'),
  //         message: t('sendingPaused'),
  //         type: 'info'
  //       });

  //       return;
  //     }

  //     const contactId = contactIds[i];
  //     const contact = getContactById(contactId);

  //     // Prepare message data
  //     const messageData = {
  //       message: isRandomTextMode
  //         ? randomTexts[Math.floor(Math.random() * randomTexts.length)]
  //         : messageContent,
  //       media: messageMedia,
  //       listMessage: messageType === 'list' ? listConfig : null,
  //       eventMessage: messageType === 'event' ? eventConfig : null
  //     };

  //     // Send message
  //     const result = await sendSingleMessage(contactId, messageData, contact);

  //     // Update campaign contact result
  //     await campaignService.updateContactResult(
  //       campaign.id,
  //       contactId,
  //       {
  //         status: result.success ? 'sent' : 'failed',
  //         sentAt: result.success ? new Date().toISOString() : null,
  //         error: result.error || null
  //       }
  //     );

  //     // Update progress
  //     setSendingProgress(prev => ({
  //       ...prev,
  //       sent: prev.sent + 1,
  //       success: result.success ? prev.success + 1 : prev.success,
  //       failed: result.success ? prev.failed : prev.failed + 1
  //     }));

  //     // Delay before next message
  //     if (i < contactIds.length - 1) {
  //       await new Promise(resolve => setTimeout(resolve, messageDelay * 1000));
  //     }
  //   }

  //   // Complete campaign
  //   await campaignService.update(campaign.id, {
  //     status: 'completed',
  //     completedAt: new Date().toISOString()
  //   });

  //   setIsSending(false);
  //   setCanResume(false);
  //   currentlySendingRef.current = null;

  //   showAlert({
  //     title: t('success'),
  //     message: t('campaignCompleted'),
  //     type: 'success'
  //   });
  // }, [sendSingleMessage, sendTestMessage, messageDelay, showAlert, showConfirm, t]);

  const handlePause = useCallback(() => {
    pauseRequested.current = true;
    setIsPaused(true);
  }, []);

  // const handleResume = useCallback(async ({
  //   campaignId,
  //   selectedContacts,
  //   messageContent,
  //   messageType,
  //   messageMedia,
  //   listConfig,
  //   eventConfig,
  //   randomTexts,
  //   isRandomTextMode,
  //   getContactById
  // }) => {
  //   if (!campaignId) return;

  //   try {
  //     const campaign = await campaignService.get(campaignId);
  //     if (!campaign) {
  //       showAlert({
  //         title: t('error'),
  //         message: t('campaignNotFound'),
  //         type: 'error'
  //       });
  //       return;
  //     }

  //     // Get pending contacts from contactResults
  //     const contactResults = campaign.contactResults || [];

  //     // If no contactResults exist, this might be an old campaign format
  //     // Initialize contactResults from contactIds if needed
  //     let finalContactResults = contactResults;
  //     if (contactResults.length === 0 && campaign.contactIds && campaign.contactIds.length > 0) {
  //       debugLogger.log('Migrating old campaign format: initializing contactResults from contactIds');
  //       finalContactResults = campaign.contactIds.map(contactId => ({
  //         contactId,
  //         status: 'pending',
  //         error: null,
  //         sentAt: null
  //       }));

  //       // Update the campaign with the new contactResults structure
  //       await campaignService.update(campaignId, {
  //         contactResults: finalContactResults
  //       });
  //     }

  //     const pendingContacts = finalContactResults
  //       .filter(c => c.status === 'pending')
  //       .map(c => c.contactId);

  //     if (pendingContacts.length === 0) {
  //       showAlert({
  //         title: t('info'),
  //         message: t('noPendingContacts'),
  //         type: 'info'
  //       });
  //       return;
  //     }

  //     currentlySendingRef.current = campaignId;
  //     setIsSending(true);
  //     setCanResume(false);
  //     pauseRequested.current = false;

  //     // Update campaign status
  //     await campaignService.update(campaignId, {
  //       status: 'running',
  //       resumedAt: new Date().toISOString()
  //     });

  //     setSendingProgress({
  //       total: finalContactResults.length,
  //       sent: finalContactResults.filter(c => c.status !== 'pending').length,
  //       success: finalContactResults.filter(c => c.status === 'sent').length,
  //       failed: finalContactResults.filter(c => c.status === 'failed').length
  //     });

  //     // Resume sending
  //     for (let i = 0; i < pendingContacts.length; i++) {
  //       if (pauseRequested.current) {
  //         setIsPaused(false);
  //         setIsSending(false);
  //         setCanResume(true);

  //         await campaignService.update(campaignId, {
  //           status: 'paused',
  //           pausedAt: new Date().toISOString()
  //         });

  //         return;
  //       }

  //       const contactId = pendingContacts[i];
  //       const contact = getContactById(contactId);

  //       const messageData = {
  //         message: isRandomTextMode
  //           ? randomTexts[Math.floor(Math.random() * randomTexts.length)]
  //           : messageContent,
  //         media: messageMedia,
  //         listMessage: messageType === 'list' ? listConfig : null,
  //         eventMessage: messageType === 'event' ? eventConfig : null
  //       };

  //       const result = await sendSingleMessage(contactId, messageData, contact);

  //       await campaignService.updateContactResult(
  //         campaignId,
  //         contactId,
  //         {
  //           status: result.success ? 'sent' : 'failed',
  //           sentAt: result.success ? new Date().toISOString() : null,
  //           error: result.error || null
  //         }
  //       );

  //       setSendingProgress(prev => ({
  //         ...prev,
  //         sent: prev.sent + 1,
  //         success: result.success ? prev.success + 1 : prev.success,
  //         failed: result.success ? prev.failed : prev.failed + 1
  //       }));

  //       if (i < pendingContacts.length - 1) {
  //         await new Promise(resolve => setTimeout(resolve, messageDelay * 1000));
  //       }
  //     }

  //     await campaignService.update(campaignId, {
  //       status: 'completed',
  //       completedAt: new Date().toISOString()
  //     });

  //     setIsSending(false);
  //     setCanResume(false);
  //     currentlySendingRef.current = null;

  //     showAlert({
  //       title: t('success'),
  //       message: t('campaignCompleted'),
  //       type: 'success'
  //     });
  //   } catch (error) {
  //     debugLogger.error('Failed to resume campaign:', error);
  //     showAlert({
  //       title: t('error'),
  //       message: t('failedToResumeCampaign'),
  //       type: 'error'
  //     });
  //   }
  // }, [sendSingleMessage, messageDelay, showAlert, t]);

  return {
    isSending,
    sendingProgress,
    isPaused,
    canResume,
    setCanResume,
    pausedCampaign,
    setPausedCampaign,
    sendTestMessage,
    messageDelay,
    setSendTestMessage,
    setMessageDelay,
    setIsSending,
    setIsPaused,
    setSendingProgress,
    handlePause,
    // handleResume
  };
};
