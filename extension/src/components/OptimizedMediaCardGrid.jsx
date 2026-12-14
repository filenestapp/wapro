import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation } from '../hooks/useTranslation';
import { useContactCache } from '../hooks/useContactCache';
import { File, Folder, Image, Music, Video, User } from 'lucide-react';

/**
 * Optimized Media Card Grid Component
 * Pre-fetches all contact names for better performance
 */
const OptimizedMediaCardGrid = ({
  mediaFiles,
  selectedMedia,
  onSelect,
  onEdit,
  onPreview,
  onDelete,
  className = ''
}) => {
  const { batchGetContactNames } = useContactCache();
  const [contactNames, setContactNames] = useState(new Map());

  // Extract all unique chatIds from media files
  const uniqueChatIds = useMemo(() => {
    const chatIds = mediaFiles
      .filter(media => media.chatId)
      .map(media => media.chatId);
    return [...new Set(chatIds)];
  }, [mediaFiles]);

  // Batch fetch all contact names
  useEffect(() => {
    if (uniqueChatIds.length > 0) {
      batchGetContactNames(uniqueChatIds).then(names => {
        setContactNames(names);
      });
    }
  }, [uniqueChatIds, batchGetContactNames]);

  return (
    <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 ${className}`}>
      {mediaFiles.map(media => (
        <OptimizedMediaCard
          key={media.id}
          media={media}
          isSelected={selectedMedia.has(media.id)}
          onSelect={onSelect}
          onEdit={onEdit}
          onPreview={onPreview}
          onDelete={onDelete}
          contactName={media.chatId ? contactNames.get(media.chatId) : null}
        />
      ))}
    </div>
  );
};

/**
 * Optimized Media Card Component with pre-fetched contact name
 */
const OptimizedMediaCard = ({
  media,
  isSelected,
  onSelect,
  onEdit,
  onPreview,
  onDelete,
  contactName: preFetchedContactName
}) => {
  const { t } = useTranslation();
  const [isLoading, setIsLoading] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [contactName, setContactName] = useState(preFetchedContactName);
  const { getContactName } = useContactCache();

  // Format date function
  const formatDate = (dateString) => {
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
      return date.toLocaleDateString();
    }
  };

  // Fallback to individual fetch if pre-fetched name is not available
  React.useEffect(() => {
    if (!preFetchedContactName && media.chatId) {
      getContactName(media.chatId).then(name => {
        setContactName(name);
      });
    }
  }, [media.chatId, preFetchedContactName, getContactName]);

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

    return (
      <div className="w-full h-full items-center justify-center bg-gray-100 dark:bg-gray-700 flex">
        <span className="text-3xl text-gray-400">
          {media.type === 'video' ? <Video/> :
           media.type === 'audio' ? <Music/> : <File/>}
        </span>
      </div>
    );
  };

  return (
    <div
      className={`relative group cursor-pointer rounded-lg border-2 transition-all duration-200 hover:shadow-lg ${
        isSelected
          ? 'border-blue-500 shadow-lg ring-2 ring-blue-200'
          : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'
      }`}
      onClick={handleClick}
    >
      {/* Selection Checkbox */}
      <div className="absolute top-2 left-2 z-10">
        <div
          className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
            isSelected
              ? 'bg-blue-500 border-blue-500'
              : 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-500'
          }`}
        >
          {isSelected && (
            <svg
              className="w-3 h-3 text-white"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clipRule="evenodd"
              />
            </svg>
          )}
        </div>
      </div>

      {/* Contact Name Badge */}
      {contactName && (
        <div className="absolute top-2 right-2 z-10 bg-blue-600 text-white text-xs px-2 py-1 rounded-full flex items-center gap-1 max-w-[140px] truncate">
          {/* Only show icon if it's a real contact name, not chatId */}
          {contactName !== media.chatId?.split('@')[0] && <User className="w-3 h-3 flex-shrink-0" />}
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
        <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
          <span>{formatFileSize(media.size)}</span>
          {media.createdAt && (
            <span className="text-gray-400">
              {formatDate(media.createdAt)}
            </span>
          )}
        </div>
      </div>

      {/* Hover Actions */}
      <div className="absolute inset-0 bg-black bg-opacity-50 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-2">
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

export default OptimizedMediaCardGrid;
export { OptimizedMediaCard };