import React, { useState, useRef } from 'react';
import { Send, Calendar, Pause, Clock, Users, AlertTriangle, Video, Music, File, Folder, Image, Timer } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Switch from '../../../components/ui/Switch';
import CampaignProgressBar from './CampaignProgressBar';
import { getMediaCaptionText, hasMediaCaptionText } from '../utils/mediaCaption';
import { formatDateTime } from '../../../utils/localFormat';

/** Sent / succeeded / failed counts with a bar; shown while a campaign is sending. */
export const SendingProgress = ({ progress, className = 'mb-3 pb-3 border-b border-gray-200 dark:border-gray-700' }) => {
  const percent = progress.total > 0 ? (progress.sent / progress.total) * 100 : 0;
  return (
    <div className={className}>
      <div className="flex items-center gap-4">
        <div className="whitespace-nowrap text-sm font-medium tabular-nums text-gray-700 dark:text-gray-300">
          <span className="mr-3">{progress.sent}/{progress.total}</span>
          {progress.success > 0 && (
            <span className="mr-3 inline-flex items-center text-green-600 dark:text-green-400">
              <span className="mr-1">✓</span>{progress.success}
            </span>
          )}
          {progress.failed > 0 && (
            <span className="inline-flex items-center text-red-600 dark:text-red-400">
              <span className="mr-1">✗</span>{progress.failed}
            </span>
          )}
        </div>
        <div className="h-2 flex-1 rounded-full bg-gray-200 dark:bg-gray-700">
          <div className="h-2 rounded-full bg-wa-green transition-all duration-300" style={{ width: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
};

/** Warns about recipients who are not saved contacts, have no chat history or cannot be sent to. */
export const RecipientSafetyNotice = ({ summary, className = '' }) => {
  const { t } = useTranslation();
  if (!summary || (summary.highRiskCount <= 0 && summary.hardBlockedCount <= 0)) return null;
  const blocked = summary.hardBlockedCount > 0;
  return (
    <div className={`rounded-lg border p-3 ${
      blocked
        ? 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'
        : 'border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-900/20'
    } ${className}`}>
      <div className="flex items-start gap-2">
        <AlertTriangle className={`mt-0.5 h-4 w-4 flex-shrink-0 ${blocked ? 'text-red-600 dark:text-red-400' : 'text-yellow-600 dark:text-yellow-400'}`} />
        <div className={`text-xs ${blocked ? 'text-red-800 dark:text-red-200' : 'text-yellow-800 dark:text-yellow-200'}`}>
          <p className="font-medium">
            {t('recipientSafetyNotice', {
              highRisk: summary.highRiskCount,
              manual: summary.manualCount,
              nonContact: summary.nonContactCount,
              noChat: summary.noChatCount,
              hardBlocked: summary.hardBlockedCount
            })}
          </p>
          <p className="mt-1 opacity-90">
            {blocked ? t('recipientSafetyHardBlockedInline') : t('recipientSafetyGuidance')}
          </p>
        </div>
      </div>
    </div>
  );
};

/**
 * SendingControls Component
 * variant "bar": schedule, delay and test switches plus the send button (the old one-row layout).
 * variant "actions": only the send / resume / pause buttons and the confirmation dialog.
 */
const SendingControls = ({
  variant = 'bar',
  // Sending state
  isSending,
  sendingProgress,
  isPaused,
  canResume,
  selectedContactsCount,
  recipientSafetySummary,

  // Scheduling
  isScheduled,
  scheduledDateTime,
  onScheduledChange,
  onScheduledDateTimeChange,

  // Delay
  messageDelay,
  onDelayChange,

  // Test message
  sendTestMessage,
  onTestMessageChange,

  // Message content for preview
  message,
  messageType,
  mediaFile,
  mediaPreview,

  // Actions
  onSend,
  onPause,
  onResume,
  canSend = true
}) => {
  const { t } = useTranslation();
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const controlsRef = useRef(null);
  const sendButtonRef = useRef(null);
  const hasRecipientRisk = Boolean(recipientSafetySummary && (
    recipientSafetySummary.highRiskCount > 0 || recipientSafetySummary.hardBlockedCount > 0
  ));
  const hasHardBlockedRecipients = Boolean(recipientSafetySummary?.hardBlockedCount > 0);

  const handleSendClick = () => {
    if (selectedContactsCount > 10 || hasRecipientRisk) {
      setShowConfirmDialog(true);
    } else {
      onSend({ confirmedRecipientRisk: false });
    }
  };

  const handleConfirmSend = () => {
    setShowConfirmDialog(false);
    onSend({ confirmedRecipientRisk: hasRecipientRisk });
  };

  const handleCancelSend = () => {
    setShowConfirmDialog(false);
  };

  return (
    <>
      {isSending && variant === 'bar' && <SendingProgress progress={sendingProgress} />}

      {hasRecipientRisk && variant === 'bar' && (
        <RecipientSafetyNotice summary={recipientSafetySummary} className="mb-3" />
      )}


      {/* Control Buttons */}
      <div ref={controlsRef} className={variant === 'bar' ? 'flex items-center justify-between gap-3' : 'flex items-center gap-2'}>
        {/* Left: Schedule and Delay Controls */}
        {variant === 'bar' && (
        <div className="flex items-center gap-3 flex-wrap flex-1">
          {/* Scheduling Switch */}
          <Switch
            checked={isScheduled}
            onChange={onScheduledChange}
            label={
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center">
                <Clock size={14} className="mr-1" />
                {t('scheduleMessage')}
              </span>
            }
            size="sm"
          />

          {/* Scheduled DateTime Input */}
          {isScheduled && (
            <input
              type="datetime-local"
              value={scheduledDateTime}
              onChange={(e) => onScheduledDateTimeChange(e.target.value)}
              min={new Date().toISOString().slice(0, 16)}
              className="input-field text-sm py-1.5 px-2"
            />
          )}

          {/* Message Delay - only shown when not scheduled */}
          {!isScheduled && (
            <div className="flex items-center space-x-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap flex items-center">
                <Timer size={14} className="mr-1" />
                {t('delay')}:
              </label>
              <select
                value={messageDelay}
                onChange={(e) => onDelayChange(parseInt(e.target.value))}
                className="input-field text-sm min-w-[96px] py-1.5 px-2"
              >
                <option value={10}>10s</option>
                <option value={20}>20s</option>
                <option value={30}>30s</option>
                <option value={60}>1m</option>
                <option value={120}>2m</option>
                <option value={3600}>1h</option>
              </select>
            </div>
          )}

          {/* Test Message Switch - only shown when not scheduled */}
          {!isScheduled && (
            <Switch
              checked={sendTestMessage}
              onChange={onTestMessageChange}
              label={
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('testMessage')}
                </span>
              }
              size="sm"
            />
          )}
        </div>
        )}

        {/* Right: Action Buttons */}
        <div className="flex items-center gap-2">
          {/* Resume button */}
          {canResume && !isSending && (
            <button
              ref={sendButtonRef}
              onClick={onResume}
              className="btn-primary flex items-center px-3 py-1.5 text-sm"
            >
              <Send size={14} className="mr-2" />
              {t('resume')}
            </button>
          )}

          {/* Send/Schedule button */}
          {!canResume && (
            <button
              ref={sendButtonRef}
              onClick={handleSendClick}
              disabled={!canSend || isSending || selectedContactsCount === 0}
              className={`btn-primary flex items-center whitespace-nowrap text-sm disabled:cursor-not-allowed disabled:opacity-50 ${variant === 'actions' ? 'h-10 rounded-xl px-5' : 'px-4 py-1.5'}`}
            >
              {isSending ? (
                <>
                  <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full mr-2" />
                  {isPaused ? t('pausing') : t('sending')}
                </>
              ) : (
                <>
                  {isScheduled ? <Calendar size={14} className="mr-2" /> : <Send size={14} className="mr-2" />}
                  {variant === 'actions'
                    ? (isScheduled ? t('bsScheduleSend') : t('bsStartSend'))
                    : (isScheduled ? t('schedule') : t('send'))}
                </>
              )}
            </button>
          )}

          {/* Pause button when sending */}
          {isSending && (
            <button
              onClick={onPause}
              disabled={isPaused}
              className="flex items-center px-2 py-1.5 bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-200 border border-yellow-300 dark:border-yellow-600 rounded-lg hover:bg-yellow-200 dark:hover:bg-yellow-900/50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              title={t('pause')}
            >
              <Pause size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Confirmation Dialog */}
      {showConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              {/* Header */}
              <div className="flex items-center space-x-3 mb-4">
                <div className="w-10 h-10 bg-yellow-100 dark:bg-yellow-900 rounded-full flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5 text-yellow-600 dark:text-yellow-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t('confirmBulkSend')}
                </h3>
              </div>

              {/* Warning Message */}
              <div className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg p-4 mb-4">
                <p className="text-sm text-yellow-800 dark:text-yellow-200">
                  <strong>{t('warning')}:</strong> {t('bulkSendWarning', { count: selectedContactsCount })}
                </p>
                <p className="mt-2 text-xs text-yellow-700 dark:text-yellow-300">
                  {t('bulkSendSafetyNotice')}
                </p>
              </div>

              {hasRecipientRisk && (
                <div className={`rounded-lg p-4 mb-4 border ${
                  hasHardBlockedRecipients
                    ? 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800'
                    : 'bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800'
                }`}>
                  <p className={`text-sm font-medium ${
                    hasHardBlockedRecipients
                      ? 'text-red-800 dark:text-red-200'
                      : 'text-yellow-800 dark:text-yellow-200'
                  }`}>
                    {t('recipientSafetyReviewTitle')}
                  </p>
                  <dl className={`mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs ${
                    hasHardBlockedRecipients
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-yellow-700 dark:text-yellow-300'
                  }`}>
                    <div>{t('recipientSafetyHighRisk')}: {recipientSafetySummary.highRiskCount}</div>
                    <div>{t('recipientSafetyManual')}: {recipientSafetySummary.manualCount}</div>
                    <div>{t('recipientSafetyNonContact')}: {recipientSafetySummary.nonContactCount}</div>
                    <div>{t('recipientSafetyNoChat')}: {recipientSafetySummary.noChatCount}</div>
                    <div>{t('recipientSafetyBlocked')}: {recipientSafetySummary.blockedCount}</div>
                    <div>{t('recipientSafetySpam')}: {recipientSafetySummary.spamCount}</div>
                  </dl>
                  <p className={`mt-2 text-xs ${
                    hasHardBlockedRecipients
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-yellow-700 dark:text-yellow-300'
                  }`}>
                    {hasHardBlockedRecipients ? t('recipientSafetyHardBlockedInline') : t('recipientSafetyGuidance')}
                  </p>
                </div>
              )}

              {/* Recipients Info */}
              <div className="mb-4">
                <div className="flex items-center space-x-2 mb-2">
                  <Users className="w-4 h-4 text-gray-600 dark:text-gray-400" />
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('recipients')}: {selectedContactsCount}
                  </span>
                </div>
                {isScheduled && scheduledDateTime && (
                  <div className="flex items-center space-x-2 mb-2">
                    <Calendar className="w-4 h-4 text-gray-600 dark:text-gray-400" />
                    <span className="text-sm text-gray-600 dark:text-gray-400">
                      {t('scheduledFor')}: {formatDateTime(scheduledDateTime)}
                    </span>
                  </div>
                )}
              </div>

              {/* Message Preview */}
              <div className="mb-6">
                <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
                  {t('messagePreview')}
                </h4>
                <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 border border-gray-200 dark:border-gray-600">

                  {/* Media Section */}
                  {mediaFile && (
                    <div className="mb-4 pb-4 border-b border-gray-200 dark:border-gray-600">
                      <h5 className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-2">{t('media')}</h5>
                      <div className="space-y-2">
                        {Array.isArray(mediaFile) ?
                          // Multiple media files
                          mediaFile.map((file, index) => (
                            <div key={index} className="flex items-start space-x-3 p-2 bg-white dark:bg-gray-800 rounded-lg">
                              {/* Media Icon */}
                              <div className="w-10 h-10 bg-gray-200 dark:bg-gray-700 rounded-lg flex items-center justify-center flex-shrink-0">
                                {file.type?.startsWith('image/') ? (
                                  <Image size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : file.type?.startsWith('video/') ? (
                                  <Video size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : file.type?.startsWith('audio/') ? (
                                  <Music size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : (
                                  <File size={16} className="text-gray-600 dark:text-gray-400" />
                                )}
                              </div>

                              {/* Media Info */}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                                  {file.name || file.fileName || t('mediaNumber', { number: index + 1 })}
                                </p>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                  {file.size ? `${(file.size / 1024 / 1024).toFixed(2)} MB` :
                                   file.fileSize ? `${(file.fileSize / 1024 / 1024).toFixed(2)} MB` :
                                   t('unknownSize')}
                                </p>
                                {hasMediaCaptionText(file.caption) && (
                                  <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 italic">
                                    {getMediaCaptionText(file.caption)}
                                  </p>
                                )}
                              </div>

                              {/* Media Preview (for images) */}
                              {file.type?.startsWith('image/') && (
                                <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-lg flex-shrink-0 overflow-hidden">
                                  {file.data ? (
                                    // Use base64 data first (most reliable)
                                    <img
                                      src={file.data}
                                      alt={file.name || file.fileName}
                                      className="w-full h-full object-cover"
                                      crossOrigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : file.preview ? (
                                    // Then try preview
                                    <img
                                      src={file.preview}
                                      alt={file.name || file.fileName}
                                      className="w-full h-full object-cover"
                                      crossOrigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : file.url ? (
                                    // Finally try url (may fail due to CORS)
                                    <img
                                      src={file.url}
                                      alt={file.name || file.fileName}
                                      className="w-full h-full object-cover"
                                      crossOrigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                      <Image size={20} className="text-gray-400" />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          ))
                        :
                          // Single media file
                          (
                            <div className="flex items-start space-x-3 p-2 bg-white dark:bg-gray-800 rounded-lg">
                              {/* Media Icon */}
                              <div className="w-10 h-10 bg-gray-200 dark:bg-gray-700 rounded-lg flex items-center justify-center flex-shrink-0">
                                {mediaFile.type?.startsWith('image/') ? (
                                  <Image size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : mediaFile.type?.startsWith('video/') ? (
                                  <Video size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : mediaFile.type?.startsWith('audio/') ? (
                                  <Music size={16} className="text-gray-600 dark:text-gray-400" />
                                ) : (
                                  <File size={16} className="text-gray-600 dark:text-gray-400" />
                                )}
                              </div>

                              {/* Media Info */}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                                  {mediaFile.name || mediaFile.fileName || t('mediaFile')}
                                </p>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                  {mediaFile.size ? `${(mediaFile.size / 1024 / 1024).toFixed(2)} MB` :
                                   mediaFile.fileSize ? `${(mediaFile.fileSize / 1024 / 1024).toFixed(2)} MB` :
                                   t('unknownSize')}
                                </p>
                                {hasMediaCaptionText(mediaFile.caption) && (
                                  <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 italic">
                                    {getMediaCaptionText(mediaFile.caption)}
                                  </p>
                                )}
                              </div>

                              {/* Media Preview (for images) */}
                              {mediaFile.type?.startsWith('image/') && (
                                <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-lg flex-shrink-0 overflow-hidden">
                                  {mediaFile.data ? (
                                    // Use base64 data first (most reliable)
                                    <img
                                      src={mediaFile.data}
                                      alt={mediaFile.name || mediaFile.fileName}
                                      className="w-full h-full object-cover"
                                      crossorigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : mediaFile.preview ? (
                                    // Then try preview
                                    <img
                                      src={mediaFile.preview}
                                      alt={mediaFile.name || mediaFile.fileName}
                                      className="w-full h-full object-cover"
                                      crossOrigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : mediaPreview || mediaFile.url ? (
                                    // Finally try url/preview (may fail due to CORS)
                                    <img
                                      src={mediaPreview || mediaFile.url}
                                      alt={mediaFile.name || mediaFile.fileName}
                                      className="w-full h-full object-cover"
                                      crossOrigin="anonymous"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                      <Image size={20} className="text-gray-400" />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        }
                      </div>
                    </div>
                  )}

                  {/* Text Section */}
                  {message && (
                    <div>
                      <h5 className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-2">{t('message')}</h5>
                      <div className="p-2 bg-white dark:bg-gray-800 rounded-lg">
                        <p className="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">
                          {message}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Show empty state if no media and no message */}
                  {!mediaFile && !message && (
                    <div className="text-center py-4 text-gray-500 dark:text-gray-400 text-sm">
                      {t('noMessageContent')}
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex space-x-3">
                <button
                  onClick={handleCancelSend}
                  className="flex-1 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
                >
                  {t('cancel')}
                </button>
                <button
                  onClick={handleConfirmSend}
                  className="flex-1 px-4 py-2 text-sm font-medium text-white bg-wa-green rounded-lg hover:bg-wa-green-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-wa-green"
                >
                  {isScheduled ? t('confirmSchedule') : t('confirmSend')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default SendingControls;
