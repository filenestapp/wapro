import { useState, useCallback } from 'react';

export const usePrompt = () => {
  const [prompt, setPrompt] = useState({
    isOpen: false,
    type: 'confirm',
    title: '',
    message: '',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    placeholder: '',
    defaultValue: '',
    inputType: 'text',
    required: false,
    maxLength: undefined,
    validation: null,
    variant: 'default',
    onConfirm: null,
    onCancel: null
  });

  const showPrompt = useCallback((options) => {
    return new Promise((resolve, reject) => {
      setPrompt({
        isOpen: true,
        type: options.type || 'confirm',
        title: options.title || '',
        message: options.message || '',
        confirmText: options.confirmText || 'Confirm',
        cancelText: options.cancelText || 'Cancel',
        placeholder: options.placeholder || '',
        defaultValue: options.defaultValue || '',
        inputType: options.inputType || 'text',
        required: options.required || false,
        maxLength: options.maxLength,
        validation: options.validation,
        variant: options.variant || 'default',
        onConfirm: (value) => {
          setPrompt(prev => ({ ...prev, isOpen: false }));
          resolve(value);
        },
        onCancel: () => {
          setPrompt(prev => ({ ...prev, isOpen: false }));
          reject(new Error('User cancelled'));
        }
      });
    });
  }, []);

  const hidePrompt = useCallback(() => {
    setPrompt(prev => ({ ...prev, isOpen: false }));
  }, []);

  // Convenience methods
  const confirm = useCallback((title, message, options = {}) => {
    return showPrompt({
      type: 'confirm',
      title,
      message,
      variant: options.variant || 'default',
      confirmText: options.confirmText || 'Confirm',
      cancelText: options.cancelText || 'Cancel'
    });
  }, [showPrompt]);

  const alert = useCallback((title, message, options = {}) => {
    return showPrompt({
      type: 'alert',
      title,
      message,
      variant: options.variant || 'info',
      confirmText: options.confirmText || 'OK',
      cancelText: '' // Hide cancel button for alerts
    });
  }, [showPrompt]);

  const input = useCallback((title, message, options = {}) => {
    return showPrompt({
      type: 'input',
      title,
      message,
      placeholder: options.placeholder || '',
      defaultValue: options.defaultValue || '',
      inputType: options.inputType || 'text',
      required: options.required || false,
      maxLength: options.maxLength,
      validation: options.validation,
      variant: options.variant || 'default',
      confirmText: options.confirmText || 'OK',
      cancelText: options.cancelText || 'Cancel'
    });
  }, [showPrompt]);

  const danger = useCallback((title, message, options = {}) => {
    return showPrompt({
      type: 'confirm',
      title,
      message,
      variant: 'danger',
      confirmText: options.confirmText || 'Delete',
      cancelText: options.cancelText || 'Cancel'
    });
  }, [showPrompt]);

  return {
    prompt,
    showPrompt,
    hidePrompt,
    confirm,
    alert,
    input,
    danger
  };
};