import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { useTranslation } from '../../../hooks/useTranslation';
import { useContactCache } from '../../../hooks/useContactCache';
import { File, Folder, Image, Music, Video, User, Check } from 'lucide-react';
import { formatDate } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

/**
 * Media Card Component
 * Displays a single media file in a card format
 */
const MediaCard = ({ media, isSelected, onSelect, onEdit, onPreview, onDelete, availableTags = [] }) => {
  const { t } = useTranslation();
  const { getContactName } = useContactCache();
  const [isLoading, setIsLoading] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [contactName, setContactName] = useState(null);

  // Format date function
  const describeAge = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now - date);
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      const diffHours = Math.floor(diffTime / (1000 * 60 * 60));
      if (diffHours === 0) {
        const diffMins = Math.floor(diffTime / (1000 * 60));
        return diffMins <= 1 ? t('justNow') : t('minutesAgo', { count: diffMins });
      }
      return t('hoursAgo', { count: diffHours });
    } else if (diffDays === 1) {
      return t('yesterday');
    } else if (diffDays < 7) {
      return t('daysAgo', { count: diffDays });
    } else {
      return formatDate(date);
    }
  };

  // Load contact name using the cached method
  useEffect(() => {
    let isActive = true;
    const loadContactName = async () => {
      if (!media?.chatId) {
        setContactName(null);
        return;
      }
      try {
        const name = await getContactName(media.chatId);
        if (isActive) {
          setContactName(name);
        }
      } catch (error) {
        debugLogger.warn('Failed to load contact name for chat', media.chatId, error);
        if (isActive) {
          setContactName(media.chatId.split('@')[0]);
        }
      }
    };
    loadContactName();
    return () => {
      isActive = false;
    };
  }, [media.chatId, getContactName]);

  const handleClick = () => {
    onSelect(media.id);
  };

  const handlePreview = (e) => {
    e.stopPropagation();
    onPreview(media);
  };

  const handleEdit = (e) => {
    e.stopPropagation();
    onEdit(media);
  };

  const handleDelete = (e) => {
    e.stopPropagation();
    onDelete(media);
  };

  const formatFileSize = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const getMediaIcon = (type) => {
    switch (type) {
      case 'image':
        return <Image />;
      case 'video':
        return <Video />;
      case 'audio':
        return <Music />;
      case 'document':
        return <File />;
      default:
        return <Folder />;
    }
  };

  const renderMediaPreview = () => {
    // Image preview
    if (media.type === 'image' && media.url && !imageError) {
      return (
        <img
          src={media.url}
          alt={media.name}
          crossOrigin="anonymous"
          className="w-full h-full object-cover"
          onError={() => setImageError(true)}
        />
      );
    }

    // Video preview
    if (media.type === 'video' && media.url && !imageError) {
      return (
        <video
          src={media.url}
          className="w-full h-full object-cover"
          muted
          onMouseEnter={(e) => e.currentTarget.play()}
          onMouseLeave={(e) => {
            e.currentTarget.pause();
            e.currentTarget.currentTime = 0;
          }}
          onError={() => setImageError(true)}
        />
      );
    }

    // Audio preview
    if (media.type === 'audio' && media.url && !imageError) {
      return (
        <div className="flex flex-col items-center justify-center h-full bg-gradient-to-br from-purple-500 to-pink-500 p-4">
          <Music className="w-12 h-12 text-white mb-2" />
          <audio
            src={media.url}
            className="w-full"
            controls
            onError={() => setImageError(true)}
          />
        </div>
      );
    }

    // Default: icon with type label
    return (
      <div className="flex flex-col items-center justify-center h-full bg-gray-100 dark:bg-gray-700">
        <span className="text-4xl mb-2">{getMediaIcon(media.type)}</span>
        <span className="text-xs text-center text-gray-600 dark:text-gray-400 px-2">
          {valueLabel('mediaType', media.type, t)}
        </span>
      </div>
    );
  };

  return (
    <div
      className={`relative group cursor-pointer rounded-lg border-2 transition-all duration-200 hover:shadow-lg ${
        isSelected
          ? 'border-wa-green shadow-lg ring-2 ring-wa-green/25'
          : 'border-[#E8E6F2] dark:border-gray-600 hover:border-wa-green/40'
      }`}
      onClick={handleClick}
    >
      {/* Selection Checkbox */}
      <div className="absolute top-2 left-2">
        <div
          className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
            isSelected
              ? 'bg-wa-green border-wa-green'
              : 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-500'
          }`}
        >
          {isSelected && (
            <Check className='w-3 h-3 text-white' />
          )}
        </div>
      </div>

      {/* Contact Name Badge */}
      {contactName && (
        <div className="absolute top-2 right-2 bg-wa-green text-white text-xs px-2 py-1 rounded-full flex items-center gap-1 max-w-[140px] truncate">
          {/* Only show icon if it's a real contact name, not chatId */}
          {contactName !== media.chatId.split('@')[0] && <User className="w-3 h-3 flex-shrink-0" />}
          <span className="truncate">{contactName}</span>
        </div>
      )}

      {/* Media Preview */}
      <div className="aspect-square bg-gray-50 dark:bg-gray-800 rounded-t-lg overflow-hidden">
        {renderMediaPreview()}
      </div>

      {/* Media Info */}
      <div className="p-3">
        <h3
          className="font-medium text-sm text-gray-900 dark:text-gray-100 truncate mb-1"
          title={media.name}
        >
          {media.name}
        </h3>

        {/* Tags */}
        {media.tags && media.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-2">
            {media.tags.map(tagName => {
              const tag = availableTags.find(t => t.name === tagName);
              const tagColor = tag?.color || '#3b82f6';
              return (
                <span
                  key={tagName}
                  className="inline-block px-2 py-0.5 text-xs rounded-full text-white border border-gray-300 dark:border-gray-600"
                  style={{ backgroundColor: tagColor }}
                  title={tag ? `${tagName} (${t('tagUsageCount', { count: tag.usageCount || 0 })})` : tagName}
                >
                  {tagName}
                </span>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
          <span>{formatFileSize(media.size)}</span>
          {media.createdAt && (
            <span className="text-gray-400">
              {describeAge(media.createdAt)}
            </span>
          )}
        </div>
      </div>

      {/* Hover Actions */}
      <div className="absolute inset-0 bg-black bg-opacity-50 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-2 z-10">
        <button
          onClick={handlePreview}
          className="p-2 bg-white dark:bg-gray-700 rounded-full hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
          title={t('preview')}
        >
          <svg
            className="w-4 h-4 text-gray-700 dark:text-gray-300"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
            />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
            />
          </svg>
        </button>

        <button
          onClick={handleEdit}
          className="p-2 bg-white dark:bg-gray-700 rounded-full hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
          title={t('editMedia')}
        >
          <svg
            className="w-4 h-4 text-gray-700 dark:text-gray-300"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
            />
          </svg>
        </button>

        <button
          onClick={handleDelete}
          className="p-2 bg-white dark:bg-gray-700 rounded-full hover:bg-red-100 dark:hover:bg-red-900 transition-colors group/delete"
          title={t('deleteMedia')}
        >
          <svg
            className="w-4 h-4 text-gray-700 dark:text-gray-300 group-hover/delete:text-red-600"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
            />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default MediaCard;
