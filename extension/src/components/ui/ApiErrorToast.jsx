import React, { useState, useEffect } from 'react';
import Toast from './Toast';
import { authService } from '../../services/authService';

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

  useEffect(() => {
    const handleApiError = (event) => {
      const { message, status, code, isPaywall } = event.detail || {};

      // Commercial paywall gates (402 UPGRADE_REQUIRED / SEAT_LIMIT_REACHED / 429 AI_QUOTA_EXCEEDED)
      // are presented via UpgradeModal rather than a raw error toast.
      if (
        isPaywall ||
        code === 'UPGRADE_REQUIRED' ||
        code === 'SEAT_LIMIT_REACHED' ||
        code === 'AI_QUOTA_EXCEEDED'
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
      let title = 'API Error';
      if (status) {
        title = `Error ${status}`;
      }

      setToast({
        isOpen: true,
        title,
        message: message || 'An unexpected error occurred',
      });
    };

    // Listen for API error events
    window.addEventListener('api:error', handleApiError);

    return () => {
      window.removeEventListener('api:error', handleApiError);
    };
  }, []);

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
