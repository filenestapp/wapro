import { File, Folder, Music } from 'lucide-react';
import { debugLogger } from '../../../utils/debug';
import React, { useEffect, useState } from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';
import { contactService } from '../../../services/contactService';
import { whatsappService } from '../../../services/whatsapp';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { formatDateTime } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

/**
 * Media Preview Modal Component
 * Preview media file in full size with details
 */
const MediaPreviewModal = ({ isOpen, media, onClose, onEdit, onDelete, availableTags = [] }) => {
  const [imageError, setImageError] = useState(false);
  const [contactName, setContactName] = useState('');
  const { t } = useTranslation();

  useEffect(() => {
    let isActive = true;
    const loadContactName = async () => {
      if (!media?.chatId) {
        setContactName('');
        return;
      }
      try {
        const contact = await contactService.get(media.chatId);
        if (!isActive) return;
        const name = contact ? GetDisplayNameFromContact(contact.contactInfo) : '';
        setContactName(name || media.chatId);
      } catch (error) {
        debugLogger.warn('Failed to load contact name for chat', media.chatId, error);
        if (isActive) {
          setContactName(media.chatId);
        }
      }
    };
    loadContactName();
    return () => {
      isActive = false;
    };
  }, [media]);

  const handleOpenChat = async () => {
    if (!media?.chatId) return;
    try {
      await whatsappService.request('OPEN_CHAT', {
        chatId: media.chatId,
        messageId: media.messageId
      });
    } catch (error) {
      debugLogger.warn('Failed to open chat', error);
    }
  };

  const formatFileSize = (bytes) => {
    if (bytes === 0) return `0 ${t('unitBytes')}`;
    const k = 1024;
    const sizes = [t('unitBytes'), t('unitKB'), t('unitMB'), t('unitGB')];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const renderMediaPreview = () => {
    if (media.type === 'image' && media.url && !imageError) {
      return (
        <div className="flex items-center justify-center bg-gray-100 dark:bg-gray-900 rounded-lg p-4">
          <img
            src={media.url}
            alt={media.name}
            crossOrigin="anonymous"
            className="max-w-full max-h-[60vh] object-contain rounded"
            onError={() => setImageError(true)}
          />
        </div>
      );
    }

    if (media.type === 'video' && media.url) {
      return (
        <div className="flex items-center justify-center bg-gray-100 dark:bg-gray-900 rounded-lg p-4">
          <video
            src={media.url}
            controls
            crossOrigin="anonymous"
            className="max-w-full max-h-[60vh] rounded"
          />
        </div>
      );
    }

    if (media.type === 'audio' && media.url) {
      return (
        <div className="flex items-center justify-center bg-gray-100 dark:bg-gray-900 rounded-lg p-8">
            <div className="text-center">
              <div className="text-6xl mb-4"><Music /></div>
            <audio src={media.url} controls crossOrigin="anonymous" className="w-full max-w-md" />
            </div>
        </div>
      );
    }

    // Default for documents and other types
    return (
      <div className="flex items-center justify-center bg-gray-100 dark:bg-gray-900 rounded-lg p-8">
        <div className="text-center">
          <div className="text-6xl mb-4">
            {media.type === 'document' ? <File /> : <Folder />}
          </div>
          <p className="text-gray-600 dark:text-gray-400">
            {t('previewNotAvailable')}
          </p>
          {media.url && (
            <button
              onClick={() => window.open(media.url, '_blank')}
              className="mt-4 btn-primary"
            >
              {t('openFile')}
            </button>
          )}
        </div>
      </div>
    );
  };

  if (!media) return null;

  const footer = (
    <div className="flex items-center justify-end gap-3">
      <button
        onClick={() => onEdit(media)}
        className="px-4 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors flex items-center gap-2"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
        {t('edit')}
      </button>

      <button
        onClick={() => onDelete(media)}
        className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors flex items-center gap-2"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
        </svg>
        {t('delete')}
      </button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen && !!media}
      onClose={onClose}
      title={media.name}
      size="xl"
      footer={footer}
    >
      <div className="space-y-6">
        {renderMediaPreview()}

        <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
          <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-4">
            {t('fileDetails')}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('originalName')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1 truncate">{media.originalName}</dd>
            </div>

            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('type')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{valueLabel('mediaType', media.type, t)}</dd>
            </div>

            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('size')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{formatFileSize(media.size)}</dd>
            </div>

            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('mimeType')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{media.mimeType}</dd>
            </div>

            {media.chatId && (
              <div>
                <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('chatId')}</dt>
                <dd className="text-sm text-wa-green dark:text-[#B9A8FF] mt-1 break-all">
                  <button
                    type="button"
                    onClick={handleOpenChat}
                    className="underline decoration-dotted"
                  >
                    {contactName || media.chatId}
                  </button>
                </dd>
              </div>
            )}

            {/* {media.messageId && (
              <div>
                <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('messageId')}</dt>
                <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1 font-mono break-all">{media.messageId}</dd>
              </div>
            )} */}

            {media.width && media.height && (
              <div>
                <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('dimensions')}</dt>
                <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{media.width} × {media.height}</dd>
              </div>
            )}

            {/* {media.duration && (
              <div>
                <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('duration')}</dt>
                <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{Math.round(media.duration)}s</dd>
              </div>
            )} */}

            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('created')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">
                {formatDateTime(media.createdAt)}
              </dd>
            </div>

            <div>
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('modified')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">
                {formatDateTime(media.updatedAt)}
              </dd>
            </div>

            {/* {media.usedCount && (
              <div>
                <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('usedCount')}</dt>
                <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{media.usedCount} times</dd>
              </div>
            )} */}
          </div>

          {media.tags && media.tags.length > 0 && (
            <div className="mt-4">
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('tags')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">
                <div className="flex flex-wrap gap-1">
                  {media.tags.map((tagName, index) => {
                    const tag = availableTags.find(t => t.name === tagName);
                    const tagColor = tag?.color || '#3b82f6';
                    return (
                      <span
                        key={index}
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium text-white border border-gray-300 dark:border-gray-600"
                        style={{ backgroundColor: tagColor }}
                        title={tag ? `${tagName} (${t('tagUsageCount', { count: tag.usageCount || 0 })})` : tagName}
                      >
                        {tagName}
                        {tag && tag.usageCount > 0 && (
                          <span className="ml-1 opacity-75 text-xs">
                            ({tag.usageCount})
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </dd>
            </div>
          )}

          {media.description && (
            <div className="mt-4">
              <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">{t('description')}</dt>
              <dd className="text-sm text-gray-900 dark:text-gray-100 mt-1">{media.description}</dd>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default MediaPreviewModal;
