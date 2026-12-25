import React, { useState, useEffect } from 'react';
import { CheckCircle, AlertCircle, XCircle, Info, X } from 'lucide-react';
import { t } from '../../utils/translation';

const Toast = ({ 
  isOpen, 
  onClose, 
  type = 'info', 
  title, 
  message, 
  duration = 5000,
  position = 'top-right' 
}) => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsVisible(true);
      
      if (duration > 0) {
        const timer = setTimeout(() => {
          handleClose();
        }, duration);
        
        return () => clearTimeout(timer);
      }
    } else {
      setIsVisible(false);
    }
  }, [isOpen, duration]);

  const handleClose = () => {
    setIsVisible(false);
    setTimeout(() => {
      onClose();
    }, 300); // Match animation duration
  };

  const getToastStyles = () => {
    const baseStyles = {
      success: 'bg-green-50 border-green-200 text-green-800 dark:bg-green-900/20 dark:border-green-800 dark:text-green-200',
      error: 'bg-red-50 border-red-200 text-red-800 dark:bg-red-900/20 dark:border-red-800 dark:text-red-200',
      warning: 'bg-yellow-50 border-yellow-200 text-yellow-800 dark:bg-yellow-900/20 dark:border-yellow-800 dark:text-yellow-200',
      info: 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-900/20 dark:border-blue-800 dark:text-blue-200'
    };
    
    return baseStyles[type] || baseStyles.info;
  };

  const getIcon = () => {
    const iconProps = { size: 20, className: 'flex-shrink-0' };
    
    switch (type) {
      case 'success':
        return <CheckCircle {...iconProps} className="flex-shrink-0 text-green-500" />;
      case 'error':
        return <XCircle {...iconProps} className="flex-shrink-0 text-red-500" />;
      case 'warning':
        return <AlertCircle {...iconProps} className="flex-shrink-0 text-yellow-500" />;
      case 'info':
        return <Info {...iconProps} className="flex-shrink-0 text-blue-500" />;
      default:
        return <Info {...iconProps} className="flex-shrink-0 text-blue-500" />;
    }
  };

  const getPositionStyles = () => {
    const positions = {
      'top-right': 'top-4 right-4',
      'top-left': 'top-4 left-4',
      'top-center': 'top-4 left-1/2 transform -translate-x-1/2',
      'bottom-right': 'bottom-4 right-4',
      'bottom-left': 'bottom-4 left-4',
      'bottom-center': 'bottom-4 left-1/2 transform -translate-x-1/2'
    };
    
    return positions[position] || positions['top-right'];
  };

  if (!isOpen && !isVisible) return null;

  return (
    <div className={`fixed z-50 ${getPositionStyles()}`}>
      <div
        className={`
          ${getToastStyles()}
          border rounded-lg shadow-lg p-4 max-w-sm w-full
          transform transition-all duration-300 ease-in-out
          ${isVisible 
            ? 'translate-y-0 opacity-100 scale-100' 
            : 'translate-y-2 opacity-0 scale-95'
          }
        `}
        role="alert"
      >
        <div className="flex items-start space-x-3">
          {getIcon()}
          
          <div className="flex-1 min-w-0">
            {title && (
              <div className="font-medium text-sm mb-1">
                {title}
              </div>
            )}
            {message && (
              <div className="text-sm opacity-90">
                {message}
              </div>
            )}
          </div>
          
          <button
            onClick={handleClose}
            className="flex-shrink-0 ml-2 p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            aria-label={t('close')}
          >
            <X size={16} className="opacity-60 hover:opacity-80" />
          </button>
        </div>
        
        {/* Progress bar for timed toasts */}
        {duration > 0 && isVisible && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/10 dark:bg-white/10 rounded-b-lg overflow-hidden">
            <div
              className="h-full bg-current opacity-30"
              style={{
                animation: `toast-progress ${duration}ms linear`,
                transformOrigin: 'left',
                transform: 'scaleX(0)'
              }}
            />
          </div>
        )}

        {/* Inline styles for progress animation */}
        {duration > 0 && isVisible && (
          <style>
            {`
              @keyframes toast-progress {
                from { transform: scaleX(1); }
                to { transform: scaleX(0); }
              }
            `}
          </style>
        )}
      </div>
    </div>
  );
};

export default Toast;