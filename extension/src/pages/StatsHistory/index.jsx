import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../utils/debug';
import { History, BarChart3, X, RefreshCw, FileIcon, ImageIcon, PlayCircle } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useCampaignStats } from './hooks/useCampaignStats';
import { useCampaigns } from './hooks/useCampaigns';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import CampaignCard from './components/CampaignCard';
import { convertArrayToMapFormat, convertContactIdFromKey } from '../../utils/common';
import { campaignService } from '../../services/campaignService';
import UnifiedTabs from '../../components/ui/UnifiedTabs';

/**
 * StatsHistoryPage Component
 * Unified page for campaign statistics and message history
 */
const StatsHistoryPage = () => {
  const { t } = useTranslation();

  // Campaigns hook
  const campaignsHook = useCampaigns();
  const { campaigns, loadCampaigns } = campaignsHook;

  // Stats hook
  const [historyPeriod, setHistoryPeriod] = useState('daily');
  const statsHook = useCampaignStats(historyPeriod);
  const {
    currentStats,
    loadCampaignStats
  } = statsHook;

  // History state
  const [historyPage, setHistoryPage] = useState(1);
  const [selectedCampaignForHistory, setSelectedCampaignForHistory] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('all'); // 'all', 'failed', 'paused', 'completed', 'running', 'scheduled'
  const [phoneSearch, setPhoneSearch] = useState('');
  const [showFailedFirst, setShowFailedFirst] = useState(true);
  const [isLoading, setIsLoading] = useState(false);

  // Image preview states
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);

  // Contact Results pagination states
  const [contactResultsPages, setContactResultsPages] = useState({});
  const CONTACT_RESULTS_PAGE_SIZE = 10;
  const historyPageSize = 10;

  // Load campaigns on mount
  useEffect(() => {
    const initialize = async () => {
      setIsLoading(true);
      try {
        await loadCampaigns();
        await loadCampaignStats();
      } finally {
        setIsLoading(false);
      }
    };
    initialize();
  }, [loadCampaigns, loadCampaignStats]);

  // Load stats when period changes
  useEffect(() => {
    loadCampaignStats();
  }, [historyPeriod, loadCampaignStats]);

  // Helper function to convert array format to map format
  // const convertArrayToMapFormat = (contactResults) => {
  //   if (!contactResults || !Array.isArray(contactResults)) {
  //     return {};
  //   }

  //   const mapFormat = {};
  //   contactResults.forEach(result => {
  //     if (result && result.contactId) {
  //       if (!mapFormat[result.contactId]) {
  //         mapFormat[result.contactId] = [];
  //       }
  //       mapFormat[result.contactId].push({
  //         status: result.status,
  //         error: result.error,
  //         sentAt: result.sentAt || result.timestamp,
  //         mediaIndex: result.mediaIndex || 0
  //       });
  //     }
  //   });

  //   return mapFormat;
  // };

  // Get contact results in map format
  const getContactResultsMap = (campaign) => {
    if (!campaign.contactResults) {
      return {};
    }

    // Check if contactResultsMap exists and use it
    if (campaign.contactResultsMap) {
      return campaign.contactResultsMap;
    }

    // If already in map format (old contactResults field), return as is
    if (typeof campaign.contactResults === 'object' && !Array.isArray(campaign.contactResults)) {
      // Convert keys from converted format back to original format for display
      const normalizedMap = {};
      Object.entries(campaign.contactResults).forEach(([key, results]) => {
        // Try to convert key back to original format
        const originalContactId = key.includes('_$_') ? convertContactIdFromKey(key) : key;
        normalizedMap[originalContactId] = results;
      });
      return normalizedMap;
    }

    // Convert array to map using original contactId
    return convertArrayToMapFormat(campaign.contactResults, campaign.messageCount ? 1 : 0, campaign.messageMedia.length);
  };

  // Filter campaigns based on selected filter
  const getFilteredCampaigns = () => {
    const allCampaigns = [...(campaigns || [])];

    switch (historyFilter) {
      case 'failed':
        return allCampaigns.filter(campaign => {
          if (campaign.status === 'failed') return true;
          if (campaign.failedCount && campaign.failedCount > 0) return true;

          // Check contactResults for failed status (handle both array and map formats)
          if (campaign.contactResults) {
            const contactResultsMap = getContactResultsMap(campaign);
            return Object.values(contactResultsMap).some(results =>
              Array.isArray(results) ? results.some(result => result.status === 'failed') : (results ? results.status === 'failed' : false)
            );
          }

          return false;
        });
      case 'paused':
        return allCampaigns.filter(campaign => campaign.status === 'paused');
      case 'completed':
        return allCampaigns.filter(campaign => campaign.status === 'completed');
      case 'running':
        return allCampaigns.filter(campaign => campaign.status === 'running');
      case 'scheduled':
        return allCampaigns.filter(campaign => campaign.status === 'scheduled');
      case 'cancelled':
        return allCampaigns.filter(campaign => campaign.status === 'cancelled');
      case 'all':
      default:
        return allCampaigns;
    }
  };

  // Get count of campaigns by status for badge display
  const getCampaignCountByStatus = (status) => {
    const allCampaigns = campaigns || [];
    return allCampaigns.filter(campaign => campaign.status === status).length;
  };

  const filteredCampaigns = getFilteredCampaigns();
  const totalPages = Math.max(1, Math.ceil(filteredCampaigns.length / historyPageSize));
  const safePage = Math.min(historyPage, totalPages);
  const start = (safePage - 1) * historyPageSize;

  // Sort campaigns with priority: paused > scheduled > others, then by creation date (newest first)
  const sortedCampaigns = filteredCampaigns.sort((a, b) => {
    // Priority order: paused (0), scheduled (1), others (2)
    const getPriority = (campaign) => {
      if (campaign.status === 'paused') return 0;
      if (campaign.status === 'scheduled') return 1;
      return 2;
    };

    const priorityA = getPriority(a);
    const priorityB = getPriority(b);

    if (priorityA !== priorityB) {
      return priorityA - priorityB; // Lower priority number comes first
    }

    // Within same priority, sort by creation date (newest first)
    const dateA = new Date(a.createdAt || 0).getTime();
    const dateB = new Date(b.createdAt || 0).getTime();
    return dateB - dateA;
  });

  const pagedCampaigns = sortedCampaigns.slice(start, start + historyPageSize);

  // Reset page when filter changes
  useEffect(() => {
    setHistoryPage(1);
  }, [historyFilter]);

  const getStatusColor = (status) => {
    switch (status) {
      case 'completed':
        return 'text-green-600 bg-green-50 dark:bg-green-900/20';
      case 'running':
        return 'text-blue-600 bg-blue-50 dark:bg-blue-900/20';
      case 'paused':
        return 'text-yellow-600 bg-yellow-50 dark:bg-yellow-900/20';
      case 'scheduled':
        return 'text-purple-600 bg-purple-50 dark:bg-purple-900/20';
      case 'failed':
        return 'text-red-600 bg-red-50 dark:bg-red-900/20';
      default:
        return 'text-gray-600 bg-gray-50 dark:bg-gray-700';
    }
  };

  // Helper function to get media icon based on type
  const getMediaIcon = (media) => {
    if (!media || !media.type) return FileIcon;

    const mimeType = media.type.toLowerCase();
    if (mimeType.startsWith('image/')) {
      return ImageIcon;
    } else if (mimeType.startsWith('video/')) {
      return PlayCircle;
    } else if (mimeType.startsWith('audio/')) {
      return PlayCircle;
    } else {
      return FileIcon;
    }
  };

  // Function to open image preview
  const openImagePreview = async (imageData) => {
    // If imageData is a URL (uploaded image), fetch it through API to avoid CORS
    if (imageData && typeof imageData === 'string' && (imageData.startsWith('http://') || imageData.startsWith('https://'))) {
      try {
        // Fetch the image through our API to avoid CORS issues
        const response = await fetch(imageData);
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        setPreviewImageUrl(objectUrl);
        setShowImagePreview(true);
      } catch (error) {
        debugLogger.error('Failed to load preview image:', error);
        // Fallback to direct URL
        setPreviewImageUrl(imageData);
        setShowImagePreview(true);
      }
    } else {
      // For base64 or data URLs, use directly
      setPreviewImageUrl(imageData);
      setShowImagePreview(true);
    }
  };

  // Function to close image preview
  const closeImagePreview = () => {
    // Revoke object URL if it was created
    if (previewImageUrl && previewImageUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewImageUrl);
    }
    setPreviewImageUrl(null);
    setShowImagePreview(false);
  };

  // Content preview rendering function
  const renderContentPreview = (content) => {
    if (!content) return null;

    const { type: messageType, content: parsedContent } = parseContent(content);
    if (messageType === 'list') {
      if (!parsedContent) return (
        <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
      );

      return (
        <div className="text-sm text-gray-600 dark:text-gray-400">
          <div className="flex items-center mb-1">
            <MessageSquare size={12} className="mr-1 text-blue-500 dark:text-blue-400" />
            <span className="font-medium dark:text-gray-100">{t('listMessage') || 'List Message'}</span>
          </div>
          <div className="text-xs space-y-1">
            {parsedContent.title && (
              <div>
                <span className="font-medium dark:text-gray-100">{t('title') || 'Title'}:</span> {parsedContent.title}
              </div>
            )}
            {parsedContent.description && (
              <div>
                <span className="font-medium dark:text-gray-100">{t('description') || 'Description'}:</span> {parsedContent.description}
              </div>
            )}
            <div>
              <span className="font-medium dark:text-gray-100">{t('sections') || 'Sections'}:</span> {parsedContent.sections?.length || 0}
            </div>
          </div>
        </div>
      );
    }

    // Default text message
    return (
      <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">
        {content}
      </p>
    );
  };

  // Contact Results pagination handlers
  const setContactResultsPage = (campaignId, page) => {
    setContactResultsPages(prev => ({
      ...prev,
      [campaignId]: page
    }));
  };

  const getContactResultsPage = (campaignId) => {
    return contactResultsPages[campaignId] || 1;
  };

  const getPaginatedContactResults = (campaign) => {
    const contactResultsMap = getContactResultsMap(campaign);
    const contactIds = campaign.contactIds || [];

    // Create contact items by iterating through contactIds and getting results
    let contactItems = [];
    contactIds.forEach(contactId => {
      // Get results for this contactId (already normalized by getContactResultsMap)
      const results = contactResultsMap[contactId] || null;

      if (results && results.length > 0) {
        // If there are results, add each result as a separate item
        results.forEach((result, index) => {
          contactItems.push({
            contactId,
            status: result.status,
            error: result.error,
            sentAt: result.sentAt || result.timestamp,
            mediaIndex: result.mediaIndex || index,
            resultIndex: index,
            totalResults: results.length
          });
        });
      } else {
        // No results found, add as unknown status
        contactItems.push({
          contactId,
          status: 'unknown',
          error: null,
          sentAt: null,
          mediaIndex: 0,
          resultIndex: 0,
          totalResults: 0
        });
      }
    });

    // Apply phone number search filter
    if (phoneSearch.trim()) {
      const searchTerm = phoneSearch.toLowerCase().trim();
      contactItems = contactItems.filter(item =>
        item.contactId && item.contactId.toLowerCase().includes(searchTerm)
      );
    }

    // Sort results: failed first, then by contactId
    if (showFailedFirst) {
      contactItems.sort((a, b) => {
        // Failed status comes first
        if (a.status === 'failed' && b.status !== 'failed') return -1;
        if (a.status !== 'failed' && b.status === 'failed') return 1;

        // Within the same status group, sort by contactId, then by mediaIndex
        if (a.contactId !== b.contactId) {
          return a.contactId.localeCompare(b.contactId);
        }
        return (a.mediaIndex || 0) - (b.mediaIndex || 0);
      });
    }

    const currentPage = getContactResultsPage(campaign.id);
    const totalPages = Math.max(1, Math.ceil(contactItems.length / CONTACT_RESULTS_PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * CONTACT_RESULTS_PAGE_SIZE;

    const paginatedItems = contactItems.slice(startIndex, startIndex + CONTACT_RESULTS_PAGE_SIZE);
    const originalTotal = contactIds.length; // Count unique contacts, not individual results
    const messageCount = ((campaign.messageContent?.trim() || '') ? 1 : 0) + ((campaign.messageMedia?.length || 0));

    return {
      items: paginatedItems,
      currentPage: safePage,
      totalPages,
      startItem: startIndex + 1,
      endItem: Math.min(startIndex + CONTACT_RESULTS_PAGE_SIZE, contactItems.length),
      totalItems: contactItems.length,
      filteredCount: contactItems.length,
      originalTotal: originalTotal,
      isFiltered: phoneSearch.trim() !== '' || contactItems.length !== originalTotal,
      messageCount: messageCount
    };
  };

  const handleRefresh = async () => {
    setIsLoading(true);
    try {
      await loadCampaigns();
      await loadCampaignStats();
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancelScheduledCampaign = async (campaignId) => {
    try {
      await campaignService.update(campaignId, { status: 'cancelled' });
      await loadCampaigns(); // Refresh the campaigns list
      await loadCampaignStats(); // Refresh the campaign stats
      // Show success message
      showAlert(t('campaignCancelled') || 'Campaign cancelled successfully');
    } catch (error) {
      debugLogger.error('Failed to cancel campaign:', error);
      showAlert(t('failedToCancelCampaign') || 'Failed to cancel campaign');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Page Header */}
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            {t('statsAndHistory') || 'Statistics & History'}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {t('statsAndHistoryDescription') || 'View campaign statistics and detailed message history'}
          </p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={isLoading}
          className="flex items-center space-x-2 px-4 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          <span>{t('refresh') || 'Refresh'}</span>
        </button>
      </div>

      {/* Campaign Statistics */}
      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('campaignStatistics')}
          </h3>
          <div className="flex items-center space-x-3">
            <UnifiedTabs
              tabs={[
                { key: 'daily', label: t('daily') },
                { key: 'weekly', label: t('weekly') },
                { key: 'monthly', label: t('monthly') }
              ]}
              activeTab={historyPeriod}
              onTabChange={setHistoryPeriod}
            />
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-4 mb-6">
          <div className="text-center">
            <div className="text-2xl font-bold text-wa-green">{currentStats.campaigns}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('campaigns')}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-blue-600">{currentStats.messages}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('messages')}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-green-600">{currentStats.success}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('successful')}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-red-600">{currentStats.failed}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('failed')}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-yellow-600">{currentStats.scheduled}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('scheduled')}</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-gray-600">{currentStats.cancelled}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t('cancelled')}</div>
          </div>
        </div>

      </div>

      {/* Campaign History */}
      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 flex items-center">
            {t('campaignHistory') || 'Campaign History'}
          </h3>

        </div>
        <UnifiedTabs
          tabs={[
            { key: 'all', label: t('all') || 'All' },
            { key: 'completed', label: t('completed') || 'Completed' },
            { key: 'failed', label: t('failed') || 'Failed' },
            { key: 'paused', label: t('paused') || 'Paused', showBadge: true, count: getCampaignCountByStatus('paused') },
            { key: 'running', label: t('running') || 'Running' },
            { key: 'scheduled', label: t('scheduled') || 'Scheduled', showBadge: true, count: getCampaignCountByStatus('scheduled') },
            { key: 'cancelled', label: t('cancelled') || 'Cancelled' }
          ]}
          activeTab={historyFilter}
          onTabChange={setHistoryFilter}
          showCountBadges={false} // We'll handle badges manually for specific tabs
        />
        {/* Separate row for additional content */}
        <div className="border-t border-gray-200 dark:border-gray-600 my-4"></div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-wa-green"></div>
          </div>
        ) : filteredCampaigns.length > 0 ? (
          <div className="space-y-3">
            {pagedCampaigns.map(campaign => (
              <CampaignCard
                key={campaign.id}
                campaign={campaign}
                selectedCampaignForHistory={selectedCampaignForHistory}
                setSelectedCampaignForHistory={setSelectedCampaignForHistory}
                phoneSearch={phoneSearch}
                setPhoneSearch={setPhoneSearch}
                showFailedFirst={showFailedFirst}
                setShowFailedFirst={setShowFailedFirst}
                setContactResultsPage={setContactResultsPage}
                openImagePreview={openImagePreview}
                onCancelScheduledCampaign={handleCancelScheduledCampaign}
                t={t}
              />
            ))}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="mt-4 pt-4 border-t">
                <Pagination
                  currentPage={safePage}
                  totalPages={totalPages}
                  startItem={start + 1}
                  endItem={Math.min(start + historyPageSize, filteredCampaigns.length)}
                  totalItems={filteredCampaigns.length}
                  onPageChange={setHistoryPage}
                  onPrevPage={() => setHistoryPage(Math.max(1, safePage - 1))}
                  onNextPage={() => setHistoryPage(Math.min(totalPages, safePage + 1))}
                  styleConfig={{
                    layout: 'horizontal',
                    theme: 'green',
                    showItemsInfo: true
                  }}
                  showOnlyOnMultiplePages={false}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-8 text-gray-500 dark:text-gray-400">
            {historyFilter === 'all' ? (
              t('noCampaignsYet') || 'No campaigns yet'
            ) : historyFilter === 'failed' ? (
              t('noFailedCampaigns') || 'No failed campaigns found'
            ) : historyFilter === 'paused' ? (
              t('noPausedCampaigns') || 'No paused campaigns found'
            ) : historyFilter === 'completed' ? (
              t('noCompletedCampaigns') || 'No completed campaigns found'
            ) : historyFilter === 'running' ? (
              t('noRunningCampaigns') || 'No running campaigns found'
            ) : historyFilter === 'scheduled' ? (
              t('noScheduledCampaigns') || 'No scheduled campaigns found'
            ) : historyFilter === 'cancelled' ? (
              t('noCancelledCampaigns') || 'No cancelled campaigns found'
            ) : (
              t('noCampaignsYet') || 'No campaigns yet'
            )}
          </div>
        )}
      </div>

      {/* Image Preview Modal */}
      <Modal
        isOpen={showImagePreview}
        onClose={closeImagePreview}
        title={t('imagePreview') || 'Image Preview'}
        size="xl"
        className="p-0"
      >
        {previewImageUrl && (
          <div className="flex justify-center items-center">
            <img
              src={previewImageUrl}
              alt={t('preview') || 'Preview'}
              className="max-w-full h-auto rounded-lg shadow-lg"
              style={{ maxHeight: 'calc(90vh - 120px)' }}
              onError={(e) => {
                debugLogger.error('Image preview failed to load:', e);
                closeImagePreview();
              }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};

export default StatsHistoryPage;
