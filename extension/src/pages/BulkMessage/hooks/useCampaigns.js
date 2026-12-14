import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { campaignService } from '../../../services/campaignService';

/**
 * Custom hook for managing bulk message campaigns
 * Handles campaign CRUD operations and state management
 */
export const useCampaigns = (showAlert, t) => {
  const [campaigns, setCampaigns] = useState([]);
  const [campaignName, setCampaignName] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPeriod, setHistoryPeriod] = useState('daily');

  const loadCampaigns = useCallback(async () => {
    try {
      const allCampaigns = await campaignService.getCampaigns();
      setCampaigns(allCampaigns);
    } catch (error) {
      debugLogger.error('Failed to load campaigns:', error);
      showAlert({
        title: t('error'),
        message: t('failedToLoadCampaigns'),
        type: 'error'
      });
    }
  }, [showAlert, t]);

  const addCampaign = useCallback(async (campaignData) => {
    try {
      const newCampaign = await campaignService.create(campaignData);
      setCampaigns(prev => [newCampaign, ...prev]);
      return newCampaign;
    } catch (error) {
      debugLogger.error('Failed to create campaign:', error);
      throw error;
    }
  }, []);

  const updateCampaign = useCallback(async (campaignId, updates) => {
    try {
      const updated = await campaignService.update(campaignId, updates);
      setCampaigns(prev =>
        prev.map(c => c.id === campaignId ? { ...c, ...updated } : c)
      );
      return updated;
    } catch (error) {
      debugLogger.error('Failed to update campaign:', error);
      throw error;
    }
  }, []);

  const deleteCampaign = useCallback(async (campaignId) => {
    try {
      await campaignService.delete(campaignId);
      setCampaigns(prev => prev.filter(c => c.id !== campaignId));
    } catch (error) {
      debugLogger.error('Failed to delete campaign:', error);
      throw error;
    }
  }, []);

  const getCampaignById = useCallback((campaignId) => {
    return campaigns.find(c => c.id === campaignId);
  }, [campaigns]);

  return {
    campaigns,
    campaignName,
    showHistory,
    historyPage,
    historyPeriod,
    loadCampaigns,
    addCampaign,
    updateCampaign,
    deleteCampaign,
    getCampaignById,
    setCampaignName,
    setShowHistory,
    setHistoryPage,
    setHistoryPeriod,
    setCampaigns
  };
};
