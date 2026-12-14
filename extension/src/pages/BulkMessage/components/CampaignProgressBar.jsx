import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Universal Progress Bar Component
 *
 * @param {Object} props
 * @param {Object} props.campaign - Campaign object with progress data (optional)
 * @param {Object} props.progress - Direct progress object with sent, total properties (optional)
 * @param {string} props.size - Size of the progress bar ('sm', 'md', 'lg')
 * @param {boolean} props.showPercentage - Whether to show percentage text
 * @param {boolean} props.showStats - Whether to show detailed statistics
 * @param {string} props.className - Additional CSS classes
 */
const CampaignProgressBar = ({
  campaign,
  progress,
  size = 'sm',
  showPercentage = false,
  showStats = false,
  className = ''
}) => {
  const { t } = useTranslation();

  // Size configurations
  const sizeConfig = {
    sm: 'h-1.5',
    md: 'h-2',
    lg: 'h-3'
  };

  const barHeight = sizeConfig[size] || sizeConfig.sm;

  // Handle direct progress object (for CSV uploads, etc.)
  if (progress) {
    const { sent = 0, total = 0 } = progress;
    const progressPercent = total > 0 ? (sent / total) * 100 : 0;

    return (
      <div className={`progress-bar ${className}`}>
        {showStats && (
          <div className="flex justify-between items-center mb-2 text-xs text-gray-600 dark:text-gray-400">
            <span>{t('progress') || 'Progress'}: {sent}/{total}</span>
            <span>{Math.round(progressPercent)}%</span>
          </div>
        )}

        <div className={`w-full bg-gray-200 dark:bg-gray-700 rounded-full ${barHeight}`}>
          <div
            className="bg-wa-green h-full rounded-full transition-all duration-300 ease-out"
            style={{ width: `${Math.min(progressPercent, 100)}%` }}
          />
        </div>

        {showPercentage && (
          <div className="text-center mt-1 text-xs text-gray-600 dark:text-gray-400">
            {Math.round(progressPercent)}%
          </div>
        )}
      </div>
    );
  }

  // Handle campaign object
  if (!campaign) return null;

  const totalContacts = campaign.contactIds?.length || 0;
  const successCount = campaign.successCount || 0;
  const failedCount = campaign.failedCount || 0;
  const totalMessages = (campaign.messageContent?.trim() ? 1 : 0) + (campaign.messageMedia?.length || 0);

  // Calculate progress based on completed messages
  let completedMessages = successCount + failedCount;
  const totalExpectedMessages = totalContacts * totalMessages;
  if (completedMessages > totalExpectedMessages) {
    completedMessages = totalExpectedMessages;
  }
  const progressPercent = totalExpectedMessages > 0 ? (completedMessages / totalExpectedMessages) * 100 : 0;

  return (
    <div className={`campaign-progress-bar ${className}`}>
      {showStats && (
        <div className="flex justify-between items-center mb-2 text-xs text-gray-600 dark:text-gray-400">
          <span>
            {successCount} {t('successful') || 'successful'}
          </span>
          <span>
            {failedCount} {t('failed') || 'failed'}
          </span>
          <span>
            {completedMessages}/{totalExpectedMessages} {t('messages') || 'messages'}
          </span>
        </div>
      )}

      <div className={`w-full bg-gray-200 dark:bg-gray-700 rounded-full ${barHeight}`}>
        <div
          className="bg-wa-green h-full rounded-full transition-all duration-300 ease-out"
          style={{ width: `${Math.min(progressPercent, 100)}%` }}
        />
      </div>

      {showPercentage && (
        <div className="text-center mt-1 text-xs text-gray-600 dark:text-gray-400">
          {progressPercent.toFixed(1)}%
        </div>
      )}

      {/* Color indicators for success/failed */}
      {!showStats && (successCount > 0 || failedCount > 0) && (
        <div className="flex gap-2 mt-2">
          {successCount > 0 && (
            <div className="flex items-center text-xs text-green-600 dark:text-green-400">
              <div className="w-2 h-2 bg-green-500 rounded-full mr-1"></div>
              {successCount} {t('successful') || 'success'}
            </div>
          )}
          {failedCount > 0 && (
            <div className="flex items-center text-xs text-red-600 dark:text-red-400">
              <div className="w-2 h-2 bg-red-500 rounded-full mr-1"></div>
              {failedCount} {t('failed') || 'failed'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CampaignProgressBar;