import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';
import CampaignProgressBar from './CampaignProgressBar';

/**
 * CsvModals Component
 * Handles CSV confirmation and sending progress modals
 */
const CsvModals = ({
  // CSV Confirmation Modal
  showCsvConfirm,
  csvData,
  onCancel,
  onConfirm,

  // CSV Sending Progress Modal
  csvSending,
  csvSendProgress
}) => {
  const { t } = useTranslation();
  const placeholderColumns = Array.from(new Set(
    (csvData || []).flatMap(row => row.placeholderHeaders || Object.keys(row.placeholders || {}))
  ));

  return (
    <>
      {/* CSV Confirmation Modal */}
      <Modal
        isOpen={showCsvConfirm}
        onClose={onCancel}
        title={t('csvConfirmTitle')}
        size="lg"
        footer={
          <div className="flex justify-end space-x-3">
            <button
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              {t('cancel')}
            </button>
            <button
              onClick={onConfirm}
              className="px-4 py-2 text-sm font-medium text-white bg-wa-green rounded-md hover:bg-wa-green/90"
            >
              {t('sendMessage')}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-gray-600 dark:text-gray-400">
            {t('csvConfirmMessage', { count: csvData.length })}
          </p>

          <div className="mb-4">
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-2">
              {t('csvUploadDescription')}
            </p>
          </div>

          {/* CSV Data Preview */}
          <div className="mb-6">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      #
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      {t('csvPhone')}
                    </th>
                    {placeholderColumns.map(column => (
                      <th key={column} className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                        {`{${column}}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {csvData.slice(0, 10).map((row, index) => (
                    <tr key={index}>
                      <td className="px-4 py-2 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100">
                        {index + 1}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100">
                        {row.phone}
                      </td>
                      {placeholderColumns.map(column => (
                        <td key={column} className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                          <div className="max-w-xs truncate" title={row.placeholders?.[column] || ''}>
                            {row.placeholders?.[column] || ''}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {csvData.length > 10 && (
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-2 text-center">
                  {t('csvMoreRows', { count: csvData.length - 10 })}
                </p>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {/* CSV Sending Progress Modal */}
      <Modal
        isOpen={csvSending}
        onClose={() => {}}
        title={t('csvSendingProgress')}
        size="md"
        showCloseButton={false}
        closeOnClickOutside={false}
        closeOnEscape={false}
      >
        <div className="space-y-4">
          <div>
            <CampaignProgressBar
            progress={csvSendProgress}
            size="sm"
            showStats={true}
          />
          </div>

          <div className="grid grid-cols-3 gap-4 text-center">
            <div>
              <div className="text-2xl font-bold text-wa-green">{csvSendProgress.success}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{t('success')}</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-red-500">{csvSendProgress.failed}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{t('failed')}</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{csvSendProgress.total}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">{t('total')}</div>
            </div>
          </div>

          <div className="mt-4 text-center">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {csvSending ? t('sendingInProgress') : t('sendingComplete')}
            </p>
          </div>
        </div>
      </Modal>
    </>
  );
};

export default CsvModals;
