'use client';

import { useEffect, useState } from 'react';
import { IoAlertCircleOutline } from 'react-icons/io5';
import { useI18n } from '@/components/I18nProvider';

/**
 * Global extension error handler component
 * Listens for EXTENSION_NOT_CONNECTED errors across all pages
 * and displays a unified modal dialog
 */
export default function ExtensionErrorHandler() {
  const { t } = useI18n();
  const [showExtensionError, setShowExtensionError] = useState(false);

  useEffect(() => {
    const handleExtensionDisconnected = () => {
      console.log('[ExtensionErrorHandler] Extension disconnected event received');
      setShowExtensionError(true);
    };

    // Listen for extension disconnection event from API client
    window.addEventListener('wapro-extension-disconnected', handleExtensionDisconnected);

    return () => {
      window.removeEventListener('wapro-extension-disconnected', handleExtensionDisconnected);
    };
  }, []);

  if (!showExtensionError) {
    return null;
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0">
            <IoAlertCircleOutline className="w-12 h-12 text-red-500" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-gray-900 mb-2">
              {t('error.extensionTitle')}
            </h3>
            <p className="text-sm text-gray-600 mb-4 leading-relaxed">
              {t('error.extensionMessage')}
            </p>
            <div className="flex justify-end">
              <button
                onClick={() => window.location.reload()}
                className="bg-whatsapp-green text-white px-4 py-2 rounded-lg hover:bg-whatsapp-darkgreen transition-colors font-medium"
              >
                {t('error.refreshButton')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
