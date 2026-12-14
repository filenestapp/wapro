import React, { useState } from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * Actions Bar Component
 * Search, filter, sort, and batch operation controls
 */
const ActionsBar = ({
  searchTerm,
  selectedCount,
  showTypeFilter = false,
  showSortOptions = false,
  types = [],
  sortOptions = [],
  selectedType = 'all',
  sortBy = 'createdAt',
  sortOrder = 'desc',
  allSelected = false,
  onSearchChange,
  onTypeFilter,
  onSort,
  onSelectAll,
  onToggleBatchOps,
  onFileUpload
}) => {
  const { t } = useTranslation();
  const [showSortMenu, setShowSortMenu] = useState(false);

  const handleSortClick = (field) => {
    if (sortBy === field) {
      // Toggle sort order if same field
      onSort(field, sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      // New field, default to desc (newest first for dates, largest first for size)
      onSort(field, field === 'name' ? 'asc' : 'desc');
    }
    setShowSortMenu(false);
  };

  const getSortIcon = (field) => {
    if (sortBy !== field) {
      return (
        <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
        </svg>
      );
    }

    return sortOrder === 'asc' ? (
      <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12" />
      </svg>
    ) : (
      <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9m-9 4h9m5-4v12m0 0l-4-4m4 4l4-4" />
      </svg>
    );
  };

  return (
    <div className="flex items-center justify-between gap-4 mb-6">
      {/* Left side - Search and filters */}
      <div className="flex items-center gap-3 flex-1">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <svg
              className="h-5 w-5 text-gray-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
          </div>
          <input
            type="text"
            placeholder={t('searchMedia')}
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            className="block w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>

        {/* Type Filter */}
        {showTypeFilter && types.length > 1 && (
          <select
            value={selectedType}
            onChange={(e) => onTypeFilter(e.target.value)}
            className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          >
            {types.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label} ({type.count})
              </option>
            ))}
          </select>
        )}

        {/* Sort Options */}
        {showSortOptions && (
          <div className="relative">
            <button
              onClick={() => setShowSortMenu(!showSortMenu)}
              className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9m-9 4h9m5-4v12m0 0l-4-4m4 4l4-4" />
              </svg>
              {t('sort')}
            </button>

            {showSortMenu && (
              <div className="absolute top-full left-0 mt-1 w-48 bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg shadow-lg z-10">
                {sortOptions.map((option) => (
                  <button
                    key={option.value}
                    onClick={() => handleSortClick(option.value)}
                    className="w-full px-4 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-600 flex items-center justify-between first:rounded-t-lg last:rounded-b-lg"
                  >
                    <span className="text-gray-900 dark:text-gray-100">{option.label}</span>
                    {getSortIcon(option.value)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right side - Actions */}
      <div className="flex items-center gap-2">
        {/* Batch Operations */}
        {selectedCount > 0 && (
          <>
            <div className="text-sm text-gray-600 dark:text-gray-400 mr-2">
              {selectedCount} {t('selected')}
            </div>

            <button
              onClick={onSelectAll}
              className="px-3 py-2 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors text-sm"
            >
              {allSelected ? t('deselectAll') : t('selectAll')}
            </button>

            <button
              onClick={onToggleBatchOps}
              className="px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm"
            >
              {t('batchActions')}
            </button>
          </>
        )}

        {/* Upload Button */}
        {/* <button
          onClick={onFileUpload}
          className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
          </svg>
          {t('upload')}
        </button> */}
      </div>
    </div>
  );
};

export default ActionsBar;