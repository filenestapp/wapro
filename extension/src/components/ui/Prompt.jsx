import React, { useState, useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle, X, Info } from 'lucide-react';
import { t } from '../../utils/translation';

const Prompt = ({
  isOpen,
  onClose,
  onConfirm,
  onCancel,
  title,
  message,
  type = 'confirm', // 'confirm', 'input', 'alert'
  confirmText = t('confirm'),
  cancelText = t('cancel'),
  placeholder = '',
  defaultValue = '',
  inputType = 'text',
  required = false,
  maxLength,
  validation = null, // Function to validate input
  variant = 'default' // 'default', 'danger', 'warning', 'info'
}) => {
  const [inputValue, setInputValue] = useState(defaultValue);
  const [isVisible, setIsVisible] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setIsVisible(true);
      setInputValue(defaultValue);
      setError('');
      // Focus input after animation
      setTimeout(() => {
        if (inputRef.current && type === 'input') {
          inputRef.current.focus();
        }
      }, 150);
    } else {
      setIsVisible(false);
    }
  }, [isOpen, defaultValue, type]);

  const handleClose = () => {
    setIsVisible(false);
    setTimeout(() => {
      onClose?.();
    }, 150);
  };

  const handleConfirm = () => {
    if (type === 'input') {
      // Validate required field
      if (required && !inputValue.trim()) {
        setError(t('fieldRequired'));
        return;
      }

      // Custom validation
      if (validation) {
        const validationResult = validation(inputValue);
        if (validationResult !== true) {
          setError(validationResult || t('invalidInput'));
          return;
        }
      }

      onConfirm?.(inputValue);
    } else {
      onConfirm?.();
    }
    handleClose();
  };

  const handleCancel = () => {
    onCancel?.();
    handleClose();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleConfirm();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleCancel();
    }
  };

  const getVariantStyles = () => {
    const variants = {
      default: 'border-gray-200 dark:border-gray-600',
      danger: 'border-red-200 dark:border-red-600',
      warning: 'border-yellow-200 dark:border-yellow-600',
      info: 'border-blue-200 dark:border-blue-600'
    };
    return variants[variant] || variants.default;
  };

  const getIcon = () => {
    const iconProps = { size: 24, className: 'flex-shrink-0' };
    
    switch (variant) {
      case 'danger':
        return <AlertCircle {...iconProps} className="flex-shrink-0 text-red-500" />;
      case 'warning':
        return <AlertCircle {...iconProps} className="flex-shrink-0 text-yellow-500" />;
      case 'info':
        return <Info {...iconProps} className="flex-shrink-0 text-blue-500" />;
      default:
        return type === 'confirm' ? 
          <CheckCircle {...iconProps} className="flex-shrink-0 text-green-500" /> : 
          null;
    }
  };

  const getConfirmButtonStyles = () => {
    const styles = {
      default: 'bg-wa-green hover:bg-wa-green-dark text-white',
      danger: 'bg-red-600 hover:bg-red-700 text-white',
      warning: 'bg-yellow-600 hover:bg-yellow-700 text-white',
      info: 'bg-blue-600 hover:bg-blue-700 text-white'
    };
    return styles[variant] || styles.default;
  };

  if (!isOpen && !isVisible) return null;

  return (
    <div 
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 transition-opacity duration-150 ${
        isVisible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={(e) => e.target === e.currentTarget && handleCancel()}
    >
      <div 
        className={`
          bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full mx-4 
          transform transition-all duration-150 border-2 ${getVariantStyles()}
          ${isVisible ? 'scale-100 translate-y-0' : 'scale-95 translate-y-4'}
        `}
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-title"
        aria-describedby="prompt-message"
      >
        {/* Header */}
        <div className="flex items-start p-6 pb-4">
          {getIcon()}
          <div className="ml-3 flex-1">
            {title && (
              <h3 
                id="prompt-title"
                className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2"
              >
                {title}
              </h3>
            )}
            {message && (
              <p 
                id="prompt-message"
                className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap"
              >
                {message}
              </p>
            )}
          </div>
          <button
            onClick={handleCancel}
            className="ml-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
            aria-label={t('closeDialog')}
          >
            <X size={20} />
          </button>
        </div>

        {/* Input Section */}
        {type === 'input' && (
          <div className="px-6 pb-4">
            <input
              ref={inputRef}
              type={inputType}
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                if (error) setError(''); // Clear error on input
              }}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              maxLength={maxLength}
              className={`
                w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-wa-green focus:border-transparent 
                dark:bg-gray-700 dark:text-gray-100 transition-colors
                ${error 
                  ? 'border-red-500 dark:border-red-400' 
                  : 'border-gray-300 dark:border-gray-600'
                }
              `}
            />
            {error && (
              <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            {maxLength && (
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 text-right">
                {inputValue.length}/{maxLength}
              </p>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end space-x-3 px-6 py-4 bg-gray-50 dark:bg-gray-700 rounded-b-lg">
          <button
            onClick={handleCancel}
            className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-600 border border-gray-300 dark:border-gray-500 rounded-md hover:bg-gray-50 dark:hover:bg-gray-500 focus:ring-2 focus:ring-wa-green focus:border-transparent transition-colors"
          >
            {cancelText}
          </button>
          <button
            onClick={handleConfirm}
            className={`px-4 py-2 text-sm font-medium rounded-md focus:ring-2 focus:ring-offset-2 focus:ring-wa-green transition-colors ${getConfirmButtonStyles()}`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};

export default Prompt;