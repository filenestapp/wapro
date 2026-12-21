import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { useTranslation } from '../../../hooks/useTranslation';
import { X, Plus, Hash } from 'lucide-react';

const TagSelector = ({
  mediaId,
  currentTags = [],
  availableTags = [],
  onTagAdd,
  onTagRemove,
  onTagCreate,
  showCreateButton = true,
  className = ''
}) => {
  const { t } = useTranslation();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  const [availableColors, setAvailableColors] = useState([]);

  useEffect(() => {
    // Set default colors if not provided
    if (availableColors.length === 0) {
      setAvailableColors([
        '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4',
        '#3b82f6', '#8b5cf6', '#ec4899', '#6b7280'
      ]);
    }
  }, [availableColors]);

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return;

    try {
      const newTag = await onTagCreate({
        name: newTagName.trim(),
        color: newTagColor
      });

      // Create mode keeps the selection on the draft until the user submits it.
      await onTagAdd(mediaId, newTag.name);

      // Reset form
      setNewTagName('');
      setNewTagColor('#3b82f6');
      setShowCreateForm(false);
    } catch (error) {
      debugLogger.error('Failed to create tag:', error);
    }
  };

  const handleAddTag = async (tag) => {
    if (!currentTags.includes(tag.name)) {
      try {
        await onTagAdd(mediaId, tag.name);
      } catch (error) {
        debugLogger.error('Failed to add tag:', error);
      }
    }
  };

  const handleRemoveTag = async (tagName) => {
    try {
      await onTagRemove(mediaId, tagName);
    } catch (error) {
      debugLogger.error('Failed to remove tag:', error);
    }
  };

  return (
    <div className={`space-y-3 ${className}`}>
      {/* Current tags */}
      {currentTags.length > 0 && (
        <div>
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1">
            <Hash size={14} />
            {t('currentTags')}
          </div>
          <div className="flex flex-wrap gap-2">
            {currentTags.map(tagName => {
              const tag = availableTags.find(t => t.name === tagName);
              return (
                <span
                  key={tagName}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium text-white"
                  style={{ backgroundColor: tag?.color || '#3b82f6' }}
                >
                  {tagName} {tag?.usageCount !== undefined && `(${tag.usageCount})`}
                  {onTagRemove && (
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleRemoveTag(tagName);
                      }}
                      aria-label={`${t('removeTag')} ${tagName}`}
                      className="ml-1 hover:opacity-75 transition-opacity"
                      type="button"
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Available tags */}
      {availableTags.length > 0 && onTagAdd && (
        <div>
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('availableTags')}
          </div>
          <div className="flex flex-wrap gap-2">
            {availableTags
              .filter(tag => !currentTags.includes(tag.name))
              .map(tag => (
                <button
                  key={tag.id}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAddTag(tag);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium text-white hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: tag.color }}
                  title={`${t('add')} ${tag.name}`}
                  type="button"
                >
                  <Plus size={12} />
                  {tag.name}
                  {tag.usageCount !== undefined && (
                    <span className="ml-1 opacity-75">({tag.usageCount})</span>
                  )}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Create new tag */}
      {showCreateButton && (
        <div>
          {showCreateForm ? (
            <div
              className="space-y-2 p-3 border border-gray-200 dark:border-gray-700 rounded-lg"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (newTagName.trim()) {
                      handleCreateTag();
                    }
                  }
                }}
                placeholder={t('tagName')}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                autoFocus
              />

              <div className="flex gap-2">
                <div className="flex gap-1 flex-wrap">
                  {availableColors.map(color => (
                    <button
                      key={color}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setNewTagColor(color);
                      }}
                      className={`w-6 h-6 rounded-full border-2 ${
                        newTagColor === color ? 'border-gray-800 dark:border-gray-200' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: color }}
                      title={color}
                      type="button"
                    />
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleCreateTag();
                  }}
                  disabled={!newTagName.trim()}
                  className="px-3 py-1 text-sm bg-wa-green text-white rounded-md hover:bg-wa-green-dark disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  type="button"
                >
                  {t('createTag')}
                </button>
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowCreateForm(false);
                    setNewTagName('');
                    setNewTagColor('#5B3BEA');
                  }}
                  className="px-3 py-1 text-sm bg-gray-500 text-white rounded hover:bg-gray-600"
                  type="button"
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowCreateForm(true);
              }}
              className="flex items-center gap-2 px-3 py-2 text-sm border border-dashed border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:border-gray-400 dark:hover:border-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              type="button"
            >
              <Plus size={16} />
              {t('createTag')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default TagSelector;