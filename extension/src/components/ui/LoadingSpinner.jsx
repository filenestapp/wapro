import React from 'react';
import { useTranslation } from '../../hooks/useTranslation';

/**
 * LoadingSpinner Component
 * Loading state with progress bar and status message
 *
 * @param {Object} props - Component props
 * @param {number} props.progress - Progress percentage (0-100)
 * @param {string} props.status - Status message
 * @param {string} props.progressText - Custom progress text (overrides default)
 * @param {string} props.statusText - Custom status text (overrides default)
 * @param {string} props.hintText - Custom hint text (shows when status includes 'Loading')
 * @param {boolean} props.showIcon - Whether to show loading icon
 * @param {boolean} props.showProgress - Whether to show progress bar
 * @param {string} props.size - Size variant: 'sm', 'md', 'lg'
 * @param {string} props.theme - Color theme: 'green', 'blue', 'purple'
 */
const LoadingSpinner = ({
  progress = 0,
  status = '',
  progressText,
  statusText,
  hintText,
  showIcon = true,
  showProgress = true,
  size = 'md',
  theme = 'green'
}) => {
  const { t } = useTranslation();

  // Theme classes
  const themeClasses = {
    green: {
      icon: 'animate-spin w-12 h-12 border-3 border-wa-green border-t-transparent',
      progress: 'bg-gradient-to-r from-wa-green via-green-500 to-green-600',
      text: 'text-wa-green dark:text-green-400'
    },
    blue: {
      icon: 'animate-spin w-12 h-12 border-3 border-blue-500 border-t-transparent',
      progress: 'bg-gradient-to-r from-blue-500 via-blue-500 to-blue-600',
      text: 'text-blue-500 dark:text-blue-400'
    },
    purple: {
      icon: 'animate-spin w-12 h-12 border-3 border-purple-500 border-t-transparent',
      progress: 'bg-gradient-to-r from-purple-500 via-purple-500 to-purple-600',
      text: 'text-purple-500 dark:text-purple-400'
    }
  };

  // Size classes
  const sizeClasses = {
    sm: {
      icon: 'w-8 h-8',
      progress: 'h-2',
      container: 'max-w-sm'
    },
    md: {
      icon: 'w-12 h-12',
      progress: 'h-3',
      container: 'max-w-md'
    },
    lg: {
      icon: 'w-16 h-16',
      progress: 'h-4',
      container: 'max-w-lg'
    }
  };

  const currentTheme = themeClasses[theme] || themeClasses.green;
  const currentSize = sizeClasses[size] || sizeClasses.md;

  return (
    <div className="text-center py-12">
      <div className={`${currentSize.container} mx-auto`}>
        {/* Animated icon */}
        {showIcon && (
          <div className="mb-6">
            <div className={`${currentTheme.icon} ${currentSize.icon} rounded-full mx-auto`}></div>
          </div>
        )}

        {/* Progress bar container */}
        {showProgress && (
          <div className="mb-4">
            <div className="flex justify-between items-center mb-2">
              <span className={`text-base font-semibold text-gray-800 dark:text-gray-200 ${
                size === 'lg' ? 'text-lg' : size === 'sm' ? 'text-sm' : ''
              }`}>
                {progressText || t('loadingContactsTitle')}
              </span>
              <span className={`text-sm font-medium ${currentTheme.text} ${
                size === 'lg' ? 'text-base' : ''
              }`}>
                {progress}%
              </span>
            </div>

            {/* Progress bar */}
            <div className={`w-full bg-gray-200 dark:bg-gray-700 rounded-full ${currentSize.progress} shadow-inner`}>
              <div
                className={`${currentTheme.progress} ${currentSize.progress} rounded-full transition-all duration-500 ease-out shadow-sm`}
                style={{ width: `${progress}%` }}
              >
                {/* Progress bar shine effect */}
                <div className={`h-full rounded-full bg-gradient-to-r from-transparent via-white/20 to-transparent animate-pulse`}></div>
              </div>
            </div>
          </div>
        )}

        {/* Status text */}
        <p className={`text-gray-700 dark:text-gray-300 font-medium mb-2 ${
          size === 'lg' ? 'text-lg' : size === 'sm' ? 'text-sm' : 'text-base'
        }`}>
          {statusText || t('loadingContactsStatus', { status })}
        </p>

        {/* Additional info */}
        {(hintText || (status && status.toLowerCase().includes('loading'))) && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {hintText || t('preparingContactsHint')}
          </p>
        )}
      </div>
    </div>
  );
};

export default LoadingSpinner;