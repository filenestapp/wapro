import { useState, useCallback, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing campaign statistics
 * Extracted from BulkMessage for StatsHistory usage
 */
export const useCampaignStats = (historyPeriod) => {
  const [campaignStats, setCampaignStats] = useState({
    daily: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 },
    weekly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 },
    monthly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 }
  });

  const [currentStats, setCurrentStats] = useState({ campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 });

  // Load campaign stats
  const loadCampaignStats = useCallback(async () => {
    try {
      const allCampaigns = await campaignService.getCampaigns();

      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      today.setHours(0, 0, 0, 0); // Normalize today to midnight

      // Calculate week start (Monday) - fix the calculation
      const weekStart = new Date(today);
      const dayOfWeek = today.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
      const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Days to go back to reach Monday
      weekStart.setDate(today.getDate() - daysFromMonday);
      weekStart.setHours(0, 0, 0, 0);

      // Calculate month start
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      monthStart.setHours(0, 0, 0, 0);

      const stats = {
        daily: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 },
        weekly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 },
        monthly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 }
      };

      allCampaigns.forEach(campaign => {
        // Parse createdAt - handle different date formats
        let campaignDate;
        try {
          campaignDate = new Date(campaign.createdAt);
          if (isNaN(campaignDate.getTime())) {
            debugLogger.warn('Invalid campaign date for', campaign.id, campaign.createdAt);
            return; // Skip this campaign if date is invalid
          }
          // Normalize campaign date to midnight for proper comparison
          campaignDate = new Date(campaignDate.getFullYear(), campaignDate.getMonth(), campaignDate.getDate());
          campaignDate.setHours(0, 0, 0, 0);
        } catch (error) {
          debugLogger.error('Error parsing date for campaign', campaign.id, campaign.createdAt, error);
          return; // Skip this campaign
        }

        const messageCount = campaign.contactIds?.length || 0;
        const successCount = campaign.successCount || 0;
        const isScheduled = campaign.status === 'scheduled';
        const isPausedCampaign = campaign.status === 'paused';
        const isRunningCampaign = campaign.status === 'running';
        const isCancelledCampaign = campaign.status === 'cancelled';

        let failedCount = 0;
        // Only count as failed if actually failed, not cancelled
        if (!isScheduled && !isPausedCampaign && !isCancelledCampaign) {
          failedCount = Math.max(0, (campaign.failedCount ?? (messageCount - successCount)));
        }

        // Daily stats
        if (campaignDate >= today) {
          stats.daily.campaigns++;
          if (isScheduled) {
            stats.daily.scheduled += messageCount || 0;
          } else if (isPausedCampaign || isRunningCampaign) {
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.daily.paused += remainingMessages;
            // For paused/running campaigns, only count sent messages, not total messages
            stats.daily.messages += successCount;
            stats.daily.success += successCount;
            if (campaign.status === 'failed') {
              stats.daily.failed += failedCount;
            }
          } else if (isCancelledCampaign) {
            // Count cancelled campaigns separately
            stats.daily.cancelled += 1;
            stats.daily.messages += successCount;
            stats.daily.success += successCount;
          } else {
            // For completed/failed campaigns, count total messages
            stats.daily.messages += messageCount;
            stats.daily.success += successCount;
            stats.daily.failed += failedCount;
          }
        }

        // Weekly stats
        if (campaignDate >= weekStart) {
          stats.weekly.campaigns++;
          if (isScheduled) {
            stats.weekly.scheduled += messageCount || 0;
          } else if (isPausedCampaign || isRunningCampaign) {
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.weekly.paused += remainingMessages;
            // For paused/running campaigns, only count sent messages, not total messages
            stats.weekly.messages += successCount;
            stats.weekly.success += successCount;
            if (campaign.status === 'failed') {
              stats.weekly.failed += failedCount;
            }
          } else if (isCancelledCampaign) {
            // Count cancelled campaigns separately
            stats.weekly.cancelled += 1;
            stats.weekly.messages += successCount;
            stats.weekly.success += successCount;
          } else {
            // For completed/failed campaigns, count total messages
            stats.weekly.messages += messageCount;
            stats.weekly.success += successCount;
            stats.weekly.failed += failedCount;
          }
        }

        // Monthly stats
        if (campaignDate >= monthStart) {
          stats.monthly.campaigns++;
          if (isScheduled) {
            stats.monthly.scheduled += messageCount || 0;
          } else if (isPausedCampaign || isRunningCampaign) {
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.monthly.paused += remainingMessages;
            // For paused/running campaigns, only count sent messages, not total messages
            stats.monthly.messages += successCount;
            stats.monthly.success += successCount;
            if (campaign.status === 'failed') {
              stats.monthly.failed += failedCount;
            }
          } else if (isCancelledCampaign) {
            // Count cancelled campaigns separately
            stats.monthly.cancelled += 1;
            stats.monthly.messages += successCount;
            stats.monthly.success += successCount;
          } else {
            // For completed/failed campaigns, count total messages
            stats.monthly.messages += messageCount;
            stats.monthly.success += successCount;
            stats.monthly.failed += failedCount;
          }
        }
      });

      
      setCampaignStats(stats);
    } catch (error) {
      debugLogger.error('Failed to load campaign stats:', error);
    }
  }, []);

  // Update currentStats when historyPeriod or campaignStats change
  useEffect(() => {
    const newStats = campaignStats[historyPeriod] || { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0, cancelled: 0 };
    setCurrentStats(newStats);
  }, [campaignStats, historyPeriod]);

  return {
    campaignStats,
    currentStats,
    loadCampaignStats
  };
};