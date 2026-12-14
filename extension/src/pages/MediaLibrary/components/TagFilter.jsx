import React, { useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Filter, X, Settings } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import TagManager from './TagManager';

const TagFilter = ({
  availableTags = [],
  selectedTags = [],
  onTagToggle,
  onClearAll,
  onTagCreate,
  showClearButton = true,
  onTagUpdate,
  onTagDelete,
  onTagsChanged,
  className = ''
}) => {
  const { t } = useTranslation();
  const [showTagManager, setShowTagManager] = useState(false);

  const handleTagClick = (tag) => {
    onTagToggle(tag);
  };

  const handleClearAll = () => {
    if (onClearAll) {
      onClearAll();
    }
  };

  const handleTagCreate = async (tagData) => {
    try {
      await onTagCreate(tagData);
      if (onTagsChanged) {
        onTagsChanged();
      }
    } catch (error) {
      debugLogger.error('Failed to create tag:', error);
    }
  };

  const handleTagUpdate = async (tagId, tagData) => {
    try {
      await onTagUpdate(tagId, tagData);
      if (onTagsChanged) {
        onTagsChanged();
      }
    } catch (error) {
      debugLogger.error('Failed to update tag:', error);
    }
  };

  const handleTagDelete = async (tagId) => {
    try {
      await onTagDelete(tagId);
      if (onTagsChanged) {
        onTagsChanged();
      }
    } catch (error) {
      debugLogger.error('Failed to delete tag:', error);
    }
  };

  // if (availableTags.length === 0) {
  //   return (
  //     <div className={`space-y-3 ${className}`}>
  //       <div className="flex items-center justify-between">
  //         <div className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
  //           <Filter size={16} />
  //           {t('filterByTags')}
  //         </div>
  //       </div>
  //       <div className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-4 text-center">
  //         <div className="text-gray-500 dark:text-gray-400 mb-3">
  //           {t('noTagsAvailable')}
  //         </div>

  //         <button
  //           onClick={() => {
  //             // This would typically open a tag creation modal
  //             // For now, we'll trigger the tag creation through the existing system
  //             //debugLogger.log('Create tag functionality would be triggered here');
  //             setShowTagManager(true);
  //           }}
  //           className="inline-flex items-center px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
  //         >
  //           {t('createTag')}
  //         </button>

  //       </div>
  //     </div>
  //   );
  // }

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
          <Filter size={16} />
          {t('filterByTags')}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowTagManager(true)}
            className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors flex items-center gap-1"
            title={t('manageTags')}
          >
            <Settings size={14} />
            {t('manage')}
          </button>
          {showClearButton && selectedTags.length > 0 && (
            <button
              onClick={handleClearAll}
              className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
            >
              {t('clearAllTags')}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {availableTags.map(tag => {
          const isSelected = selectedTags.includes(tag.name);
          return (
            <button
              key={tag.id}
              onClick={() => handleTagClick(tag)}
              className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-all ${isSelected
                  ? 'text-white ring-2 ring-offset-2 ring-offset-white dark:ring-offset-gray-900 border-2 border-white dark:border-gray-900'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 border-2 border-transparent'
                }`}
              style={{
                backgroundColor: isSelected ? (tag.color || '#3b82f6') : tag.color ? `${tag.color}20` : '#f3f4f6',
                ringColor: isSelected ? (tag.color || '#3b82f6') : undefined,
                borderColor: isSelected ? (tag.color || '#3b82f6') : undefined
              }}
            >
              {tag.name}
              {tag.usageCount !== undefined && tag.usageCount > 0 && (
                <span className={`ml-1 ${isSelected ? 'opacity-75' : 'opacity-60'} text-xs`}>
                  ({tag.usageCount})
                </span>
              )}
              {isSelected && (
                <X size={12} className="ml-1" />
              )}
            </button>
          );
        })}
      </div>

      {selectedTags.length > 0 && (
        <div className="text-xs text-gray-500 dark:text-gray-400">
          {t('selectedTags')}: {selectedTags.length}
        </div>
      )}

      {/* TagManager Modal */}
      {showTagManager && (
        <TagManager
          availableTags={availableTags}
          onTagCreate={handleTagCreate}
          onTagUpdate={handleTagUpdate}
          onTagDelete={handleTagDelete}
          onClose={() => setShowTagManager(false)}
        />
      )}
    </div>
  );
};

export default TagFilter;