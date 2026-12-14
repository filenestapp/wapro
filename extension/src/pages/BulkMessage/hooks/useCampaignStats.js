import { useState, useCallback, useMemo } from 'react';

/**
 * Custom hook for managing campaign statistics
 * Original calculation logic from backup file
 */
export const useCampaignStats = (campaigns) => {
  const [historyPeriod, setHistoryPeriod] = useState('daily');

  const calculateStats = useCallback((campaigns, period) => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekStart = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthStart = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

    let startDate;
    switch (period) {
      case 'daily':
        startDate = today;
        break;
      case 'weekly':
        startDate = weekStart;
        break;
      case 'monthly':
        startDate = monthStart;
        break;
      default:
        startDate = today;
    }

    const stats = {
      campaigns: 0,
      messages: 0,
      success: 0,
      failed: 0,
      scheduled: 0,
      paused: 0
    };

    const filteredCampaigns = campaigns.filter(c =>
      new Date(c.createdAt || 0) >= startDate
    );

    filteredCampaigns.forEach(campaign => {
      const campaignDate = new Date(campaign.createdAt);
      const contactCount = campaign.contactIds?.length || 0;
      const totalMessage = (campaign.messageContent?.trim() ? 1 : 0) + (campaign.messageMedia?.length || 0);
      const messageCount = contactCount * totalMessage;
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

      stats.campaigns++;

      if (isScheduled) {
        stats.scheduled += messageCount || 0;
      } else if (isPausedCampaign || isRunningCampaign) {
        // For paused and running campaigns, count remaining messages (total - successful)
        const remainingMessages = Math.max(0, messageCount - successCount);
        stats.paused += remainingMessages;
        stats.messages += successCount; // Count successful messages as sent
        stats.success += successCount;
        // Only count actual failures for completed/failed campaigns
        if (campaign.status === 'failed') {
          stats.failed += failedCount;
        }
      } else {
        stats.messages += messageCount;
        stats.success += successCount;
        stats.failed += failedCount;
      }
    });

    return stats;
  }, []);

  const currentStats = useMemo(() => {
    return calculateStats(campaigns || [], historyPeriod);
  }, [campaigns, historyPeriod, calculateStats]);

  return {
    currentStats,
    historyPeriod,
    setHistoryPeriod
  };
};
