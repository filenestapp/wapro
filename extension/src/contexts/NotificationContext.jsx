import React, { createContext, useContext, useState } from 'react';
import { debugLogger } from '../utils/debug';
import Alert from '../components/ui/Alert';
import Confirm from '../components/ui/Confirm';
import Toast from '../components/ui/Toast';
import { t } from '../utils/translation';

const NotificationContext = createContext();

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotification must be used within a NotificationProvider');
  }
  return context;
};

export const NotificationProvider = ({ children }) => {
  const [alert, setAlert] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info',
    duration: 3000
  });

  const [confirm, setConfirm] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'warning',
    confirmText: '',
    cancelText: '',
    onConfirm: () => {},
    loading: false
  });

  const [toast, setToast] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info',
    duration: 5000,
    position: 'top-right'
  });

  const showAlert = (options) => {
    setAlert({
      isOpen: true,
      title: options.title || '',
      message: options.message || '',
      type: options.type || 'info',
      duration: options.duration !== undefined ? options.duration : 3000
    });
  };

  const hideAlert = () => {
    setAlert(prev => ({ ...prev, isOpen: false }));
  };

  const showConfirm = (options) => {
    return new Promise((resolve) => {
      // Support both object and string parameters for backward compatibility
      const config = typeof options === 'string'
        ? { message: options }
        : options;

      setConfirm({
        isOpen: true,
        title: config.title || '',
        message: config.message || '',
        type: config.type || 'warning',
        confirmText: config.confirmText || t('confirm'),
        cancelText: config.cancelText || t('cancel'),
        onConfirm: async () => {
          hideConfirm();
          // Execute custom onConfirm callback if provided
          if (config.onConfirm && typeof config.onConfirm === 'function') {
            try {
              await config.onConfirm();
            } catch (error) {
              debugLogger.error('Error in onConfirm callback:', error);
            }
          }
          resolve(true);
        },
        loading: false
      });
    });
  };

  const hideConfirm = () => {
    setConfirm(prev => ({ ...prev, isOpen: false }));
  };

  const setConfirmLoading = (loading) => {
    setConfirm(prev => ({ ...prev, loading }));
  };

  const showToast = (options, type) => {
    // Support multiple parameter formats for backward compatibility
    let config;
    if (typeof options === 'string') {
      // showToast(message, type) format
      config = { message: options, type: type || 'info' };
    } else {
      // showToast({ title, message, type, ... }) format
      config = options;
    }

    setToast({
      isOpen: true,
      title: config.title || '',
      message: config.message || '',
      type: config.type || 'info',
      duration: config.duration !== undefined ? config.duration : 5000,
      position: config.position || 'top-right'
    });
  };

  const hideToast = () => {
    setToast(prev => ({ ...prev, isOpen: false }));
  };

  const value = {
    showAlert,
    hideAlert,
    showConfirm,
    hideConfirm,
    setConfirmLoading,
    showToast,
    hideToast
  };

  return (
    <NotificationContext.Provider value={value}>
      {children}
      
      <Alert
        isOpen={alert.isOpen}
        onClose={hideAlert}
        title={alert.title}
        message={alert.message}
        type={alert.type}
        duration={alert.duration}
      />
      
      <Confirm
        isOpen={confirm.isOpen}
        onClose={() => {
          hideConfirm();
        }}
        onConfirm={confirm.onConfirm}
        title={confirm.title}
        message={confirm.message}
        type={confirm.type}
        confirmText={confirm.confirmText}
        cancelText={confirm.cancelText}
        loading={confirm.loading}
      />

      <Toast
        isOpen={toast.isOpen}
        onClose={hideToast}
        title={toast.title}
        message={toast.message}
        type={toast.type}
        duration={toast.duration}
        position={toast.position}
      />
    </NotificationContext.Provider>
  );
};

export default NotificationProvider;