import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing scheduled messages
 * Handles scheduling campaigns. ScheduledCampaignManager sends them.
 */
export const useScheduling = (showAlert, t) => {
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledDateTime, setScheduledDateTime] = useState('');
  const [scheduledCampaigns, setScheduledCampaigns] = useState([]);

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
    cancelScheduledMessage
  };
};
