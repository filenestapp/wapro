import React, { useState, useEffect } from 'react';
import Toast from './Toast';
import { authService } from '../../services/authService';
import { translations } from '../../i18n/translations';
import { settingService } from '../../services/settingService';
import { t } from '../../utils/translation';

function resolveFallbackLang() {
  const nav = (typeof navigator !== 'undefined' && (navigator.language || navigator.userLanguage)) || 'en';
  const short = String(nav).split('-')[0].toLowerCase();
  return translations[short] ? short : 'en';
}

/**
 * Global API Error Toast Handler
 *
 * Listens for 'api:error' custom events from APIError class
 * and displays toast notifications for API errors
 */
const ApiErrorToast = () => {
  const [toast, setToast] = useState({
    isOpen: false,
    message: '',
    title: '',
  });
  const [lang, setLang] = useState(resolveFallbackLang);

  useEffect(() => {
    let active = true;
    settingService
      .getSetting('language')
      .then((saved) => {
        if (active && saved && translations[saved]) {
          setLang(saved);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleApiError = (event) => {
      const { message, status, code, isPaywall } = event.detail || {};

      // Commercial paywall gates (402 UPGRADE_REQUIRED / SEAT_LIMIT_REACHED / STORAGE_LIMIT_REACHED / 429 AI_QUOTA_EXCEEDED)
      // are presented via UpgradeModal rather than a raw error toast.
      if (
        isPaywall ||
        code === 'EMAIL_VERIFICATION_REQUIRED' ||
        // Explained in the sign-in dialog.
        code === 'SEAT_DISABLED' ||
        code === 'WHATSAPP_MISMATCH' ||
        code === 'SEAT_CONFIRMATION_REQUIRED' ||
        code === 'NUMBER_NOT_CONFIRMED' ||
        code === 'UPGRADE_REQUIRED' ||
        code === 'SEAT_LIMIT_REACHED' ||
        code === 'AI_QUOTA_EXCEEDED' ||
        code === 'STORAGE_LIMIT_REACHED'
      ) {
        return;
      }

      // Suppress unauthenticated background 401 noise in Free/guest mode
      if (
        status === 401 &&
        (!authService.isAuthenticated() || message === 'error.auth.missingToken')
      ) {
        return;
      }

      // Format error message
      let title = t('apiErrorTitle');
      if (status) {
        title = t('apiErrorStatus', { status });
      }

      let displayMessage = message || t('apiErrorUnexpected');
      if (message === 'error.route.notFound') {
        displayMessage =
          translations[lang]?.apiErrorRouteNotFound ||
          translations.en.apiErrorRouteNotFound ||
          'Requested feature endpoint is unavailable on this server.';
      }

      setToast({
        isOpen: true,
        title,
        message: displayMessage,
      });
    };

    // Listen for API error events
    window.addEventListener('api:error', handleApiError);

    return () => {
      window.removeEventListener('api:error', handleApiError);
    };
  }, [lang]);

  const handleClose = () => {
    setToast({
      ...toast,
      isOpen: false,
    });
  };

  return (
    <Toast
      isOpen={toast.isOpen}
      onClose={handleClose}
      type="error"
      title={toast.title}
      message={toast.message}
      duration={5000}
      position="top-right"
    />
  );
};

export default ApiErrorToast;
