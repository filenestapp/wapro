import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing campaigns in StatsHistory
 * Simplified version focusing on loading campaigns without bulk message specific features
 */
export const useCampaigns = () => {
  const [campaigns, setCampaigns] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  const loadCampaigns = useCallback(async () => {
    try {
      setIsLoading(true);
      const allCampaigns = await campaignService.getCampaigns();
      setCampaigns(allCampaigns);
    } catch (error) {
      debugLogger.error('Failed to load campaigns:', error);
      setCampaigns([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const getCampaignById = useCallback((campaignId) => {
    return campaigns.find(c => c.id === campaignId);
  }, [campaigns]);

  return {
    campaigns,
    isLoading,
    loadCampaigns,
    getCampaignById,
    setCampaigns
  };
};