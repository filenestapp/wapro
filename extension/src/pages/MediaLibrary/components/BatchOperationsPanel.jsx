import React, { useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { useTranslation } from '../../../hooks/useTranslation';
import { Download, Tag, X } from 'lucide-react';

/**
 * Batch Operations Panel Component
 * Panel for batch operations on selected media files
 */
const BatchOperationsPanel = ({
  selectedCount,
  batchProcessing,
  onClose,
  onDelete,
  selectedMediaIds,
  onTagOperation,
  availableTags = []
}) => {
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showTagManagement, setShowTagManagement] = useState(false);
  const [tagOperationMode, setTagOperationMode] = useState('replace'); // 'replace', 'append', 'remove'
  const [selectedTagsForOperation, setSelectedTagsForOperation] = useState([]);
  const { t } = useTranslation();

  const handleDeleteClick = () => {
    setShowDeleteConfirm(true);
  };

  const handleDeleteConfirm = () => {
    onDelete();
    setShowDeleteConfirm(false);
  };

  const handleDeleteCancel = () => {
    setShowDeleteConfirm(false);
  };

  const handleManageTags = () => {
    setShowTagManagement(true);
  };

  const handleTagOperationSubmit = async () => {
    if (selectedMediaIds.length === 0) return;

    try {
      let finalTags = [...selectedTagsForOperation];

      // For remove operation, we need to pass the tags to be removed
      // For replace and append, we pass the tags to be added/set
      await onTagOperation(selectedMediaIds, finalTags, tagOperationMode);

      setShowTagManagement(false);
      setSelectedTagsForOperation([]);
      setTagOperationMode('replace');
    } catch (error) {
      debugLogger.error('Batch tag operation failed:', error);
    }
  };

  const handleTagOperationCancel = () => {
    setShowTagManagement(false);
    setSelectedTagsForOperation([]);
    setTagOperationMode('replace');
  };

  if (showDeleteConfirm) {
    return (
      <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-medium text-red-800 dark:text-red-200">
              {t('confirmDelete')}
            </h3>
            <p className="text-red-600 dark:text-red-300 mt-1">
              {t('confirmDeleteMediaMessage', { count: selectedCount, plural: selectedCount > 1 ? 's' : '' })}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleDeleteCancel}
              disabled={batchProcessing}
              className="px-3 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50 transition-colors"
            >
              {t('cancel')}
            </button>
            <button
              onClick={handleDeleteConfirm}
              disabled={batchProcessing}
              className="px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              {batchProcessing ? t('deleting') : t('delete')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showTagManagement) {
    return (
      <div className="bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-lg p-4 mb-6">
        <div className="mb-4">
          <h3 className="text-lg font-medium text-purple-800 dark:text-purple-200 mb-2">
            {t('batchTagOperation')}
          </h3>
          <p className="text-purple-600 dark:text-purple-300">
            {t('mediaFilesSelected', { count: selectedCount, plural: selectedCount > 1 ? 's' : '' })}
          </p>
        </div>

        {/* Operation Mode Selection */}
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('operationMode')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setTagOperationMode('replace')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                tagOperationMode === 'replace'
                  ? 'bg-purple-600 text-white'
                  : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600'
              }`}
            >
              {t('replaceTags')}
            </button>
            <button
              onClick={() => setTagOperationMode('append')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                tagOperationMode === 'append'
                  ? 'bg-purple-600 text-white'
                  : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600'
              }`}
            >
              {t('appendTags')}
            </button>
            <button
              onClick={() => setTagOperationMode('remove')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                tagOperationMode === 'remove'
                  ? 'bg-purple-600 text-white'
                  : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600'
              }`}
            >
              {t('removeTags')}
            </button>
          </div>
        </div>

        {/* Tag Selection */}
        <div className="mb-4">
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {tagOperationMode === 'remove' ? t('selectTagsToRemove') : t('selectTagsToAdd')}
          </div>

          {/* Available Tags for Selection */}
          {availableTags.length > 0 && (
            <div className="space-y-2">
              <div className="text-sm text-gray-600 dark:text-gray-400">
                {t('availableTags')}:
              </div>
              <div className="flex flex-wrap gap-2">
                {availableTags
                  .map(tag => {
                    const isSelected = selectedTagsForOperation.includes(tag.name);
                    return (
                      <button
                        key={tag.id}
                        onClick={() => {
                          if (isSelected) {
                            setSelectedTagsForOperation(selectedTagsForOperation.filter(t => t !== tag.name));
                          } else {
                            // Allow selection in all modes, including remove
                            setSelectedTagsForOperation([...selectedTagsForOperation, tag.name]);
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-all border-2 ${
                          isSelected
                            ? 'text-white border-transparent'
                            : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                        }`}
                        style={{
                          backgroundColor: isSelected ? (tag.color || '#3b82f6') : undefined,
                          borderColor: isSelected ? (tag.color || '#3b82f6') : undefined,
                          cursor: 'pointer'
                        }}
                      >
                        {tag.name}
                        {tag.usageCount !== undefined && (
                          <span className={`ml-1 ${isSelected ? 'opacity-75' : 'opacity-50'}`}>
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
            </div>
          )}

          {/* Selected Tags Display */}
          {selectedTagsForOperation.length > 0 && (
            <div className="mt-3">
              <div className="text-sm text-gray-600 dark:text-gray-400">
                {tagOperationMode === 'remove' ? t('tagsToRemove') : t('tagsToAdd')}:
              </div>
              <div className="flex flex-wrap gap-1 mt-1">
                {selectedTagsForOperation.map(tagName => {
                  const tag = availableTags.find(t => t.name === tagName);
                  return (
                    <span
                      key={tagName}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs text-white border border-gray-300 dark:border-gray-600"
                      style={{ backgroundColor: tag?.color || '#3b82f6' }}
                    >
                      {tagName}
                      {tag && tag.usageCount > 0 && (
                        <span className="ml-1 opacity-75 text-xs">
                          ({tag.usageCount})
                        </span>
                      )}
                      <button
                        onClick={() => {
                          setSelectedTagsForOperation(selectedTagsForOperation.filter(t => t !== tagName));
                        }}
                        className="ml-1 hover:opacity-75"
                      >
                        <X size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {availableTags.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('noTagsAvailable')}
            </p>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex gap-2">
          <button
            onClick={handleTagOperationCancel}
            disabled={batchProcessing}
            className="px-3 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50 transition-colors"
          >
            {t('cancel')}
          </button>
          <button
            onClick={handleTagOperationSubmit}
            disabled={batchProcessing}
            className="px-3 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 transition-colors"
          >
            {batchProcessing ? t('processing') : t('apply')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#F3F0FF] dark:bg-[#7C63F7]/15 border border-[#E8E6F2] dark:border-[#7C63F7]/30 rounded-xl p-4 mb-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-medium text-[#16132B] dark:text-[#B9A8FF]">
            {t('batchOperations')}
          </h3>
          <p className="text-[#46435C] dark:text-gray-300 mt-1">
            {t('mediaFilesSelected', { count: selectedCount, plural: selectedCount > 1 ? 's' : '' })}
          </p>
        </div>
        <div className="flex gap-2">
          {/* <button
            onClick={onClose}
            className="px-3 py-2 text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-800 rounded-lg hover:bg-blue-200 dark:hover:bg-blue-700 transition-colors"
          >
            {t('done')}
          </button> */}

          {/* Manage Tags */}
          <button
            onClick={handleManageTags}
            disabled={batchProcessing}
            className="px-3 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50 transition-colors flex items-center gap-2"
          >
            <Tag className="w-4 h-4" />
            {t('manageTags')}
          </button>

          {/* Download */}
          {/* <button
            disabled={batchProcessing}
            className="px-3 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50 transition-colors flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            {t('download')}
          </button> */}

          {/* Delete */}
          <button
            onClick={handleDeleteClick}
            disabled={batchProcessing}
            className="px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors flex items-center gap-2"
          >
            <svg
              className="w-4 h-4"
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
            {t('delete')}
          </button>
        </div>
      </div>

      {/* Additional batch operations can be added here */}
      {/* <div className="mt-4 pt-4 border-t border-blue-200 dark:border-blue-700">
        <p className="text-sm text-blue-600 dark:text-blue-300">
          {t('batchOperationsFuture')}
        </p>
      </div> */}
    </div>
  );
};

export default BatchOperationsPanel;