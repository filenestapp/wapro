import React from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { authService } from '../../../services/authService';

/**
 * ListMessageEditor Component
 * Complete implementation for list message configuration
 *
 * @param {Object} listConfig - List configuration object
 * @param {Function} onConfigChange - Callback for config field changes
 * @param {Function} onAddSection - Callback to add a new section
 * @param {Function} onRemoveSection - Callback to remove a section
 * @param {Function} onUpdateSection - Callback to update a section
 * @param {Function} onAddRow - Callback to add a row to a section
 * @param {Function} onRemoveRow - Callback to remove a row from a section
 * @param {Function} onUpdateRow - Callback to update a row
 */
const ListMessageEditor = ({
  listConfig,
  onConfigChange,
  onAddSection,
  onRemoveSection,
  onUpdateSection,
  onAddRow,
  onRemoveRow,
  onUpdateRow
}) => {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('buttonText')} *
          </label>
          <input
            type="text"
            value={listConfig.buttonText || ''}
            onChange={(e) => onConfigChange('buttonText', e.target.value)}
            className="input-field"
            placeholder={t('viewOptions')}
            required
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('listTitle')}
          </label>
          <input
            type="text"
            value={listConfig.title || ''}
            onChange={(e) => onConfigChange('title', e.target.value)}
            className="input-field"
            placeholder={t('listTitlePlaceholder')}
          />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('description')} *
        </label>
        <textarea
          value={listConfig.description || ''}
          onChange={(e) => onConfigChange('description', e.target.value)}
          className="input-field"
          rows="2"
          placeholder={t('enterDescription')}
          required
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('footer')}
        </label>
        <input
          type="text"
          value={listConfig.footer || ''}
          onChange={(e) => onConfigChange('footer', e.target.value)}
          className="input-field"
          placeholder={t('enterFooter')}
        />
      </div>

      {/* List Sections */}
      <div>
        <div className="flex justify-between items-center mb-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('listSections')} *
          </label>
          <button
            type="button"
            onClick={onAddSection}
            className="px-3 py-1 text-xs bg-wa-green text-white rounded-md hover:bg-wa-green-dark transition-colors"
          >
            {t('addSection')}
          </button>
        </div>

        <div className="space-y-4">
          {listConfig.sections?.map((section, sectionIndex) => (
            <div key={sectionIndex} className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
              <div className="flex justify-between items-center mb-3">
                <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('section')} {sectionIndex + 1}
                </h4>
                {listConfig.sections.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveSection(sectionIndex)}
                    className="text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              <div className="mb-3">
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                  {t('sectionTitle')}
                </label>
                <input
                  type="text"
                  value={section.title || ''}
                  onChange={(e) => onUpdateSection(sectionIndex, 'title', e.target.value)}
                  className="input-field text-sm"
                  placeholder={t('enterSectionTitle')}
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-2">
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">
                    {t('sectionRows')} *
                  </label>
                  <button
                    type="button"
                    onClick={() => onAddRow(sectionIndex)}
                    className="px-2 py-1 text-xs bg-wa-green text-white rounded hover:bg-wa-green-dark transition-colors"
                  >
                    {t('addRow')}
                  </button>
                </div>

                <div className="space-y-2">
                  {section.rows?.map((row, rowIndex) => (
                    <div key={rowIndex} className="flex gap-2 items-start">
                      <div className="flex-1">
                        <input
                          type="text"
                          value={row.title || ''}
                          onChange={(e) => {
                            onUpdateRow(sectionIndex, rowIndex, 'title', e.target.value);
                            if (!row.rowId) {
                              onUpdateRow(sectionIndex, rowIndex, 'rowId',
                                authService.generateUniqueId(`row_${sectionIndex}_${rowIndex}`)
                              );
                            }
                          }}
                          className="input-field text-sm"
                          placeholder={t('enterRowTitle')}
                          required
                        />
                      </div>
                      <div className="flex-1">
                        <input
                          type="text"
                          value={row.description || ''}
                          onChange={(e) => onUpdateRow(sectionIndex, rowIndex, 'description', e.target.value)}
                          className="input-field text-sm"
                          placeholder={t('enterRowDescription')}
                        />
                      </div>
                      {section.rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveRow(sectionIndex, rowIndex)}
                          className="text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 mt-1"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ListMessageEditor;
