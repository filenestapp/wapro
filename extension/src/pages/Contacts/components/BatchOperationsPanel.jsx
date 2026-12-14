import React from 'react';
import { Users, X, Tag, Tags, Check } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * BatchOperationsPanel Component
 * Panel for performing batch operations on selected contacts
 *
 * @param {number} selectedCount - Number of selected contacts
 * @param {Array} customTags - Available custom tags
 * @param {Object} tagColors - Map of tag names to colors
 * @param {Array} whatsappLabels - Available WhatsApp labels
 * @param {string} batchOperationType - Type of operation ('tags' or 'labels')
 * @param {string} batchOperationMode - Mode of operation ('add' or 'remove')
 * @param {Array} batchSelectedTags - Selected tags for batch operation
 * @param {Array} batchSelectedLabels - Selected label IDs for batch operation
 * @param {boolean} batchProcessing - Whether batch operation is in progress
 * @param {Function} onClose - Handler for closing panel
 * @param {Function} onTypeChange - Handler for changing operation type
 * @param {Function} onModeChange - Handler for changing operation mode
 * @param {Function} onTagToggle - Handler for toggling tag selection
 * @param {Function} onLabelToggle - Handler for toggling label selection
 * @param {Function} onExecute - Handler for executing batch operation
 */
const BatchOperationsPanel = ({
  selectedCount,
  customTags,
  tagColors,
  whatsappLabels,
  batchOperationType,
  batchOperationMode,
  batchSelectedTags,
  batchSelectedLabels,
  batchProcessing,
  onClose,
  onTypeChange,
  onModeChange,
  onTagToggle,
  onLabelToggle,
  onExecute
}) => {
  const { t } = useTranslation();

  if (selectedCount === 0) {
    return null;
  }

  return (
    <div className="mb-6 bg-gradient-to-r from-purple-50 to-indigo-50 dark:from-purple-900/20 dark:to-indigo-900/20 border border-purple-200 dark:border-purple-700 rounded-lg p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-2">
          <Users size={20} className="text-purple-600 dark:text-purple-400" />
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('batchOperationsTitle', { count: selectedCount })}
          </h3>
        </div>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
        >
          <X size={20} />
        </button>
      </div>

      {/* Operation Type Selection */}
      <div className="flex items-center space-x-4 mb-4">
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
          {t('batchOperationTypeLabel')}
        </span>
        <div className="flex space-x-2">
          <button
            onClick={() => onTypeChange('tags')}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              batchOperationType === 'tags'
                ? 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            <Tag size={16} className="inline mr-1" />
            {t('customTagsLabel')}
          </button>
          <button
            onClick={() => onTypeChange('labels')}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              batchOperationType === 'labels'
                ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            <Tags size={16} className="inline mr-1" />
            {t('whatsappLabelsSection')}
          </button>
        </div>
      </div>

      {/* Operation Mode Selection */}
      <div className="flex items-center space-x-4 mb-4">
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
          {t('batchOperationModeLabel')}
        </span>
        <div className="flex space-x-2">
          <button
            onClick={() => onModeChange('add')}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              batchOperationMode === 'add'
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            {t('batchOperationAdd')}
          </button>
          <button
            onClick={() => onModeChange('remove')}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              batchOperationMode === 'remove'
                ? 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            {t('batchOperationRemove')}
          </button>
        </div>
      </div>

      {/* Tags/Labels Selection */}
      <div className="mb-4">
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {batchOperationType === 'tags' ? t('selectCustomTagsPrompt') : t('selectWhatsAppLabelsPrompt')}
        </div>

        {batchOperationType === 'tags' ? (
          // Custom Tags Selection
          customTags.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {customTags.map((tag) => {
                const isSelected = batchSelectedTags.includes(tag);
                const tagColor = tagColors[tag];
                return (
                  <button
                    key={tag}
                    onClick={() => onTagToggle(tag)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200 border ${
                      isSelected
                        ? 'text-white shadow-md'
                        : 'hover:shadow-sm dark:text-white dark:hover:shadow-md'
                    }`}
                    style={{
                      backgroundColor: isSelected
                        ? tagColor || '#3b82f6'
                        : tagColor ? `${tagColor}20` : '#f3f4f6',
                      borderColor: tagColor || '#d1d5db',
                      color: isSelected
                        ? 'white'
                        : tagColor ? '#374151' : '#4b5563'
                    }}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('noCustomTagsAvailable')}
            </p>
          )
        ) : (
          // WhatsApp Labels Selection
          whatsappLabels.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {whatsappLabels.map((label) => {
                const isSelected = batchSelectedLabels.includes(label.id);
                return (
                  <button
                    key={label.id}
                    onClick={() => onLabelToggle(label.id)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${
                      isSelected
                        ? 'text-white shadow-md'
                        : 'hover:shadow-sm'
                    }`}
                    style={{
                      backgroundColor: isSelected
                        ? label.colorHex || '#3b82f6'
                        : 'transparent',
                      borderColor: label.colorHex || '#d1d5db',
                      color: isSelected
                        ? 'white'
                        : '#4b5563'
                    }}
                  >
                    {label.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('noWhatsAppLabelsAvailableMessage')}
            </p>
          )
        )}
      </div>

      {/* Selection Summary */}
      <div className="mb-4">
        <div className="text-sm text-gray-600 dark:text-gray-400">
          {batchOperationType === 'tags' ? (
            <>
              {batchSelectedTags.length > 0
                ? t(batchOperationMode === 'add' ? 'batchTagsSummaryAdd' : 'batchTagsSummaryRemove', {
                    tags: batchSelectedTags.join(', ')
                  })
                : t('batchTagsSelectionHint')}
            </>
          ) : (
            <>
              {batchSelectedLabels.length > 0
                ? t(batchOperationMode === 'add' ? 'batchLabelsSummaryAdd' : 'batchLabelsSummaryRemove', {
                    count: batchSelectedLabels.length
                  })
                : t('batchLabelsSelectionHint')}
            </>
          )}
        </div>
      </div>

      {/* Execute Button */}
      <div className="flex justify-end">
        <button
          onClick={onExecute}
          disabled={batchProcessing || (batchOperationType === 'tags' ? batchSelectedTags.length === 0 : batchSelectedLabels.length === 0)}
          className="btn-primary flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {batchProcessing ? (
            <>
              <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full"></div>
              <span>{t('processing')}</span>
            </>
          ) : (
            <>
              <Check size={16} />
              <span>{t('executeOperation', { mode: t(batchOperationMode === 'add' ? 'batchOperationAdd' : 'batchOperationRemove') })}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};

export default BatchOperationsPanel;
