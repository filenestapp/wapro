import React, { useState } from 'react';
import { FileIcon, ImageIcon, PlayCircle, Eye, ChevronDown, ChevronUp, MessageSquare, X } from 'lucide-react';
import ContentPreview from './ContentPreview';
import ContactResultsSection from './ContactResultsSection';
import Confirm from '../../../components/ui/Confirm';
import { formatDateTime } from '../../../utils/localFormat';
import { campaignTitle, valueLabel } from '../../../utils/valueLabels';

/** Another device sends it. If that device never comes back, the campaign can only be ended from here. */
const isRunningElsewhere = (campaign) => campaign?.status === 'running' && !campaign.runId;

/**
 * CampaignCard Component
 * Handles display of individual campaign with expandable details
 */
const CampaignCard = ({
  campaign,
  selectedCampaignForHistory,
  setSelectedCampaignForHistory,
  phoneSearch,
  setPhoneSearch,
  showFailedFirst,
  setShowFailedFirst,
  setContactResultsPage,
  openImagePreview,
  onCancelScheduledCampaign,
  t
}) => {
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [campaignToCancel, setCampaignToCancel] = useState(null);

  const getStatusColor = (status) => {
    switch (status?.toLowerCase()) {
      case 'completed': return 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400';
      case 'failed': return 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400';
      case 'running': return 'bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-400';
      case 'paused': return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-400';
      case 'scheduled': return 'bg-[#F3F0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]';
      default: return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200';
    }
  };

  const getMediaIcon = (media) => {
    if (!media || !media.type) return FileIcon;

    const type = media.type.toLowerCase();
    if (type.includes('image')) return ImageIcon;
    if (type.includes('video')) return PlayCircle;
    if (type.includes('audio')) return MessageSquare;

    return FileIcon;
  };

  // Calculate read receipt statistics
  const calculateReadStats = () => {
    if (!campaign.contactResults) {
      return { read: 0, delivered: 0, sent: 0, total: 0 };
    }

    let read = 0;
    let delivered = 0;
    let sent = 0;
    let total = 0;

    // Handle both Map and Array formats
    if (campaign.contactResults instanceof Map) {
      campaign.contactResults.forEach((messages) => {
        if (Array.isArray(messages)) {
          messages.forEach(msg => {
            if (msg.messageId) {
              total++;
              if (msg.ackStatus === 'read') read++;
              else if (msg.ackStatus === 'delivered') delivered++;
              else if (msg.ackStatus === 'sent') sent++;
            }
          });
        }
      });
    } else {
      // Array format
      Object.values(campaign.contactResults).forEach((messages) => {
        if (Array.isArray(messages)) {
          messages.forEach(msg => {
            if (msg.messageId) {
              total++;
              if (msg.ackStatus === 'read') read++;
              else if (msg.ackStatus === 'delivered') delivered++;
              else if (msg.ackStatus === 'sent') sent++;
            }
          });
        }
      });
    }

    return { read, delivered, sent, total };
  };

  const readStats = calculateReadStats();

  const contactCount = campaign.contactIds?.length || 0;
  const messageContentCount = campaign.messageContent ? 1 : 0;
  const mediaCount = campaign.messageMedia?.length || 0;
  const totalMessagesPerContact = messageContentCount + mediaCount;
  const totalMessages = contactCount * totalMessagesPerContact;
  const campaignSummary = t('campaignSummary', { contacts: contactCount, each: totalMessagesPerContact, total: totalMessages });

  return (
    <>
      <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        {/* Actions for scheduled campaigns - top right corner */}
        <div className="flex items-start justify-between mb-2">
          <div className="flex-1">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center space-x-2">
                <h4 className="font-medium text-gray-900 dark:text-gray-100">
                  {campaignTitle(campaign, t)}
                </h4>
                <span className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusColor(campaign.status)}`}>
                  {valueLabel('campaignStatus', campaign.status, t)}
                  {campaign.status === 'scheduled' && campaign.scheduledAt && (
                    <span> · {formatDateTime(campaign.scheduledAt)}</span>
                  )}
                </span>
              </div>
              <div className="text-sm text-gray-600 dark:text-gray-400">
                {formatDateTime(campaign.createdAt)}
              </div>
            </div>
          </div>

          {/* Cancel button in top right corner */}
          {(campaign.status === 'scheduled' || isRunningElsewhere(campaign)) && onCancelScheduledCampaign && (
            <button
              onClick={(e) => {
                e.stopPropagation(); // Prevent card expansion
                setCampaignToCancel(campaign);
                setShowCancelConfirm(true);
              }}
              className="ml-4 flex-shrink-0 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded hover:bg-red-100 dark:bg-red-900/20 dark:text-red-400 dark:border-red-800 dark:hover:bg-red-900/30 transition-colors"
              title={t('cancelCampaign') || 'Cancel campaign'}
            >
              <X size={10} />
              {t('cancel') || 'Cancel'}
            </button>
          )}
        </div>

        {/* Progress bar for campaign success/failed rate */}
        <div className="mt-2 cursor-pointer" onClick={() => setSelectedCampaignForHistory(
          selectedCampaignForHistory === campaign.id ? null : campaign.id
        )}>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {campaignSummary}
            </span>
            <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
              <span>
                {t('successful')}: {campaign.successCount || 0} | {t('failed')}: {campaign.failedCount || 0}
              </span>
              {readStats.total > 0 && (
                <span className="text-purple-600 dark:text-purple-400 font-medium">
                  {t('read')}: {readStats.read}/{readStats.total}
                </span>
              )}
            </div>
            <div className="ml-4">
              {selectedCampaignForHistory === campaign.id ?
                <ChevronUp size={16} className="text-gray-400 hover:text-gray-600 transition-colors" /> :
                <ChevronDown size={16} className="text-gray-400 hover:text-gray-600 transition-colors" />
              }
            </div>
          </div>
          <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-1.5 overflow-hidden">
            <div className="flex h-full">
              {(campaign.successCount || 0) > 0 && (
                <div
                  className="bg-green-500 h-full transition-all duration-300 ease-out"
                  style={{
                    width: `${contactCount > 0
                      ? ((campaign.successCount || 0) / contactCount) * 100
                      : 0}%`
                  }}
                  title={`${t('successful')}: ${campaign.successCount || 0}`}
                />
              )}
              {(campaign.failedCount || 0) > 0 && (
                <div
                  className="bg-red-500 h-full transition-all duration-300 ease-out"
                  style={{
                    width: `${contactCount > 0
                      ? ((campaign.failedCount || 0) / contactCount) * 100
                      : 0}%`
                  }}
                  title={`${t('failed')}: ${campaign.failedCount || 0}`}
                />
              )}
            </div>
          </div>
        </div>

        {selectedCampaignForHistory === campaign.id && (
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
                          <ContentPreview content={campaign.messageContent} t={t} />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Media Files */}
                  {Array.isArray(campaign.messageMedia) && campaign.messageMedia.length > 0 && (
                    <div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('mediaFiles') || 'Media Files'} ({campaign.messageMedia.length}):</p>
                      <div className="space-y-2">
                        {campaign.messageMedia.map((m, idx) => {
                          const MediaIcon = getMediaIcon(m);
                          const isImage = m.type && m.type.toLowerCase().startsWith('image/');
                          return (
                            <div key={idx} className="p-2 bg-white dark:bg-gray-800 rounded border border-gray-200 dark:border-gray-600">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <div className="w-8 h-8 bg-gray-100 dark:bg-gray-700 rounded flex items-center justify-center flex-shrink-0">
                                    {isImage && m.data ? (
                                      <img src={m.data} alt={m.name || m.fileName || t('mediaNumber', { number: idx + 1 })} className="w-full h-full object-cover" crossOrigin="anonymous" />
                                    ) : (
                                      <MediaIcon size={14} className="text-gray-500" />
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs font-medium text-gray-900 dark:text-gray-100 truncate">
                                      {m.name || m.fileName || t('mediaNumber', { number: idx + 1 })}
                                    </p>
                                    <p className="text-xs text-gray-500 dark:text-gray-400">
                                      {m.size ? `${(m.size / 1024 / 1024).toFixed(2)} MB` :
                                        m.fileSize ? `${(m.fileSize / 1024 / 1024).toFixed(2)} MB` :
                                          t('unknownSize')}
                                    </p>
                                  </div>
                                </div>
                                {isImage && (
                                  <button
                                    onClick={() => openImagePreview(m.data || m.preview || m.url)}
                                    className="text-blue-500 hover:text-blue-700 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/20"
                                    title={t('previewImage') || 'Preview image'}
                                  >
                                    <Eye size={12} />
                                  </button>
                                )}
                              </div>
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
            <ContactResultsSection
              campaign={campaign}
              phoneSearch={phoneSearch}
              setPhoneSearch={setPhoneSearch}
              showFailedFirst={showFailedFirst}
              setShowFailedFirst={setShowFailedFirst}
              setContactResultsPage={setContactResultsPage}
              t={t}
            />
          </div>
        )}
      </div>

      {/* Cancel Confirmation Dialog */}
      <Confirm
        isOpen={showCancelConfirm}
        onClose={() => {
          setShowCancelConfirm(false);
          setCampaignToCancel(null);
        }}
        onConfirm={() => {
          if (campaignToCancel && onCancelScheduledCampaign) {
            onCancelScheduledCampaign(campaignToCancel.id);
          }
          setShowCancelConfirm(false);
          setCampaignToCancel(null);
        }}
        title={isRunningElsewhere(campaignToCancel) ? t('cancelRunningCampaign') : t('confirmCancelCampaign') || 'Cancel Campaign'}
        message={isRunningElsewhere(campaignToCancel) ? t('cancelRunningCampaignMessage') : campaignToCancel
          ? (t('confirmCancelCampaignMessage') || `Are you sure you want to cancel the scheduled campaign "${campaignToCancel.name}"?`)
          : (t('confirmCancelCampaignMessage') || 'Are you sure you want to cancel this scheduled campaign?')
        }
        confirmText={t('cancel') || 'Cancel'}
        cancelText={t('keepCampaign') || 'Keep Campaign'}
        type="warning"
      />
    </>
  );
};

export default CampaignCard;