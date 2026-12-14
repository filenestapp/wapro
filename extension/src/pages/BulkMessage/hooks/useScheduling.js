import { useState, useCallback, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';
import { createSendCampaignMessage } from '../../../services/sendCampaignMessage';

/**
 * Custom hook for managing scheduled messages
 * Handles scheduling campaigns and processing due campaigns
 */
export const useScheduling = (showAlert, t) => {
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledDateTime, setScheduledDateTime] = useState('');
  const [scheduledCampaigns, setScheduledCampaigns] = useState([]);

  // Check for due scheduled campaigns every minute
  useEffect(() => {
    const checkScheduledCampaigns = async () => {
      debugLogger.log('check scheduled campaign');
      try {
        const campaigns = await campaignService.getCampaigns();
        const dueCampaigns = campaigns.filter(c =>
          c.status === 'scheduled' &&
          c.scheduledAt &&
          new Date(c.scheduledAt) <= new Date()
        );

        if (dueCampaigns.length > 0) {
          await processDueScheduledCampaigns(dueCampaigns);
        }
      } catch (error) {
        debugLogger.error('Failed to check scheduled campaigns:', error);
      }
    };

    // checkScheduledCampaigns();
    // const interval = setInterval(checkScheduledCampaigns, 10000); // Check every minute

    return () => {
      debugLogger.log('check scheduled campaign clearInterval');
      // clearInterval(interval);
    };
  }, []);

  // Function to send messages for a campaign using SendCampaignMessage service
  const sendMessagesByCampaign = useCallback(async (campaign, options = {}) => {
    const {
      messageDelay = 10,
      showAlert: showCampaignAlert = () => {},
      onProgressUpdate = () => {}
    } = options;

    try {
      debugLogger.log(`Sending messages for campaign ${campaign.name} using SendCampaignMessage service`);

      // Create SendCampaignMessage instance with progress callback
      const sender = createSendCampaignMessage(
        campaign,
        campaign.messageDelay || messageDelay,
        (status) => {
          // Update progress using the service's callback
          onProgressUpdate({
            sent: status.sentCount,
            total: status.total,
            successCount: status.successCount,
            errorCount: status.errorCount,
            currentContact: status.currentContact
          });
        }
      );

      // Process all messages using the service
      await sender.process();

      // Get final status
      const finalStatus = sender.getSendStatus();

      return {
        success: finalStatus.status === 'completed',
        successCount: finalStatus.successCount,
        errorCount: finalStatus.errorCount,
        totalMessages: finalStatus.totalCount,
        message: `Successfully sent ${finalStatus.successCount} messages, ${finalStatus.errorCount} failed`
      };

    } catch (error) {
      debugLogger.error(`Failed to send messages for campaign ${campaign.id}:`, error);
      return {
        success: false,
        successCount: 0,
        errorCount: 0,
        totalMessages: 0,
        error: error.message
      };
    }
  }, []);

  const processDueScheduledCampaigns = useCallback(async (dueCampaigns) => {
    for (const campaign of dueCampaigns) {
      try {
        debugLogger.log(`Processing scheduled campaign ${campaign.name} with ${campaign.contactIds?.length || 0} contacts`);

        // Update campaign status to running
        await campaignService.update(campaign.id, { status: 'running' });

        // Send messages using SendCampaignMessage service
        const result = await sendMessagesByCampaign(campaign, {
          showAlert,
          onProgressUpdate: (progress) => {
            debugLogger.log(`Campaign ${campaign.name} progress:`, progress);
          }
        });

        // if (result.success) {
        //   // Update campaign status to completed
        //   await campaignService.update(campaign.id, {
        //     status: 'completed',
        //     completedAt: new Date().toISOString(),
        //     successCount: result.successCount,
        //     failedCount: result.errorCount
        //   });

        //   showAlert({
        //     title: t('success'),
        //     message: t('scheduledCampaignCompleted', {
        //       name: campaign.name,
        //       sent: result.successCount,
        //       failed: result.errorCount
        //     }),
        //     type: 'success'
        //   });
        // } else {
        //   // Update campaign status to failed
        //   await campaignService.update(campaign.id, {
        //     status: 'failed',
        //     failedAt: new Date().toISOString(),
        //     failureReason: result.error
        //   });

        //   showAlert({
        //     title: t('error'),
        //     message: t('scheduledCampaignFailed', {
        //       name: campaign.name,
        //       error: result.error
        //     }),
        //     type: 'error'
        //   });
        // }
      } catch (error) {
        debugLogger.error(`Failed to process campaign ${campaign.id}:`, error);
        await campaignService.update(campaign.id, {
          status: 'failed',
          error: error.message
        });
      }
    }
  }, [showAlert, t, sendMessagesByCampaign]);

  const scheduleMessage = useCallback(async (campaignData) => {
    try {
      const scheduledCampaign = await campaignService.create({
        ...campaignData,
        status: 'scheduled',
        scheduledAt: scheduledDateTime
      });

      setScheduledCampaigns(prev => [...prev, scheduledCampaign]);

      showAlert({
        title: t('success'),
        message: t('messageScheduled'),
        type: 'success'
      });

      return scheduledCampaign;
    } catch (error) {
      debugLogger.error('Failed to schedule message:', error);
      throw error;
    }
  }, [scheduledDateTime, showAlert, t]);

  const cancelScheduledMessage = useCallback(async (campaignId) => {
    try {
      await campaignService.update(campaignId, { status: 'cancelled' });
      setScheduledCampaigns(prev => prev.filter(c => c.id !== campaignId));

      showAlert({
        title: t('success'),
        message: t('scheduleCancelled'),
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to cancel scheduled message:', error);
      throw error;
    }
  }, [showAlert, t]);

  return {
    isScheduled,
    scheduledDateTime,
    scheduledCampaigns,
    setIsScheduled,
    setScheduledDateTime,
    scheduleMessage,
    cancelScheduledMessage,
    processDueScheduledCampaigns,
    sendMessagesByCampaign
  };
};
