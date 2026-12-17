'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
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
      setShowExtensionError(true);
    };

    window.addEventListener('wapro-extension-disconnected', handleExtensionDisconnected);
    return () => {
      window.removeEventListener('wapro-extension-disconnected', handleExtensionDisconnected);
    };
  }, []);

  if (!showExtensionError) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 bg-[#16132B]/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="extension-error-title"
    >
      <div className="bg-white rounded-2xl border border-[#E8E6F2] shadow-xl max-w-md w-full p-6">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0 w-11 h-11 rounded-xl bg-[#FEE2E2] flex items-center justify-center text-[#DC2626]">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 id="extension-error-title" className="text-base font-semibold text-[#16132B] mb-1.5">
              {t('error.extensionTitle')}
            </h3>
            <p className="text-sm text-[#46435C] mb-5 leading-relaxed">
              {t('error.extensionMessage')}
            </p>
            <div className="flex justify-end">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white px-4 py-2 rounded-lg transition-colors text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
              >
                <RefreshCw className="w-4 h-4" />
                {t('error.refreshButton')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
