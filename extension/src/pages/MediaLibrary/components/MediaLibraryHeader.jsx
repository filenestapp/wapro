import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Media Library Header Component
 * Displays library statistics and main actions
 */
const MediaLibraryHeader = ({ stats, onAddMedia, onRefresh }) => {
  const { t } = useTranslation();
  const formatFileSize = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const statCards = stats
    ? [
        { label: t('totalFiles'), value: stats.totalFiles },
        { label: t('totalSize'), value: formatFileSize(stats.totalSize) },
        { label: t('recentlyUsed'), value: stats.recentlyUsed }
      ]
    : [];

  return (
    <div className="mb-6 space-y-4">
      {/* Title with action buttons */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            {t('mediaLibraryTitle')}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {t('mediaLibraryDescription')}
          </p>
        </div>

        <div className="flex items-center space-x-3">
          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white/90 dark:bg-gray-800 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
            title={t('refresh')}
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
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>{t('refresh')}</span>
          </button>

          <button
            onClick={onAddMedia}
            className="inline-flex items-center gap-2 rounded-lg bg-wa-green px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-wa-green-dark"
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
            <span>{t('addFiles')}</span>
          </button>
        </div>
      </div>

      {/* Stats Cards */}
      {statCards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {statCards.map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 shadow-sm"
            >
              <div className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {stat.label}
              </div>
              <div className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default MediaLibraryHeader;
