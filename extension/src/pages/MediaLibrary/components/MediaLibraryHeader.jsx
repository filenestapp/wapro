import React from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

const formatFileSize = (bytes) => {
  if (!bytes) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${parseFloat((bytes / 1024 ** i).toFixed(1))} ${units[i]}`;
};

/** Title with file count and total size, plus refresh and add. */
const MediaLibraryHeader = ({ stats, onAddMedia, onRefresh }) => {
  const { t } = useTranslation();

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">
          {t('mlTitle')}
          {stats && (
            <span className="ml-2 text-base font-normal tabular-nums text-gray-500 dark:text-gray-400">{stats.totalFiles}</span>
          )}
        </h1>
        {stats && (
          <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
            {t('mlStats', { size: formatFileSize(stats.totalSize) })}
          </p>
        )}
      </div>
      <div className="ml-auto flex flex-none items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          aria-label={t('refresh')}
          title={t('refresh')}
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={!onAddMedia}
          onClick={onAddMedia}
          className="btn-primary inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-0 text-sm"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('addFiles')}
        </button>
      </div>
    </header>
  );
};

export default MediaLibraryHeader;
