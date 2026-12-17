import React, { useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Check, Edit, RefreshCcw, EyeOff, Cog, ChevronDown, ChevronUp, Loader2, Trash2, X } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { useNotification } from '../../../contexts/NotificationContext';
import { customTagService } from '../../../services/customTagService';
import { contactService } from '../../../services/contactService';

/**
 * TagManager Component
 * Manages custom tags with add, edit, delete, and color selection
 *
 * @param {Array} customTags - List of custom tag names
 * @param {Object} tagColors - Map of tag names to colors
 * @param {string} selectedTag - Currently selected tag for filtering
 * @param {boolean} showTagManager - Whether to show tag management UI
 * @param {boolean} showTagSection - Whether tag section is expanded
 * @param {boolean} loadingTags - Whether tags are being loaded
 * @param {string} editingTag - Tag currently being edited
 * @param {Object} contactsByServer - Contacts organized by server
 * @param {string} activeTab - Currently active tab
 * @param {Array} contacts - All contacts
 * @param {Function} onAddTag - Handler for adding a tag
 * @param {Function} onRenameTag - Handler for renaming a tag
 * @param {Function} onSetTagColor - Handler for setting tag color
 * @param {Function} onSelectTag - Handler for selecting a tag filter
 * @param {Function} onToggleManager - Handler for toggling tag manager
 * @param {Function} onToggleSection - Handler for toggling section
 * @param {Function} onLoadTags - Handler for reloading tags
 * @param {Function} setEditingTag - Setter for editing tag state
 * @param {Function} setCustomTags - Setter for custom tags state
 * @param {Function} setTagColors - Setter for tag colors state
 * @param {Function} setSelectedTag - Setter for selected tag state
 * @param {Function} setContacts - Setter for contacts state
 */
const TagManager = ({
  customTags,
  tagColors,
  selectedTag,
  showTagManager,
  showTagSection,
  loadingTags,
  editingTag,
  contactsByServer,
  activeTab,
  contacts,
  onAddTag,
  onRenameTag,
  onSetTagColor,
  onSelectTag,
  onToggleManager,
  onToggleSection,
  onLoadTags,
  setEditingTag,
  setCustomTags,
  setTagColors,
  setSelectedTag,
  setContacts
}) => {
  const { t } = useTranslation();
  const { showAlert, showConfirm } = useNotification();
  const newTagInputRef = useRef(null);
  const [editingValues, setEditingValues] = useState({});

  const handleAddTag = () => {
    const tagName = newTagInputRef.current?.value?.trim();
    if (tagName) {
      onAddTag(tagName);
      newTagInputRef.current.value = '';
    }
  };

  const handleEditTag = (tag) => {
    setEditingTag(tag);
    setEditingValues(prev => ({ ...prev, [tag]: tag }));
  };

  const handleCancelEdit = (tag) => {
    setEditingTag(null);
    setEditingValues(prev => {
      const newState = { ...prev };
      delete newState[tag];
      return newState;
    });
  };

  const handleSaveEdit = (tag, newValue) => {
    if (newValue && newValue.trim() && newValue !== tag) {
      onRenameTag(tag, newValue.trim());
    }
    handleCancelEdit(tag);
  };

  const handleDeleteTag = async (tagToDelete) => {
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('confirmDeleteTag', { tagName: tagToDelete }) || `Are you sure you want to delete the tag "${tagToDelete}"?`,
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    try {
      // Find the tag in database to get its ID
      const tag = await customTagService.getByName(tagToDelete);
      if (!tag) {
        debugLogger.error('Tag not found in database:', tagToDelete);
        return;
      }

      // Remove tag from all contacts
      const updatedContacts = (contacts || []).map(contact => {
        if (contact.customData?.customTags?.includes(tagToDelete)) {
          const updatedCustomTags = contact.customData.customTags.filter(tag => tag !== tagToDelete);
          return {
            ...contact,
            customData: {
              ...contact.customData,
              customTags: updatedCustomTags
            }
          };
        }
        return contact;
      });

      // Update contacts in database
      for (const contact of updatedContacts) {
        if (contact.customData?.customTags !== (contacts || []).find(c => c.id === contact.id)?.customData?.customTags) {
          await contactService.updateCustomData(contact.id, contact.customData || {});
        }
      }

      // Delete tag from database
      await customTagService.delete(tag.id);

      // Remove from custom tags list
      setCustomTags(customTags.filter(tag => tag !== tagToDelete));

      // Remove tag color from local state
      const newColors = { ...tagColors };
      delete newColors[tagToDelete];
      setTagColors(newColors);

      // Clear selected tag if it was deleted
      if (selectedTag === tagToDelete) {
        setSelectedTag(null);
      }

      // Update local contacts state
      setContacts(updatedContacts);

      // Clean up editing values
      setEditingValues(prev => {
        const newState = { ...prev };
        delete newState[tagToDelete];
        return newState;
      });
    } catch (error) {
      debugLogger.error('Failed to delete tag:', error);
      showAlert({ title: t('error'), message: t('failedToDeleteTag'), type: 'error' });
    }
  };

  return (
    <div className="mb-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={onToggleSection}
          className="flex items-center space-x-2 hover:bg-gray-50 dark:hover:bg-gray-800 p-2 rounded-lg transition-colors flex-1"
        >
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('customTagsLabel')} <span className="text-gray-500">({customTags.length})</span>
          </h3>
          {showTagSection ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        <div className="flex items-center space-x-2">
          <button
            onClick={onLoadTags}
            disabled={loadingTags}
            className="text-sm text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-1 rounded hover:bg-[#F3F0FF] dark:hover:bg-[#7C63F7]/15 disabled:opacity-50 disabled:cursor-not-allowed"
            title={t('refreshCustomTags')}
          >
            {loadingTags ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <RefreshCcw size={16} title={t('refreshCustomTags')} />
            )}
          </button>
          <button
            onClick={onToggleManager}
            className="text-sm text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-2"
          >
            {showTagManager ? <EyeOff size={16}/> : <Cog size={16}/>}
          </button>
        </div>
      </div>

      {/* Content */}
      {showTagSection && (
        <>
          {/* Tag Manager */}
          {showTagManager && (
            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-lg mb-4">
              <div className="flex items-center space-x-2 mb-3">
                <input
                  type="text"
                  ref={newTagInputRef}
                  placeholder={t('enterNewTagName')}
                  className="input-field flex-1"
                  onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                />
                <button
                  onClick={handleAddTag}
                  className="btn-primary"
                >
                  {t('addTag')}
                </button>
              </div>

              {customTags.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-gray-600 dark:text-gray-400">Existing Tags:</p>
                  <div className="flex flex-wrap gap-2">
                    {customTags.map((tag) => (
                      <div key={tag} className="flex items-center bg-white dark:bg-gray-700 rounded-lg px-3 py-2">
                        <div className="flex items-center space-x-2 flex-1">
                          {/* Color Picker */}
                          <input
                            type="color"
                            value={tagColors[tag] || '#6b7280'}
                            onChange={(e) => onSetTagColor(tag, e.target.value)}
                            className="w-6 h-6 rounded cursor-pointer"
                            title={t('setTagColor')}
                          />

                          {editingTag === tag ? (
                            <input
                              type="text"
                              value={editingValues[tag] || tag}
                              onChange={(e) => setEditingValues(prev => ({ ...prev, [tag]: e.target.value }))}
                              className="input-field text-sm flex-1"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveEdit(tag, e.target.value);
                                }
                              }}
                              autoFocus
                            />
                          ) : (
                            <span className="text-sm text-gray-700 dark:text-gray-300 flex-1">{tag}</span>
                          )}
                        </div>

                        <div className="flex ml-2 items-center space-x-1">
                          {editingTag === tag ? (
                            <>
                              <button
                                onClick={() => handleSaveEdit(tag, editingValues[tag])}
                                className="text-xs text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF]"
                                title="Save"
                              >
                                <Check size={16} />
                              </button>
                              <button
                                onClick={() => handleCancelEdit(tag)}
                                className="text-xs text-gray-600 hover:text-gray-700"
                                title="Cancel"
                              >
                                <X size={16} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => handleEditTag(tag)}
                                className="text-xs text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF]"
                                title="Edit"
                              >
                                <Edit size={16} />
                              </button>
                              <button
                                onClick={() => handleDeleteTag(tag)}
                                className="text-xs text-red-600 hover:text-red-700"
                                title="Delete"
                              >
                                <Trash2 size={16} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tag Filter */}
          {customTags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => onSelectTag(null)}
                className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                  selectedTag === null
                    ? 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                }`}
              >
                {t('all')}
              </button>
              {customTags.map((tag) => {
                const contactCount = (contactsByServer[activeTab] || []).filter(contact =>
                  contact.customData?.customTags?.includes(tag)
                ).length;

                const tagColor = tagColors[tag];
                const isSelected = selectedTag === tag;

                return (
                  <button
                    key={tag}
                    onClick={() => onSelectTag(isSelected ? null : tag)}
                    className={`px-3 py-1 rounded-full text-sm text-gray-700 dark:text-white font-medium transition-all duration-200 border ${
                      isSelected
                        ? 'shadow-md dark:bg-wa-green dark:border-wa-green'
                        : 'hover:shadow-sm dark:hover:shadow-md dark:bg-gray-800 dark:border-gray-800'
                    }`}
                    style={{
                      backgroundColor: isSelected
                        ? tagColor || '#5B3BEA'
                        : tagColor ? `${tagColor}20` : '#f3f4f6',
                      borderColor: isSelected
                          ? (tagColor || '#5B3BEA')
                          : (tagColor || '#d1d5db'),
                      color: isSelected
                        ? 'white'
                        : ''
                    }}
                    onMouseEnter={(e) => {
                      if (!isSelected && tagColor) {
                        e.target.style.backgroundColor = `${tagColor}40`;
                        // e.target.style.color = '#111827';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected && tagColor) {
                        e.target.style.backgroundColor = `${tagColor}20`;
                        // e.target.style.color = tagColor || '#4b5563';
                      }
                    }}
                  >
                    {tag} ({contactCount})
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      </div>
  );
};

export default TagManager;
