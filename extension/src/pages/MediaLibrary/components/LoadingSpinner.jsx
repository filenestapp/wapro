import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Loading Spinner Component
 * Shows loading state with optional progress and status
 */
const LoadingSpinner = ({ progress = null, status = null }) => {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <div className="relative">
        <div className="w-16 h-16 border-4 border-gray-200 dark:border-gray-700 border-t-blue-600 rounded-full animate-spin"></div>

        {progress !== null && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
              {Math.round(progress)}%
            </span>
          </div>
        )}
      </div>

      {status && (
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-400 text-center">
          {status}
        </p>
      )}

      <p className="mt-2 text-xs text-gray-500 dark:text-gray-500">
        {t('loadingMediaFiles')}
      </p>
    </div>
  );
};

export default LoadingSpinner;