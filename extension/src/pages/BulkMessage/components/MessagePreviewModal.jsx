import React from 'react';
import { FileIcon, FileText } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import Modal from '../../../components/ui/Modal';

/**
 * MessagePreviewModal Component
 * Shows message preview with placeholder replacement
 */
const MessagePreviewModal = ({
  isOpen,
  onClose,
  previewMessage,
  messageMedia,
  selectedContacts,
  contacts,
  getContactById
}) => {
  const { t } = useTranslation();

  const getPreviewContact = () => {
    if (selectedContacts.size > 0) {
      const firstContactId = Array.from(selectedContacts)[0];
      return getContactById(firstContactId);
    } else if (contacts.length > 0) {
      return contacts[0];
    }
    return null;
  };

  const contact = getPreviewContact();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('messagePreview')}
      size="lg"
      footer={
        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            {t('close')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
            {contact ? (
              <>
                {selectedContacts.size > 0
                  ? `${t('previewForContact')}: ${GetDisplayNameFromContact(
                      contact.contactInfo,
                      'Unknown Contact'
                    )}`
                  : `${t('previewForContact')}: ${GetDisplayNameFromContact(
                      contact.contactInfo,
                      'Unknown Contact'
                    )} (${t('usingFirstContact')})`
                }
              </>
            ) : (
              t('previewNoContactSelected')
            )}
          </p>
        </div>

        <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
          <div className="whitespace-pre-wrap text-gray-900 dark:text-gray-100">
            {previewMessage || t('noPreviewContent')}
          </div>
        </div>

        {messageMedia && messageMedia.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('mediaAttachments')}:
            </p>
            <div className="space-y-3">
              {messageMedia.map((media, index) => {
                // Handle different caption formats
                let captionDisplay = null;

                if (media.caption) {
                  if (typeof media.caption === 'string') {
                    // Legacy format: caption is a string
                    captionDisplay = media.caption || null;
                  } else if (media.caption.type === 'single') {
                    // New single mode: { type: 'single', value: string }
                    captionDisplay = media.caption.value || null;
                  } else if (media.caption.type === 'random' && Array.isArray(media.caption.value)) {
                    // Variations mode: { type: 'random', value: string[] }
                    const variations = media.caption.value.filter(v => v.trim());
                    if (variations.length > 0) {
                      captionDisplay = (
                        <div className="ml-6 mt-1 space-y-1">
                          <p className="text-xs text-gray-500 dark:text-gray-400 italic">
                            {t('captionVariations')}:
                          </p>
                          {variations.map((variation, i) => (
                            <div key={i} className="flex items-start space-x-2 text-xs">
                              <FileText size={12} className="mt-0.5 flex-shrink-0" />
                              <span className="text-gray-600 dark:text-gray-400">
                                {t('variation')} {i + 1}: {variation}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    }
                  }
                }

                return (
                  <div
                    key={index}
                    className="text-sm text-gray-600 dark:text-gray-400"
                  >
                    <div className="flex items-center space-x-2">
                      <FileIcon size={16} />
                      <span className="font-medium">{media.name || `Media ${index + 1}`}</span>
                    </div>
                    {captionDisplay && (
                      <div className="ml-6 mt-1">
                        {typeof captionDisplay === 'string' ? (
                          <div className="flex items-start space-x-2">
                            <FileText size={12} className="mt-0.5 flex-shrink-0" />
                            <span className="text-gray-600 dark:text-gray-400">{captionDisplay}</span>
                          </div>
                        ) : (
                          captionDisplay
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default MessagePreviewModal;
