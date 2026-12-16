import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Empty State Component
 * Shows when no media files are found
 */
const EmptyState = ({ searchTerm, selectedType, onAddMedia, onFileUpload }) => {
  const { t } = useTranslation();
  const isFiltered = searchTerm || (selectedType && selectedType !== 'all');
  const getEmptyMessage = () => {
    if (isFiltered) {
      return {
        title: t('noSearchResults'),
        description: searchTerm
          ? t('tryDifferentSearch')
          : t('noTypeFilesFound', { type: t(selectedType) }),
        icon: '🔍'
      };
    }

    return {
      title: t('noMediaFilesFound'),
      description: t('uploadSomeFiles'),
      icon: '📁'
    };
  };

  const { title, description, icon } = getEmptyMessage();

  return (
    <div className="text-center py-12">
      <div className="text-6xl mb-4">{icon}</div>
      <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2">
        {title}
      </h3>
      <p className="text-gray-600 dark:text-gray-400 mb-6 max-w-md mx-auto">
        {description}
      </p>

      <div className="flex items-center justify-center gap-3">
        {!isFiltered && (
          <>
            <button
              onClick={onAddMedia}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                />
              </svg>
              {t('addMedia')}
            </button>

            <span className="text-gray-500 dark:text-gray-400">{t('or')}</span>
          </>
        )}

        <button
          onClick={onFileUpload}
          className="px-4 py-2 bg-wa-green text-white rounded-lg hover:bg-wa-green-dark transition-colors flex items-center gap-2"
        >
          <svg
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
            />
          </svg>
          {t('uploadFiles')}
        </button>
      </div>

      {isFiltered && (
        <div className="mt-4 text-sm text-gray-500 dark:text-gray-400">
          {t('tryAdjustingSearchOrFilter')}
        </div>
      )}
    </div>
  );
};

export default EmptyState;