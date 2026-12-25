import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { X, ChevronDown, ChevronUp, Eye, ZoomIn, FileIcon, PlayCircle, Image as ImageIcon, MessageSquare, Calendar, Sparkles, Search, Filter, ArrowUpDown } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';
import Pagination from '../../../components/ui/Pagination';
import { getMessageType, parseContent, parseStructuredMessage } from '../../../utils/functions';
import { isUnconfirmed } from '../../../services/campaignResults';
import { convertArrayToMapFormat, convertContactIdFromKey, convertContactIdToKey } from '../../../utils/common';
import { getMediaCaptionText, hasMediaCaptionText } from '../utils/mediaCaption';

/**
 * CampaignHistory Component
 * Original campaign history UI from backup
 */
const CampaignHistory = ({
  campaigns,
  showHistory,
  setShowHistory,
  historyPage,
  setHistoryPage,
  selectedCampaignForHistory,
  setSelectedCampaignForHistory,
  historyPageSize = 10
}) => {
  const { t } = useTranslation();

  // Image preview states
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);

  // Contact Results pagination states
  const [contactResultsPages, setContactResultsPages] = useState({});
  const CONTACT_RESULTS_PAGE_SIZE = 10;

  // Search and filter states
  const [phoneSearch, setPhoneSearch] = useState('');
  const [showFailedFirst, setShowFailedFirst] = useState(true); // Failed results priority by default
  const [historyFilter, setHistoryFilter] = useState('all'); // 'all', 'failed', 'paused'

  // Helper function to convert array format to map format
  // const convertArrayToMapFormat = (contactResults) => {
  //   if (!contactResults || !Array.isArray(contactResults)) {
  //     return {};
  //   }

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
    return convertArrayToMapFormat(campaign.contactResults, campaign.messageContent ? 1 : 0, campaign.messageMedia ? campaign.messageMedia.length : 0);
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
              // A message that is being sent has no answer yet either.
              [results].flat().some(result => result?.status === 'failed' && !(campaign.status === 'running' && isUnconfirmed(result)))
            );
          }

          return false;
        });
      case 'paused':
        return allCampaigns.filter(campaign => campaign.status === 'paused');
      case 'all':
      default:
        return allCampaigns;
    }
  };

  const filteredCampaigns = getFilteredCampaigns();
  const totalPages = Math.max(1, Math.ceil(filteredCampaigns.length / historyPageSize));
  const safePage = Math.min(historyPage, totalPages);
  const start = (safePage - 1) * historyPageSize;

  // Sort campaigns by creation date (newest first)
  const sortedCampaigns = filteredCampaigns.sort((a, b) => {
    const dateA = new Date(a.createdAt || 0).getTime();
    const dateB = new Date(b.createdAt || 0).getTime();
    return dateB - dateA; // Descending order (newest first)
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

  // Content preview rendering function (from TemplateCard)
  const renderContentPreview = (content) => {
    if (!content) return null;

    // const messageType = getMessageType(content);
    // const parsedContent = parseStructuredMessage(content);
    const {type: messageType, content: parsedContent} = parseContent(content);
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

    if (messageType === 'event') {
      if (!parsedContent) return (
        <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
      );

      const formatTime = (timeString) => {
        if (!timeString) return '';
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
          try {
            const date = new Date(timeString);
            return date.toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            });
          } catch {
            return timeString;
          }
        }
        return timeString;
      };

      return (
        <div className="text-sm text-gray-600 dark:text-gray-400">
          <div className="flex items-center mb-1">
            <Calendar size={12} className="mr-1 text-green-500 dark:text-green-400" />
            <span className="font-medium dark:text-gray-100">{t('eventMessage') || 'Event Message'}</span>
          </div>
          <div className="text-xs space-y-1">
            <div>
              <span className="font-medium dark:text-gray-100">{t('eventName') || 'Event Name'}:</span> {parsedContent.name}
            </div>
            <div>
              <span className="font-medium dark:text-gray-100">{t('description') || 'Description'}:</span> {parsedContent.description?.substring(0, 50)}
              {parsedContent.description?.length > 50 ? '...' : ''}
            </div>
            <div>
              <span className="font-medium">{t('startTime') || 'Start Time'}:</span> {formatTime(parsedContent.startTime)}
            </div>
            {parsedContent.endTime && (
              <div>
                <span className="font-medium">{t('endTime') || 'End Time'}:</span> {formatTime(parsedContent.endTime)}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (messageType === 'random-text') {
      if (!parsedContent || !Array.isArray(parsedContent)) return (
        <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
      );

      return (
        <div className="text-sm text-gray-600 dark:text-gray-400">
          <div className="flex items-center mb-1">
            <Sparkles size={12} className="mr-1 text-purple-500 dark:text-purple-400" />
            <span className="font-medium dark:text-gray-100">{t('randomTextMessage') || 'Random Text Message'}</span>
          </div>
          <div className="text-xs space-y-1">
            <div>
              <span className="font-medium dark:text-gray-100">{t('variations') || 'Variations'}:</span> {parsedContent.length}
            </div>
            <div className="text-gray-500 dark:text-gray-400 italic">
              {t('randomTextPreview') || 'Preview:'} {parsedContent[0]?.substring(0, 60)}
              {parsedContent[0]?.length > 60 ? '...' : ''}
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

  // Helper function to get contact results by contactId from map format
  const getContactResultsById = (campaign, contactId) => {
    if (!campaign.contactResults) {
      return null;
    }

    // If in array format, convert to map first
    if (Array.isArray(campaign.contactResults)) {
      const contactResults = campaign.contactResults.filter(result => result.contactId === contactId);
      return contactResults.length > 0 ? contactResults : null;
    }

    // If in map format, get results directly
    if (typeof campaign.contactResults === 'object' && !Array.isArray(campaign.contactResults)) {
      const contactKey = convertContactIdToKey(contactId);
      return campaign.contactResults[contactKey] || null;
    }

    return null;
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
    } else {
      // Normal sorting by contactId, then by mediaIndex
      contactItems.sort((a, b) => {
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

  if (!showHistory) {
    return null;
  }

  return (
    <div id="campaign-history" className="card">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('campaignHistory')}
        </h3>
        <div className="flex items-center space-x-3">
          <div className="flex space-x-1">
            <button
              onClick={() => setHistoryFilter('all')}
              className={`px-3 py-1 rounded-md text-sm ${
                historyFilter === 'all'
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {t('all') || 'All'}
            </button>
            <button
              onClick={() => setHistoryFilter('failed')}
              className={`px-3 py-1 rounded-md text-sm ${
                historyFilter === 'failed'
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {t('failed') || 'Failed'}
            </button>
            <button
              onClick={() => setHistoryFilter('paused')}
              className={`px-3 py-1 rounded-md text-sm ${
                historyFilter === 'paused'
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {t('paused') || 'Paused'}
            </button>
          </div>
          <button
            onClick={() => setShowHistory(false)}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            title={t('hideHistory')}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {filteredCampaigns.length > 0 ? (
        <div className="space-y-3">
          {pagedCampaigns.map(campaign => (
            <div key={campaign.id}>
              <div
                className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
                onClick={() => setSelectedCampaignForHistory(
                  selectedCampaignForHistory === campaign.id ? null : campaign.id
                )}
              >
                <div className="flex items-center justify-between">
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center space-x-2">
                        <h4 className="font-medium text-gray-900 dark:text-gray-100">
                          {campaign.name}
                        </h4>
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusColor(campaign.status)}`}>
                          {campaign.status}
                        </span>
                      </div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">
                        {new Date(campaign.createdAt).toLocaleString()}
                        {campaign.status === 'scheduled' && campaign.scheduledAt ? (
                          <> • {t('scheduled')}: {new Date(campaign.scheduledAt).toLocaleString()}</>
                        ) : null}
                      </div>
                    </div>

                    {/* Progress bar for campaign success/failed rate */}
                    <div className="mt-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {(() => {
                            const contactCount = campaign.contactIds?.length || 0;
                            const messageContentCount = campaign.messageContent ? 1 : 0;
                            const mediaCount = campaign.messageMedia?.length || 0;
                            const totalMessagesPerContact = messageContentCount + mediaCount;
                            const totalMessages = contactCount * totalMessagesPerContact;

                            return `${contactCount} ${t('contacts') || 'contacts'}, ${totalMessagesPerContact} ${t('messagesPerContact') || 'messages each'}, ${totalMessages} ${t('totalMessages') || 'total messages'}`;
                          })()}
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {t('successful')}: {campaign.successCount || 0} | {t('failed')}: {campaign.failedCount || 0}
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-1.5 overflow-hidden">
                        <div className="flex h-full">
                          {(campaign.successCount || 0) > 0 && (
                            <div
                              className="bg-green-500 h-full transition-all duration-300 ease-out"
                              style={{
                                width: `${(campaign.contactIds?.length || 0) > 0
                                  ? ((campaign.successCount || 0) / (campaign.contactIds?.length || 0)) * 100
                                  : 0}%`
                              }}
                              title={`${t('successful')}: ${campaign.successCount || 0}`}
                            />
                          )}
                          {(campaign.failedCount || 0) > 0 && (
                            <div
                              className="bg-red-500 h-full transition-all duration-300 ease-out"
                              style={{
                                width: `${(campaign.contactIds?.length || 0) > 0
                                  ? ((campaign.failedCount || 0) / (campaign.contactIds?.length || 0)) * 100
                                  : 0}%`
                              }}
                              title={`${t('failed')}: ${campaign.failedCount || 0}`}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="ml-4">
                    {selectedCampaignForHistory === campaign.id ?
                      <ChevronUp size={20} className="text-gray-400" /> :
                      <ChevronDown size={20} className="text-gray-400" />
                    }
                  </div>
                </div>
              </div>

              {selectedCampaignForHistory === campaign.id && showHistory && (
                <div className="mt-3 p-4 bg-white dark:bg-gray-800 rounded-lg border">
                  {/* Campaign Message Preview */}
                  <div className="mb-4">
                    <h5 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-2">
                      {t('messageContent') || 'Message Content'}
                    </h5>
                                      {(campaign.messageContent || (campaign.messageMedia && campaign.messageMedia.length > 0)) && (
                      <div className="p-3 bg-gray-50 dark:bg-gray-700 rounded text-sm">
                        {/* Text Message Content */}
                        {campaign.messageContent && (
                          <div className="mb-3">
                            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('textContent') || 'Text Content:'}</p>
                            <div className="p-2 bg-white dark:bg-gray-800 rounded">
                              <div className="overflow-y-auto">
                                {renderContentPreview(campaign.messageContent)}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Media Files */}
                        {Array.isArray(campaign.messageMedia) && campaign.messageMedia.length > 0 && (
                          <div>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('mediaFiles') || 'Media Files ({campaign.messageMedia.length})'}:</p>
                            <div className="space-y-2">
                              {campaign.messageMedia.map((m, idx) => {
                                const MediaIcon = getMediaIcon(m);
                                const isImage = m.type && m.type.toLowerCase().startsWith('image/');
                                const isVideo = m.type && m.type.toLowerCase().startsWith('video/');
                                const isAudio = m.type && m.type.toLowerCase().startsWith('audio/');
                                return (
                                  <div key={idx} className="p-2 bg-white dark:bg-gray-800 rounded border border-gray-200 dark:border-gray-600">
                                    {/* Media Header */}
                                    <div className="flex items-start justify-between mb-2">
                                      <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 bg-gray-100 dark:bg-gray-700 rounded flex items-center justify-center flex-shrink-0">
                                          {isImage ? (
                                            // <ImageIcon size={14} className="text-gray-500" />
                                            <img src={m.data} alt={m.name || m.fileName || `Media ${idx + 1}`} className="w-full h-full object-cover" crossOrigin="anonymous" />
                                          ) : isVideo ? (
                                            <PlayCircle size={14} className="text-gray-500" />
                                          ) : isAudio ? (
                                            <Music size={14} className="text-gray-500" />
                                          ) : (
                                            <FileIcon size={14} className="text-gray-500" />
                                          )}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <p className="text-xs font-medium text-gray-900 dark:text-gray-100 truncate">
                                            {m.name || m.fileName || `Media ${idx + 1}`}
                                          </p>
                                          <p className="text-xs text-gray-500 dark:text-gray-400">
                                            {m.size ? `${(m.size / 1024 / 1024).toFixed(2)} MB` :
                                             m.fileSize ? `${(m.fileSize / 1024 / 1024).toFixed(2)} MB` :
                                             'Unknown size'}
                                          </p>
                                          {m.type && (
                                            <p className="text-xs text-gray-400 dark:text-gray-500">
                                              {m.type}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      {/* Media Preview Button */}
                                      {isImage && (
                                        <button
                                          onClick={() => openImagePreview(m.data || m.preview || m.url)}
                                          className="text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-1 rounded hover:bg-[#F3F0FF] dark:hover:bg-[#7C63F7]/15"
                                          title={t('previewImage') || 'Preview image'}
                                        >
                                          <Eye size={12} />
                                        </button>
                                      )}
                                    </div>

                                    {/* Media Caption */}
                                    {hasMediaCaptionText(m.caption) && (
                                      <div className="mt-2 p-2 bg-[#F3F0FF] dark:bg-[#7C63F7]/15 rounded-lg border border-[#E8E6F2] dark:border-[#7C63F7]/30">
                                        <p className="text-xs font-medium text-[#16132B] dark:text-[#B9A8FF] mb-1">
                                          {t('caption') || 'Caption'}:
                                        </p>
                                        <p className="text-sm text-[#46435C] dark:text-gray-300 whitespace-pre-wrap break-words">
                                          {getMediaCaptionText(m.caption)}
                                        </p>
                                      </div>
                                    )}

                                    {/* Video Preview Placeholder */}
                                    {isVideo && m.preview && (
                                      <div className="mt-2">
                                        <div className="w-full h-20 bg-gray-200 dark:bg-gray-700 rounded flex items-center justify-center">
                                          <PlayCircle size={24} className="text-gray-400" />
                                        </div>
                                      </div>
                                    )}

                                    {/* Audio Preview Placeholder */}
                                    {isAudio && (
                                      <div className="mt-2 flex items-center space-x-2 p-2 bg-gray-100 dark:bg-gray-700 rounded">
                                        <div className="w-12 h-12 bg-gray-300 dark:bg-gray-600 rounded-full flex items-center justify-center animate-pulse">
                                          <Music size={16} className="text-gray-500" />
                                        </div>
                                        <p className="text-xs text-gray-500 dark:text-gray-400">
                                          {t('audioFile') || 'Audio file'}
                                        </p>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Contact Results */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h5 className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {(() => {
                          const contactResultsMap = getContactResultsMap(campaign);
                          const totalResults = Object.values(contactResultsMap).reduce((sum, results) => sum + (Array.isArray(results) ? results.length : (results ? 1 : 0)), 0);
                          const uniqueContacts = campaign.contactIds?.length || 0;
                          return `${t('contactResults') || 'Contact Results'} (${uniqueContacts} ${t('contacts') || 'contacts'}, ${totalResults} ${t('results') || 'results'})`;
                        })()}
                      </h5>
                      <div className="flex items-center space-x-2">
                        {/* Phone Search */}
                        <div className="relative">
                          <Search size={14} className="absolute left-2 top-1/2 transform -translate-y-1/2 text-gray-400" />
                          <input
                            type="text"
                            placeholder={t('searchPhone') || 'Search phone...'}
                            value={phoneSearch}
                            onChange={(e) => setPhoneSearch(e.target.value)}
                            className="pl-8 pr-2 py-1 text-xs border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-wa-green w-32"
                          />
                        </div>

                        {/* Sort Toggle */}
                        <button
                          onClick={() => setShowFailedFirst(!showFailedFirst)}
                          className={`flex items-center space-x-1 px-2 py-1 text-xs rounded-md border transition-colors ${
                            showFailedFirst
                              ? 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800'
                              : 'bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-600'
                          }`}
                          title={showFailedFirst ? (t('showFailedFirst') || 'Failed results first') : (t('showNormal') || 'Normal order')}
                        >
                          <ArrowUpDown size={12} />
                          <span className="hidden sm:inline">
                            {showFailedFirst ? (t('failedFirst') || 'Failed First') : (t('normal') || 'Normal')}
                          </span>
                        </button>
                      </div>
                    </div>
                    {(() => {
                      const contactResultsData = getPaginatedContactResults(campaign);

                      return (
                        <div className="space-y-2">
                          {/* Filter Status */}
                          {contactResultsData.isFiltered && (
                            <div className="flex items-center justify-between text-xs p-2 bg-[#F3F0FF] dark:bg-[#7C63F7]/15 rounded-md">
                              <span className="text-wa-green dark:text-[#B9A8FF]">
                                <Filter size={12} className="inline mr-1" />
                                {contactResultsData.filteredCount} / {contactResultsData.originalTotal * contactResultsData.messageCount} {t('results') || 'results'}
                              </span>
                              {phoneSearch && (
                                <span className="text-wa-green dark:text-[#B9A8FF]">
                                  "{phoneSearch}"
                                </span>
                              )}
                            </div>
                          )}

                          {/* Results List */}
                          <div className="overflow-y-auto space-y-1">
                            {contactResultsData.items.map((result, idx) => (
                              <div key={idx} className={`text-xs p-2 rounded transition-all ${
                                result.status === 'failed'
                                  ? 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800'
                                  : 'bg-gray-50 dark:bg-gray-700'
                              }`}>
                                <div className="flex items-center justify-between mb-1">
                                  <span className="truncate flex-1 dark:text-gray-200">
                                    {result.contactId}
                                    {/* Show media info for multiple results */}
                                    {result.totalResults > 1 && (
                                      <span className="ml-2 text-gray-500 dark:text-gray-400">
                                        ({result.resultIndex + 1}/{result.totalResults})
                                        {result.mediaIndex >= 0 ? ` [Media ${result.mediaIndex}]` : ' [Text]'}
                                      </span>
                                    )}
                                    {result.status === 'failed' && (
                                      <span className="ml-2 text-red-600 dark:text-red-400">{isUnconfirmed(result) ? t('sendUnconfirmed') : result.error}</span>
                                    )}
                                  </span>
                                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                                    result.status === 'success'
                                      ? 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400'
                                      : result.status === 'failed'
                                      ? 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400'
                                      : 'bg-gray-100 text-gray-800 dark:bg-gray-700'
                                  }`}>
                                    {result.status}
                                  </span>
                                </div>
                                {result.sentAt && (
                                  <div className="text-xs text-gray-500 dark:text-gray-400">
                                    {new Date(result.sentAt).toLocaleString()}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>

                          {/* Contact Results Pagination */}
                          {contactResultsData.totalPages > 1 && (
                            <div className="flex justify-center">
                              <Pagination
                                currentPage={contactResultsData.currentPage}
                                totalPages={contactResultsData.totalPages}
                                startItem={contactResultsData.startItem}
                                endItem={contactResultsData.endItem}
                                totalItems={contactResultsData.totalItems}
                                onPageChange={(page) => setContactResultsPage(campaign.id, page)}
                                onPrevPage={() => setContactResultsPage(campaign.id, Math.max(1, contactResultsData.currentPage - 1))}
                                onNextPage={() => setContactResultsPage(campaign.id, Math.min(contactResultsData.totalPages, contactResultsData.currentPage + 1))}
                                styleConfig={{}}
                                showOnlyOnMultiplePages={false} // We already handle the conditional rendering above
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>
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
                showOnlyOnMultiplePages={false} // We already handle the conditional rendering above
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
          ) : (
            t('noCampaignsYet') || 'No campaigns yet'
          )}
        </div>
      )}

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

export default CampaignHistory;
