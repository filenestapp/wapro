import React from 'react';
import { MessageSquare, List, Calendar, Eye, Plus, X, Sparkles } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Switch from '../../../components/ui/Switch';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';

// Import specialized editors from common components
import { ListMessageEditor, EventMessageEditor } from '../../../components/ui/messageEditors';
import MediaUploader from './MediaUploader';
import { placeholderArray } from '../../../utils/functions';

/**
 * MessageEditor Component
 * Complete message editor with support for text, list, event messages
 * Including random text mode, media upload, and placeholder insertion
 */
const MessageEditor = ({
  // Message state
  messageType,
  messageContent,
  messageMedia,
  isRandomTextMode,
  randomTexts,
  isGeneratingVariations,
  fileInputRef,
  onMessageTypeChange,
  onMessageContentChange,
  onRandomTextModeChange,

  // List message
  listConfig,
  onListConfigChange,
  onListAddSection,
  onListRemoveSection,
  onListUpdateSection,
  onListAddRow,
  onListRemoveRow,
  onListUpdateRow,

  // Event message
  eventConfig,
  startTimeMode,
  endTimeMode,
  startTimeRelative,
  endTimeRelative,
  onEventConfigChange,
  onStartTimeModeChange,
  onEndTimeModeChange,
  onStartTimeRelativeChange,
  onEndTimeRelativeChange,

  // Event validation
  eventTimeError,
  onValidateEventTimes,

  // Random text
  onAddRandomText,
  onRemoveRandomText,
  onUpdateRandomText,
  onGenerateVariations,

  // Media
  onMediaUpload,
  onRemoveMedia,
  onUpdateMediaCaption,
  onToggleCaptionVariationMode,
  onUpdateCaptionVariation,
  onAddCaptionVariation,
  onRemoveCaptionVariation,
  onGenerateCaptionVariations,
  onLibraryMediaAdd,

  // Preview
  onPreview,
  onImagePreview,
  hasPlaceholders,
  showImagePreview,
  previewImageUrl,
  previewingMedia,
  closeImagePreview
}) => {
  const { t } = useTranslation();

  // Placeholders for insertion
  const placeholders = placeholderArray;

  const handlePlaceholderClick = (placeholder) => {
    const textarea = document.getElementById('bulk-message-content-textarea');
    if (textarea) {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = messageContent;
      const newText = text.substring(0, start) + placeholder + text.substring(end);
      onMessageContentChange(newText);

      // Set cursor position after placeholder
      setTimeout(() => {
        textarea.selectionStart = textarea.selectionEnd = start + placeholder.length;
        textarea.focus();
      }, 0);
    }
  };

  return (
    <div className="mb-4">
      {/* Message Type Tabs */}
      <div className="mb-3">
        <UnifiedTabs
          tabs={[
            {
              key: 'text',
              label: t('textMessageShort'),
              icon: <MessageSquare size={16} />
            },
            {
              key: 'list',
              label: t('listMessageShort'),
              icon: <List size={16} />
            },
            {
              key: 'event',
              label: t('eventMessageShort'),
              icon: <Calendar size={16} />
            }
          ]}
          activeTab={messageType}
          onTabChange={onMessageTypeChange}
          style="underline"
        />
      </div>

      {/* Text Message Content */}
      {messageType === 'text' && (
        <>
          <div className="mb-1">
            <div className="flex items-center justify-between">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('messageContent')} {messageMedia.length === 0 && '*'}
              </label>

              {/* Random Text Mode Toggle moved to header line */}
              <label className="flex items-center cursor-pointer">
                <span className="text-xs text-gray-600 dark:text-gray-400 mr-2">
                  {t('randomTextMode')}
                </span>
                <Switch
                  checked={isRandomTextMode}
                  onChange={onRandomTextModeChange}
                  size="sm"
                />
              </label>
            </div>
          </div>

          {!isRandomTextMode ? (
            <>
              {/* Placeholder Buttons */}
              <div className="mb-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {t('clickToInsertPlaceholder') || 'Click to insert placeholders:'}
                  </p>

                  {/* Preview Button moved here */}
                  <button
                    onClick={onPreview}
                    className="flex items-center space-x-1 px-2 py-1 text-xs text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] dark:hover:text-white transition-colors"
                    title={t('previewMessage')}
                  >
                    <Eye size={14} />
                    <span>{t('preview')}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {placeholders.map((placeholder) => (
                    <button
                      key={placeholder.key}
                      type="button"
                      onClick={() => handlePlaceholderClick(`{${placeholder.key}}`)}
                      className="p-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors border border-gray-300 dark:border-gray-600"
                      title={`${t('insertPlaceholder') || 'Insert'} {${placeholder.key}}`}
                    >
                      {`{${placeholder.key}}`}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                id="bulk-message-content-textarea"
                value={messageContent}
                onChange={(e) => onMessageContentChange(e.target.value)}
                className="input-field"
                rows="6"
                placeholder={messageMedia.length > 0 ? 'Optional text message (will be sent before media files)...' : t('enterMessageContent')}
                required={messageMedia.length === 0}
              />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {t('usePlaceholders')}
              </p>
            </>
          ) : (
            <>
              {/* Random Text Mode - Multiple Inputs */}
              <div className="space-y-3 mt-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {t('randomTextModeHelp')}
                  </p>
                </div>

                {randomTexts.map((text, index) => (
                  <div key={index} className="flex items-start space-x-2">
                    <div className="flex-1">
                      <textarea
                        value={text}
                        onChange={(e) => onUpdateRandomText(index, e.target.value)}
                        placeholder={`${t('textVariation')} ${index + 1}`}
                        rows={3}
                        className="input-field"
                      />
                    </div>
                    {randomTexts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveRandomText(index)}
                        className="p-2 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors"
                        title={t('remove') || 'Remove'}
                      >
                        <X size={20} />
                      </button>
                    )}
                  </div>
                ))}

                <button
                  type="button"
                  onClick={onAddRandomText}
                  className="inline-flex items-center px-3 py-2 text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  <Plus size={16} className="mr-1" />
                  {t('addTextVariation')}
                </button>

                <button
                  type="button"
                  onClick={onGenerateVariations}
                  disabled={isGeneratingVariations}
                  className="ml-2 inline-flex items-center px-3 py-2 text-sm bg-wa-green text-white rounded-lg hover:bg-wa-green-dark disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
                >
                  {isGeneratingVariations ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      {t('generating') || 'Generating...'}
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} className="mr-1" />
                      {t('generateVariations') || 'Generate Variations'}
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {/* List Message Content */}
      {messageType === 'list' && (
        <ListMessageEditor
          listConfig={listConfig}
          onConfigChange={onListConfigChange}
          onAddSection={onListAddSection}
          onRemoveSection={onListRemoveSection}
          onUpdateSection={onListUpdateSection}
          onAddRow={onListAddRow}
          onRemoveRow={onListRemoveRow}
          onUpdateRow={onListUpdateRow}
        />
      )}

      {/* Event Message Content */}
      {messageType === 'event' && (
        <EventMessageEditor
          eventConfig={eventConfig}
          startTimeMode={startTimeMode}
          endTimeMode={endTimeMode}
          startTimeRelative={startTimeRelative}
          endTimeRelative={endTimeRelative}
          onConfigChange={onEventConfigChange}
          onStartTimeModeChange={onStartTimeModeChange}
          onEndTimeModeChange={onEndTimeModeChange}
          onStartTimeRelativeChange={onStartTimeRelativeChange}
          onEndTimeRelativeChange={onEndTimeRelativeChange}
        eventTimeError={eventTimeError}
        onValidateEventTimes={onValidateEventTimes}
        />
      )}

      {/* Media Upload */}
      <MediaUploader
        messageMedia={messageMedia}
        onMediaUpload={onMediaUpload}
        onRemoveMedia={onRemoveMedia}
        onUpdateCaption={onUpdateMediaCaption}
        onPreview={onImagePreview}
        fileInputRef={fileInputRef}
        onLibraryMediaAdd={onLibraryMediaAdd}
        onToggleCaptionVariationMode={onToggleCaptionVariationMode}
        onUpdateCaptionVariation={onUpdateCaptionVariation}
        onAddCaptionVariation={onAddCaptionVariation}
        onRemoveCaptionVariation={onRemoveCaptionVariation}
        onGenerateCaptionVariations={onGenerateCaptionVariations}
      />

      {/* Image Preview Modal */}
      {showImagePreview && previewImageUrl && (
        <div
          className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50"
          onClick={closeImagePreview}
        >
          <div className="relative max-w-4xl max-h-4xl p-4 w-full flex flex-col">
            <button
              onClick={closeImagePreview}
              className="absolute top-2 right-2 text-white bg-black bg-opacity-50 rounded-full p-2 hover:bg-opacity-75 z-10"
              title={t('closePreview')}
            >
              <X size={20} />
            </button>
            <img
              src={previewImageUrl}
              alt={t('preview')}
              className="max-w-full max-h-[70vh] object-contain rounded-lg"
              crossOrigin="anonymous"
              onClick={(e) => e.stopPropagation()}
            />
            {/* Caption display */}
            {previewingMedia && previewingMedia.caption && (
              <div className="mt-4 bg-white dark:bg-gray-800 rounded-lg p-4 max-h-[20vh] overflow-y-auto">
                {(() => {
                  // Handle different caption formats
                  let captionDisplay = null;
                  const media = previewingMedia;

                  if (typeof media.caption === 'string') {
                    // Legacy format: caption is a string
                    captionDisplay = media.caption || null;
                  } else if (media.caption.type === 'single') {
                    // New single mode: { type: 'single', value: string }
                    captionDisplay = media.caption.value || null;
                  } else if (media.caption.type === 'random' && Array.isArray(media.caption.value)) {
                    // Variations mode: { type: 'random', value: string[] }
                    const variations = media.caption.value.filter(v => v.trim());
                    if (variations.length > 0) {
                      return (
                        <div className="space-y-2">
                          <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                            {t('captionVariations')}:
                          </p>
                          {variations.map((variation, i) => (
                            <div key={i} className="text-sm text-gray-600 dark:text-gray-400">
                              <span className="font-medium">{t('variation')} {i + 1}:</span> {variation}
                            </div>
                          ))}
                        </div>
                      );
                    }
                  }

                  if (captionDisplay) {
                    return (
                      <div>
                        <p className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1">
                          {t('caption')}:
                        </p>
                        <p className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap">
                          {captionDisplay}
                        </p>
                      </div>
                    );
                  }

                  return null;
                })()}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default MessageEditor;
