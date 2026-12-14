import React, { useState, useEffect } from 'react';
import Toast from './Toast';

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
      const { message, status, code } = event.detail;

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
