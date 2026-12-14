import { useState, useCallback } from 'react';

export const useToast = () => {
  const [toasts, setToasts] = useState([]);

  const showToast = useCallback((type, title, message, options = {}) => {
    const id = Date.now() + Math.random();
    const toast = {
      id,
      type,
      title,
      message,
      duration: options.duration || 5000,
      position: options.position || 'top-right',
      isOpen: true
    };

    setToasts(prev => [...prev, toast]);

    // Auto-remove after duration
    if (toast.duration > 0) {
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, toast.duration + 300); // Add 300ms for exit animation
    }

    return id;
  }, []);

  const hideToast = useCallback((id) => {
    setToasts(prev => 
      prev.map(toast => 
        toast.id === id ? { ...toast, isOpen: false } : toast
      )
    );
    
    // Remove from array after animation
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 300);
  }, []);

  const hideAllToasts = useCallback(() => {
    setToasts(prev => prev.map(toast => ({ ...toast, isOpen: false })));
    setTimeout(() => {
      setToasts([]);
    }, 300);
  }, []);

  // Convenience methods
  const success = useCallback((title, message, options) => 
    showToast('success', title, message, options), [showToast]);
    
  const error = useCallback((title, message, options) => 
    showToast('error', title, message, options), [showToast]);
    
  const warning = useCallback((title, message, options) => 
    showToast('warning', title, message, options), [showToast]);
    
  const info = useCallback((title, message, options) => 
    showToast('info', title, message, options), [showToast]);

  return {
    toasts,
    showToast,
    hideToast,
    hideAllToasts,
    success,
    error,
    warning,
    info
  };
};