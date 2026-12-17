import React from 'react';
import { Upload } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';

/**
 * CsvUploadModal Component
 * Modal for previewing and confirming CSV contact import
 *
 * @param {boolean} isOpen - Whether modal is open
 * @param {Array} csvData - Parsed CSV data array
 * @param {boolean} csvUploading - Whether upload is in progress
 * @param {Object} csvUploadProgress - Upload progress { total, updated, failed }
 * @param {Function} onClose - Handler for closing modal
 * @param {Function} onConfirm - Handler for confirming upload
 */
const CsvUploadModal = ({
  isOpen,
  csvData,
  csvUploading,
  csvUploadProgress,
  onClose,
  onConfirm
}) => {
  const { t } = useTranslation();

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('importContactsFromCsvTitle')}
      size="lg"
      footer={
        <div className="flex justify-end space-x-3">
          <button
            onClick={onClose}
            className="btn-secondary"
            disabled={csvUploading}
          >
            {t('cancel')}
          </button>
          <button
            onClick={onConfirm}
            disabled={csvUploading}
            className="btn-primary flex items-center"
          >
            {csvUploading ? (
              <>
                <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full mr-2"></div>
                {t('importingProgress', { current: csvUploadProgress.updated + csvUploadProgress.failed, total: csvUploadProgress.total })}
              </>
            ) : (
              <>
                <Upload size={16} className="mr-2" />
                {t('importContacts')}
              </>
            )}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
            {t('csvContactsFoundSummary', { count: csvData.length })}
          </p>
          <div className="bg-[#F3F0FF] dark:bg-[#7C63F7]/15 border border-[#E8E6F2] dark:border-[#7C63F7]/30 p-4 rounded-xl">
            <h4 className="text-sm font-medium text-[#16132B] dark:text-[#B9A8FF] mb-2">
              {t('csvFormatExpected')}
            </h4>
            <div className="text-xs text-[#5B3BEA] dark:text-[#B9A8FF] font-mono">
              Name, Phone, Email, Link ID, Tags, Birthday, Notes, WhatsApp ID, Server
            </div>
            <ul className="text-xs text-[#46435C] dark:text-gray-300 mt-2 space-y-1">
              <li>• <strong>Name</strong> - {t('csvNameHint')}</li>
              <li>• <strong>WhatsApp ID</strong> - {t('csvWhatsappIdHint')}</li>
              <li>• <strong>Phone</strong> - {t('csvPhoneHint')}</li>
              <li>• <strong>Email, Link ID, Birthday, Notes</strong> - {t('csvAdditionalFieldsHint')}</li>
              <li>• <strong>Tags</strong> - {t('csvTagsHint')}</li>
              <li>• <strong>Server</strong> - {t('csvServerHint')}</li>
            </ul>
          </div>
        </div>

        {/* Preview of first few contacts */}
        <div className="mb-4">
          <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-2">
            {t('csvPreviewTitle')}
          </h4>
          <div className="max-h-48 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-gray-50 dark:bg-gray-700">
                <tr>
                  <th className="px-2 py-1 text-left text-gray-700 dark:text-gray-300">{t('name')}</th>
                  <th className="px-2 py-1 text-left text-gray-700 dark:text-gray-300">{t('whatsappIdColumn')}</th>
                  <th className="px-2 py-1 text-left text-gray-700 dark:text-gray-300">{t('phoneNumber')}</th>
                  <th className="px-2 py-1 text-left text-gray-700 dark:text-gray-300">{t('email')}</th>
                  <th className="px-2 py-1 text-left text-gray-700 dark:text-gray-300">{t('tags')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {csvData.slice(0, 5).map((row, index) => (
                  <tr key={index}>
                    <td className="px-2 py-1 text-gray-900 dark:text-gray-100">{row.name}</td>
                    <td className="px-2 py-1 text-gray-900 dark:text-gray-100 font-mono text-xs">{row.whatsappId || '-'}</td>
                    <td className="px-2 py-1 text-gray-900 dark:text-gray-100">{row.phone || '-'}</td>
                    <td className="px-2 py-1 text-gray-900 dark:text-gray-100">{row.email || '-'}</td>
                    <td className="px-2 py-1 text-gray-900 dark:text-gray-100">{row.tags.join('; ') || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {csvData.length > 5 && (
              <div className="px-2 py-1 text-xs text-gray-500 dark:text-gray-400 text-center bg-gray-50 dark:bg-gray-700">
                {t('csvMoreContactsNotice', { count: csvData.length - 5 })}
              </div>
            )}
          </div>
        </div>

        {/* Progress bar during upload */}
        {csvUploading && (
          <div className="mt-4">
            <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400 mb-1">
              <span>{t('importProgressLabel')}</span>
              <span>{t('importProgressCounter', { current: csvUploadProgress.updated + csvUploadProgress.failed, total: csvUploadProgress.total })}</span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
              <div
                className="bg-wa-green h-2 rounded-full transition-all duration-300"
                style={{
                  width: `${((csvUploadProgress.updated + csvUploadProgress.failed) / csvUploadProgress.total) * 100}%`
                }}
              ></div>
            </div>
            <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400 mt-1">
              <span>{t('importUpdatedCount', { count: csvUploadProgress.updated })}</span>
              <span>{t('importFailedCount', { count: csvUploadProgress.failed })}</span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default CsvUploadModal;
