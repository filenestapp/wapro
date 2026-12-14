import { useState, useCallback, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing campaign statistics
 * Using the exact original logic from backup file
 */
export const useCampaignStatsOriginal = (historyPeriod) => {
  const [campaignStats, setCampaignStats] = useState({
    daily: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 },
    weekly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 },
    monthly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 }
  });

  const [currentStats, setCurrentStats] = useState({ campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 });

  // Load campaign stats using original logic
  const loadCampaignStats = useCallback(async () => {
    try {
      const allCampaigns = await campaignService.getCampaigns();

      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      today.setHours(0, 0, 0, 0); // Normalize today to midnight
      // Fix: Week start should be the beginning of current week (Monday), not 7 days ago
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - today.getDay() + (today.getDay() === 0 ? -6 : 1)); // Monday as week start
      weekStart.setHours(0, 0, 0, 0);
      // Fix: Month start should be the beginning of current month, not 30 days ago
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      monthStart.setHours(0, 0, 0, 0);

      const stats = {
        daily: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 },
        weekly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 },
        monthly: { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 }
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
        // Handle different campaign statuses correctly
        const isScheduled = campaign.status === 'scheduled';
        const isPausedCampaign = campaign.status === 'paused';
        const isRunningCampaign = campaign.status === 'running';

  
        // For failed count calculation:
        // - Scheduled and paused campaigns should not contribute to failed count
        // - Running campaigns that have failures should count them
        let failedCount = 0;
        if (!isScheduled && !isPausedCampaign) {
          failedCount = Math.max(0, (campaign.failedCount ?? (messageCount - successCount)));
        }

        // Daily stats
        if (campaignDate >= today) {
          stats.daily.campaigns++;
          if (isScheduled) {
            stats.daily.scheduled += messageCount || 0;
          } else if (isPausedCampaign || isRunningCampaign) {
            // For paused and running campaigns, count remaining messages (total - successful)
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.daily.paused += remainingMessages;
            stats.daily.messages += successCount; // Count successful messages as sent
            stats.daily.success += successCount;
            // Only count actual failures for completed/failed campaigns
            if (campaign.status === 'failed') {
              stats.daily.failed += failedCount;
            }
          } else {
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
            // For paused and running campaigns, count remaining messages (total - successful)
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.weekly.paused += remainingMessages;
            stats.weekly.messages += successCount; // Count successful messages as sent
            stats.weekly.success += successCount;
            // Only count actual failures for completed/failed campaigns
            if (campaign.status === 'failed') {
              stats.weekly.failed += failedCount;
            }
          } else {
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
            // For paused and running campaigns, count remaining messages (total - successful)
            const remainingMessages = Math.max(0, messageCount - successCount);
            stats.monthly.paused += remainingMessages;
            stats.monthly.messages += successCount; // Count successful messages as sent
            stats.monthly.success += successCount;
            // Only count actual failures for completed/failed campaigns
            if (campaign.status === 'failed') {
              stats.monthly.failed += failedCount;
            }
          } else {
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
    const newStats = campaignStats[historyPeriod] || { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 };
    setCurrentStats(newStats);
  }, [campaignStats, historyPeriod]);

  // Load stats on mount
  useEffect(() => {
    loadCampaignStats();
  }, [loadCampaignStats]);

  return {
    campaignStats,
    currentStats,
    loadCampaignStats
  };
};