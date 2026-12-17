import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Settings, Plus, Edit2, Trash2, Save, X } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Confirm from '../../../components/ui/Confirm';

const TagManager = ({
  availableTags = [],
  onTagCreate,
  onTagUpdate,
  onTagDelete,
  onClose,
  className = ''
}) => {
  const { t } = useTranslation();
  const [tags, setTags] = useState([]);
  const [editingTag, setEditingTag] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    color: '#3b82f6'
  });
  const [deleteConfirm, setDeleteConfirm] = useState({
    isOpen: false,
    tag: null
  });

  // Available colors for tags
  const availableColors = [
    '#ef4444', // red
    '#f97316', // orange
    '#eab308', // yellow
    '#22c55e', // green
    '#06b6d4', // cyan
    '#3b82f6', // blue
    '#8b5cf6', // violet
    '#ec4899', // pink
    '#6b7280', // gray
    '#059669', // emerald
    '#7c3aed', // purple
    '#dc2626', // red-600
  ];

  useEffect(() => {
    setTags(availableTags);
  }, [availableTags]);

  const handleCreateTag = () => {
    setIsCreating(true);
    setEditingTag(null);
    setFormData({
      name: '',
      color: '#3b82f6'
    });
  };

  const handleEditTag = (tag) => {
    setIsCreating(false);
    setEditingTag(tag);
    setFormData({
      name: tag.name,
      color: tag.color || '#3b82f6'
    });
  };

  const handleSaveTag = async () => {
    if (!formData.name.trim()) {
      return;
    }

    const tagData = {
      name: formData.name.trim(),
      color: formData.color
    };

    try {
      if (isCreating) {
        await onTagCreate(tagData);
      } else if (editingTag) {
        await onTagUpdate(editingTag.id, tagData);
      }

      // Reset form
      setEditingTag(null);
      setIsCreating(false);
      setFormData({
        name: '',
        color: '#3b82f6'
      });
    } catch (error) {
      debugLogger.error('Failed to save tag:', error);
    }
  };

  const handleDeleteTag = (tag) => {
    setDeleteConfirm({
      isOpen: true,
      tag: tag
    });
  };

  const handleConfirmDelete = async () => {
    if (deleteConfirm.tag) {
      try {
        await onTagDelete(deleteConfirm.tag.id);
        setDeleteConfirm({ isOpen: false, tag: null });
      } catch (error) {
        debugLogger.error('Failed to delete tag:', error);
        setDeleteConfirm({ isOpen: false, tag: null });
      }
    }
  };

  const handleCancelDelete = () => {
    setDeleteConfirm({ isOpen: false, tag: null });
  };

  const handleCancel = () => {
    setEditingTag(null);
    setIsCreating(false);
    setFormData({
      name: '',
      color: '#3b82f6'
    });
  };

  return (
    <div className={`fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 ${className}`}>
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full mx-4 max-h-[80vh] overflow-hidden">
        <div className="p-6 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
              <Settings size={20} />
              {t('manageTags')}
            </h3>
            <button
              onClick={onClose}
              className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
            >
              <X size={20} className="text-gray-500" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto max-h-[calc(80vh-140px)]">
          {/* Create/Edit Form */}
          {(isCreating || editingTag) && (
            <div className="mb-6 p-4 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-900">
              <h4 className="text-sm font-medium text-gray-900 dark:text-white mb-4">
                {isCreating ? t('createTag') : t('editTag')}
              </h4>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('tagName')}
                  </label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-wa-green focus:border-transparent"
                    placeholder={t('enterTagName')}
                    autoFocus
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('tagColor')}
                  </label>
                  <div className="grid grid-cols-6 gap-2">
                    {availableColors.map(color => (
                      <button
                        key={color}
                        onClick={() => setFormData({ ...formData, color })}
                        className={`w-8 h-8 rounded-md border-2 transition-all ${
                          formData.color === color
                            ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-gray-900'
                            : 'border-gray-300 dark:border-gray-600 hover:border-gray-400'
                        }`}
                        style={{ backgroundColor: color }}
                        title={color}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex gap-2 mt-4">
                <button
                  onClick={handleSaveTag}
                  className="flex-1 inline-flex items-center justify-center px-4 py-2 bg-wa-green text-white text-sm font-medium rounded-lg hover:bg-wa-green-dark transition-colors"
                >
                  <Save size={16} className="mr-2" />
                  {t('save')}
                </button>
                <button
                  onClick={handleCancel}
                  className="flex-1 inline-flex items-center justify-center px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 text-sm font-medium rounded-md hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          )}

          {/* Tags List */}
          {!isCreating && !editingTag && (
            <div className="space-y-3">
              <div className="flex items-center justify-between mb-4">
                <h4 className="text-sm font-medium text-gray-900 dark:text-white">
                  {t('allTags')} ({tags.length})
                </h4>
                <button
                  onClick={handleCreateTag}
                  className="inline-flex items-center px-3 py-1.5 bg-wa-green text-white text-xs font-medium rounded-lg hover:bg-wa-green-dark transition-colors"
                >
                  <Plus size={14} className="mr-1" />
                  {t('createTag')}
                </button>
              </div>

              {tags.length === 0 ? (
                <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                  {t('noTagsAvailable')}
                </div>
              ) : (
                <div className="space-y-2">
                  {tags.map(tag => (
                    <div
                      key={tag.id}
                      className="flex items-center justify-between p-3 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-900 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className="w-4 h-4 rounded-full"
                          style={{ backgroundColor: tag.color || '#5B3BEA' }}
                        />
                        <div>
                          <div className="text-sm font-medium text-gray-900 dark:text-white">
                            {tag.name}
                          </div>
                          {tag.usageCount !== undefined && tag.usageCount > 0 && (
                            <div className="text-xs text-gray-500 dark:text-gray-400">
                              {t('usageCount')}: {tag.usageCount}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleEditTag(tag)}
                          className="p-1 text-gray-500 hover:text-wa-green dark:hover:text-[#B9A8FF] transition-colors"
                          title={t('edit')}
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          onClick={() => handleDeleteTag(tag)}
                          className="p-1 text-gray-500 hover:text-red-600 transition-colors"
                          title={t('delete')}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      <Confirm
        isOpen={deleteConfirm.isOpen}
        onClose={handleCancelDelete}
        onConfirm={handleConfirmDelete}
        title={t('confirmDelete')}
        message={deleteConfirm.tag ? t('confirmDeleteTag', { tagName: deleteConfirm.tag.name }) : ''}
        confirmText={t('delete')}
        cancelText={t('cancel')}
        type="danger"
      />
    </div>
  );
};

export default TagManager;