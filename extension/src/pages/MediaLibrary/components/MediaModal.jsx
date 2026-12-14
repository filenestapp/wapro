import React, { useEffect, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';
import { contactService } from '../../../services/contactService';
import { whatsappService } from '../../../services/whatsapp';
import TagSelector from './TagSelector';
import { tagService } from '../../../services/tagService';

/**
 * Media Modal Component
 * Add/Edit media file modal
 */
const MediaModal = ({ media, isOpen, mediaService, showAlert, onClose, onSave }) => {
  const { t } = useTranslation();
  const [formData, setFormData] = useState({
    name: media?.name || '',
    description: media?.description || '',
    tags: media?.tags || []
  });
  const [contactName, setContactName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableTags, setAvailableTags] = useState([]);

  const fileInputRef = useRef(null);

  const isEdit = !!media;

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
        setContactName(
          contact?.contactInfo?.displayName ||
          contact?.contactInfo?.name ||
          media.chatId
        );
      } catch (error) {
        debugLogger.warn('Failed to load contact name for chat', media.chatId, error);
        if (isActive) {
          setContactName(media.chatId);
        }
      }
    };

    const loadTags = async () => {
      try {
        const tags = await tagService.list();
        if (isActive) {
          setAvailableTags(tags);
        }
      } catch (error) {
        debugLogger.error('Failed to load tags:', error);
        if (isActive) {
          setAvailableTags([]);
        }
      }
    };

    loadContactName();
    loadTags();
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

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.name.trim()) {
      showAlert({
        title: t('uploadError'),
        message: t('mediaNameRequired'),
        type: 'error'
      });
      return;
    }

    try {
      setIsSubmitting(true);

      const updateData = {
        name: formData.name.trim(),
        description: formData.description.trim() || undefined,
        tags: formData.tags
      };

      if (isEdit) {
        await mediaService.update(media.id, updateData);
      }

      showAlert({
        title: t('success'),
        message: t('mediaFileActionSuccess', { action: isEdit ? t('updated') : t('added') }),
        type: 'success'
      });

      onSave();
    } catch (error) {
      debugLogger.error('Failed to save media:', error);
      showAlert({
        title: t('error'),
        message: t('mediaFileActionFailed', { action: isEdit ? t('update') : t('add') }),
        type: 'error'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTagAdd = async (mediaId, tagName) => {
    try {
      // Update local form state
      setFormData(prev => ({
        ...prev,
        tags: [...new Set([...prev.tags, tagName])]
      }));

      // If editing existing media, update tag usage immediately
      if (isEdit && mediaId) {
        try {
          await tagService.addTagToMedia(mediaId, tagName);
          // Reload tags to get updated usage counts
          const updatedTags = await tagService.list();
          setAvailableTags(updatedTags);
        } catch (usageError) {
          debugLogger.warn('Failed to update tag usage:', usageError);
        }
      }
    } catch (error) {
      debugLogger.error('Failed to add tag:', error);
    }
  };

  const handleTagRemove = async (mediaId, tagName) => {
    try {
      // Update local form state
      setFormData(prev => ({
        ...prev,
        tags: prev.tags.filter(tag => tag !== tagName)
      }));

      // If editing existing media, update tag usage immediately
      if (isEdit && mediaId) {
        try {
          await tagService.removeTagFromMedia(mediaId, tagName);
          // Reload tags to get updated usage counts
          const updatedTags = await tagService.list();
          setAvailableTags(updatedTags);
        } catch (usageError) {
          debugLogger.warn('Failed to update tag usage:', usageError);
        }
      }
    } catch (error) {
      debugLogger.error('Failed to remove tag:', error);
    }
  };

  const handleTagCreate = async (tagData) => {
    try {
      const newTag = await tagService.create(tagData);
      setAvailableTags(prev => [...prev, newTag]);
      return newTag;
    } catch (error) {
      debugLogger.error('Failed to create tag:', error);
      throw error;
    }
  };

  const handleInputChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const handleFileSelect = (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      // This would handle file upload for new media
      // Implementation depends on specific upload requirements
      debugLogger.log('Files selected:', files);
    }
  };

  const footer = (
    <div className="flex gap-3">
      <button
        type="button"
        onClick={onClose}
        className="flex-1 px-4 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
      >
        {t('cancel')}
      </button>
      <button
        type="submit"
        form="media-form"
        disabled={isSubmitting}
        className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {isSubmitting ? t('saving') : (isEdit ? t('update') : t('add'))}
      </button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? t('editMedia') : t('addFiles')}
      size="md"
      footer={footer}
    >
      <form id="media-form" onSubmit={handleSubmit} className="space-y-4">
        {!isEdit && (
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('selectMedia')}
            </label>
            <div className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-4 text-center">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx"
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                {t('clickToUpload')}
              </button>
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                {t('multipleFilesSupported')}
              </p>
            </div>
          </div>
        )}

        <div>
          <label htmlFor="name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('name')} *
          </label>
          <input
            type="text"
            id="name"
            value={formData.name}
            onChange={(e) => handleInputChange('name', e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            placeholder={t('enterMediaName')}
            required
          />
        </div>

        <div>
          <label htmlFor="description" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('description')}
          </label>
          <textarea
            id="description"
            value={formData.description}
            onChange={(e) => handleInputChange('description', e.target.value)}
            rows={3}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
            placeholder={t('enterMediaDescriptionOptional')}
          />
        </div>

        <div>
          <TagSelector
            mediaId={media?.id}
            currentTags={formData.tags}
            availableTags={availableTags}
            onTagAdd={handleTagAdd}
            onTagRemove={handleTagRemove}
            onTagCreate={handleTagCreate}
          />
        </div>

        {isEdit && media && (
          <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-3 text-sm">
            <div className="grid grid-cols-2 gap-2 text-gray-600 dark:text-gray-300">
              <div>
                <span className="font-medium">{t('type')}:</span> {media.type}
              </div>
              <div>
                <span className="font-medium">{t('size')}:</span> {(media.size / 1024).toFixed(1)} KB
              </div>
              <div>
                <span className="font-medium">{t('created')}:</span> {new Date(media.createdAt).toLocaleDateString()}
              </div>
              {media.usedCount && (
                <div>
                  <span className="font-medium">{t('used')}:</span> {media.usedCount} times
                </div>
              )}
              {media.chatId && (
                <div className="col-span-2">
                  <span className="font-medium">{t('chatId')}:</span>{' '}
                  <button
                    type="button"
                    onClick={handleOpenChat}
                    className="text-blue-600 dark:text-blue-300 underline decoration-dotted"
                  >
                    {contactName || media.chatId}
                  </button>
                </div>
              )}
              {/* {media.messageId && (
                <div className="col-span-2">
                  <span className="font-medium">{t('messageId')}:</span>{' '}
                  <span className="font-mono break-all">{media.messageId}</span>
                </div>
              )} */}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

export default MediaModal;
