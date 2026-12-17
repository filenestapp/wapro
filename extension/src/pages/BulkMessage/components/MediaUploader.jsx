import React, { useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Upload, FileIcon, ZoomIn, X, FolderOpen, Video, Play, Image, Music, Sparkles } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import MediaLibrarySelector from '../../../components/MediaLibrarySelector';

/**
 * MediaUploader Component
 * Handles media upload with preview and caption editing
 */
const MediaUploader = ({
  messageMedia,
  onMediaUpload,
  onRemoveMedia,
  onUpdateCaption,
  onPreview,
  fileInputRef,
  onLibraryMediaAdd,
  // Caption variation props
  onToggleCaptionVariationMode,
  onUpdateCaptionVariation,
  onAddCaptionVariation,
  onRemoveCaptionVariation,
  onGenerateCaptionVariations
}) => {
  const { t } = useTranslation();
  const [showMediaLibrary, setShowMediaLibrary] = useState(false);

  const getMediaIcon = (mimeType) => {
    if (mimeType.startsWith('image/')) return <Image className="text-wa-green dark:text-[#B9A8FF]" />;
    if (mimeType.startsWith('video/')) return <Video className="text-wa-green dark:text-[#B9A8FF]" />;
    if (mimeType.startsWith('audio/')) return <Music className="text-purple-600" />;
    if (mimeType === 'application/pdf') return <FileIcon className="text-red-600" />;
    return <FileIcon className="text-gray-600" />;
  };

  const truncateFilename = (filename, maxLength = 30) => {
    if (filename.length <= maxLength) return filename;
    return filename.substring(0, maxLength - 3) + '...';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const validFiles = files.filter(file =>
      file.type.match(/^(image|video|audio)/) || file.type === 'application/pdf'
    );

    if (validFiles.length > 0) {
      const mockEvent = { target: { files: validFiles } };
      onMediaUpload(mockEvent);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.currentTarget.classList.add('border-wa-green', 'bg-wa-green/5');
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.currentTarget.classList.remove('border-wa-green', 'bg-wa-green/5');
  };

  const handleMediaLibrarySelect = async (selectedFiles) => {
    const mediaFiles = Array.isArray(selectedFiles) ? selectedFiles : [selectedFiles];

    if (!onLibraryMediaAdd) {
      debugLogger.warn('onLibraryMediaAdd handler is missing. Selected media will be ignored.');
      setShowMediaLibrary(false);
      return;
    }

    try {
      await onLibraryMediaAdd(mediaFiles);
    } catch (error) {
      debugLogger.error('Failed to import media from library:', error);
    } finally {
      setShowMediaLibrary(false);
    }
  };

  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        {t('mediaFilesOptional')}
      </label>

      <div
        className={`relative border-2 border-dashed rounded-lg p-6 transition-colors ${
          messageMedia.length > 0
            ? 'border-wa-green/40 bg-[#F3F0FF]/60 dark:bg-[#7C63F7]/10'
            : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
        }`}
        onClick={() => {
          if (messageMedia.length === 0) {
            fileInputRef.current?.click();
          }
        }}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*,audio/*,application/pdf"
          multiple
          onChange={onMediaUpload}
          className="hidden"
          id="media-upload"
        />

        {messageMedia.length > 0 ? (
          <div className="space-y-3">
            {messageMedia.map((media) => (
              <div key={media.id} className="flex items-start space-x-3 p-3 bg-white dark:bg-gray-700 rounded-lg border">
                <div className="flex-shrink-0 pt-1">
                  {getMediaIcon(media.type)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-2 mb-2">
                    <p className="font-medium text-[#16132B] dark:text-gray-100 truncate flex-1" title={media.name}>
                      {truncateFilename(media.name)}
                    </p>
                    {media.type.startsWith('image/') && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onPreview(media); // Pass full media object instead of just data
                        }}
                        className="text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-1"
                        title={t('previewImage')}
                      >
                        <ZoomIn size={14} />
                      </button>
                    )}
                  </div>

                  {/* Caption Input - Single or Variations */}
                  {(!media.caption || typeof media.caption === 'string' || media.caption.type === 'single') ? (
                    <div className="space-y-2">
                      <textarea
                        rows="2"
                        value={
                          !media.caption || typeof media.caption === 'string'
                            ? media.caption || ''
                            : media.caption?.value || ''
                        }
                        onChange={(e) => {
                          e.stopPropagation();
                          // Support both old and new caption formats
                          if (!media.caption || typeof media.caption === 'string') {
                            onUpdateCaption(media.id, e.target.value);
                          } else {
                            onUpdateCaption(media.id, e.target.value);
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="w-full px-3 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                        placeholder={t('addCaptionForMedia')}
                      />
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCaptionVariationMode(media.id);
                        }}
                        className="text-xs text-wa-green hover:text-wa-green-dark underline"
                      >
                        {t('enableVariations')}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-600 dark:text-gray-400">
                          {t('variations')} ({Array.isArray(media.caption.value) ? media.caption.value.length : 0})
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleCaptionVariationMode(media.id);
                          }}
                          className="text-xs text-gray-500 hover:text-gray-700 underline"
                        >
                          {t('singleMode')}
                        </button>
                      </div>
                      {Array.isArray(media.caption.value) && media.caption.value.map((captionVariation, index) => (
                        <div key={index} className="flex items-center space-x-2">
                          <textarea
                            rows="1"
                            value={captionVariation}
                            onChange={(e) => {
                              e.stopPropagation();
                              onUpdateCaptionVariation(media.id, index, e.target.value);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="flex-1 px-3 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                            placeholder={`${t('variation')} ${index + 1}`}
                          />
                          {media.caption.value.length > 1 && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveCaptionVariation(media.id, index);
                              }}
                              className="text-red-500 hover:text-red-700 p-1"
                              title={t('remove') || 'Remove'}
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                      <div className="flex items-center space-x-3">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddCaptionVariation(media.id);
                          }}
                          className="text-xs text-wa-green hover:text-wa-green-dark underline"
                        >
                          + {t('addVariation')}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onGenerateCaptionVariations(media.id);
                          }}
                          className="text-xs text-wa-green hover:text-wa-green-dark flex items-center gap-1"
                          title={t('autoGenerate')}
                        >
                          <Sparkles size={12} />
                          {t('auto')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveMedia(media.id);
                  }}
                  className="text-red-500 hover:text-red-700 p-1 flex-shrink-0"
                  title={t('removeMedia')}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            <div className="text-center border-t dark:border-gray-600 pt-3 mt-3 space-y-2">
              <div className="flex justify-center gap-4">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  className="text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 underline"
                >
                  {t('clickToAddMoreFiles')}
                </button>
                <span className="text-gray-400 dark:text-gray-500">|</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMediaLibrary(true);
                  }}
                  className="text-sm text-wa-green dark:text-[#B9A8FF] hover:text-wa-green-dark dark:hover:text-white underline flex items-center gap-1"
                >
                  <FolderOpen size={14} />
                  {t('browseLibrary')}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center">
            <Upload size={32} className="mx-auto text-gray-400 mb-2" />
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-1">
              <span className="font-medium">{t('clickToUpload')}</span> {t('dragAndDrop')}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-500 mb-3">
              {t('multipleFilesSupported')}
            </p>
            <div className="flex justify-center gap-4">
              {/* <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="text-sm text-wa-green hover:text-wa-green-dark underline"
              >
                {t('chooseFiles')}
              </button>
              <span className="text-gray-400 dark:text-gray-500">|</span> */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowMediaLibrary(true);
                }}
                className="text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 underline flex items-center gap-1"
              >
                <FolderOpen size={14} />
                {t('browseLibrary')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Media Library Selector */}
      <MediaLibrarySelector
        isOpen={showMediaLibrary}
        onClose={() => setShowMediaLibrary(false)}
        onSelect={handleMediaLibrarySelect}
        multiple={true}
        allowedTypes={['image', 'video', 'audio', 'document']}
      />
    </div>
  );
};

export default MediaUploader;
