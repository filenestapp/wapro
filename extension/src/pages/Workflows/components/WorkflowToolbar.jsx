import React from 'react';
import { Upload, Download, Search, X } from 'lucide-react';

const WorkflowToolbar = ({
  t,
  searchTerm,
  onSearchChange,
  onClearSearch,
  autoExecuteFilter,
  onAutoExecuteChange,
  onExportClick,
  onImportClick,
  disableExport,
  canImport = true,
}) => (
  <div className="flex flex-col sm:flex-row gap-3">
    <div className="flex-1">
      <div className="relative">
        <Search size={18} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('searchWorkflows')}
          className="w-full pl-10 pr-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100 text-sm"
        />
        {searchTerm && (
          <button
            onClick={onClearSearch}
            className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <X size={16} />
          </button>
        )}
      </div>
    </div>

    <div className="flex items-center">
      <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mr-2 whitespace-nowrap">
        {t('executionType') || 'Type:'}
      </label>
      <select
        value={autoExecuteFilter}
        onChange={(e) => onAutoExecuteChange(e.target.value)}
        className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100 text-sm"
      >
        <option value="all">{t('allWorkflows') || 'All'}</option>
        <option value="auto">{t('autoExecute') || 'Auto Execute'}</option>
        <option value="manual">{t('manualExecute') || 'Manual'}</option>
      </select>
    </div>

    <div className="flex gap-2">
      <button
        onClick={onExportClick}
        className="btn-secondary flex items-center justify-center px-3 py-2 text-sm font-medium whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
        disabled={disableExport}
      >
        <Download size={16} className="mr-2" />
        {t('export')}
      </button>

      {canImport && (
        <button
          onClick={onImportClick}
          className="btn-secondary flex items-center justify-center px-3 py-2 text-sm font-medium whitespace-nowrap"
        >
          <Upload size={16} className="mr-2" />
          {t('import')}
        </button>
      )}
    </div>
  </div>
);

export default WorkflowToolbar;
