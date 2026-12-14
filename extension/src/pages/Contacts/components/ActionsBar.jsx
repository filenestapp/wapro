import React, { useRef, useState, useEffect } from 'react';
import { Search, Download, Upload, RefreshCcw, Layers, UserX, AlertTriangle, Cake, Calendar, CheckCircle, Smartphone, Shield, Square, CheckSquare } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Switch from '../../../components/ui/Switch';
import { getCedFilterOptions } from '../../../utils/contactSortFilter';

/**
 * ActionsBar Component
 * Search, export, import, sync, and batch operations controls
 *
 * @param {string} searchTerm - Current search term
 * @param {string} activeTab - Active tab name
 * @param {number} selectedCount - Number of selected contacts
 * @param {boolean} showSelectedOnly - Whether to show only selected contacts
 * @param {boolean} showManualOnly - Whether to show only manual contacts
 * @param {boolean} showSpamOnly - Whether to show only spam contacts
 * @param {string} birthdayFilter - Birthday filter: null, 'today', 'thisWeek', 'thisMonth'
 * @param {boolean} csvUploading - Whether CSV is being uploaded
 * @param {boolean} enableCedFilter - Whether CED filter is enabled
 * @param {number} cedFilterDays - CED filter days
 * @param {Function} onSearchChange - Handler for search term change
 * @param {Function} onExport - Handler for export action
 * @param {Function} onCsvUpload - Handler for CSV upload
 * @param {Function} onSync - Handler for sync action
 * @param {Function} onSelectAll - Handler for select all
 * @param {Function} onClearSelection - Handler for clearing selection
 * @param {Function} onToggleBatchOps - Handler for toggling batch operations
 * @param {Function} onToggleShowSelected - Handler for toggling show selected only
 * @param {Function} onToggleShowManual - Handler for toggling show manual only
 * @param {Function} onToggleShowSpam - Handler for toggling show spam only
 * @param {Function} onSetBirthdayFilter - Handler for setting birthday filter
 * @param {Function} onToggleEnableCedFilter - Handler for toggling CED filter
 * @param {Function} onSetCedFilterDays - Handler for setting CED filter days
 */
const ActionsBar = ({
  searchTerm,
  activeTab,
  selectedCount,
  showSelectedOnly,
  showManualOnly,
  showSpamOnly,
  birthdayFilter,
  csvUploading,
  allSelected,
  enableCedFilter,
  cedFilterDays,
  onSearchChange,
  onExport,
  onCsvUpload,
  onSync,
  onSelectAll,
  onClearSelection,
  onToggleBatchOps,
  onToggleShowSelected,
  onToggleShowManual,
  onToggleShowSpam,
  onSetBirthdayFilter,
  onToggleEnableCedFilter,
  onSetCedFilterDays,
  canImport = true,
  canSync = true,
  canBatchUpdate = true
}) => {
  const { t } = useTranslation();
  const searchInputRef = useRef(null);
  const csvInputRef = useRef(null);
  const [hasCed, setHasCed] = useState(false);

  // Check if hasCed is enabled in settings
  useEffect(() => {
    const checkHasCed = localStorage.getItem('hasCed') === 'true';
    setHasCed(checkHasCed);
  }, []);

  return (
    <div className="space-y-4 mb-6">
      {/* Search and Actions Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Search */}
        <div className="flex-1 max-w-md relative">
          <Search size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" title="Search" />
          <input
            type="text"
            ref={searchInputRef}
            defaultValue={searchTerm}
            onKeyUp={(e) => onSearchChange(e.target.value)}
            placeholder={`Search in ${activeTab}...`}
            className="input-field pl-10"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center space-x-2">
          <button
            onClick={onExport}
            className="btn-secondary text-sm"
            title={t('exportContacts')}
          >
            <Download size={16} />
          </button>

          {canImport && (
            <button
              onClick={() => csvInputRef.current?.click()}
              className="btn-secondary text-sm"
              disabled={csvUploading}
              title={t('importContacts')}
            >
              <Upload size={16} />
            </button>
          )}
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv"
            onChange={onCsvUpload}
            className="hidden"
            disabled={csvUploading || !canImport}
          />

          {canSync && (
            <button
              onClick={onSync}
              className="btn-secondary text-sm"
              title={t('syncWhatsAppContacts')}
            >
              <RefreshCcw size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Selection and Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Selection Controls + Birthday/CED Filters */}
        <div className="flex flex-wrap items-center gap-4">
          {/* Select All Checkbox */}
          <button
            onClick={onSelectAll}
            className={`p-2 rounded-lg transition-colors ${
              allSelected
                ? 'bg-wa-green/20 text-wa-green'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
            title={allSelected ? (t('unselectAll') || 'Unselect All') : (t('selectAll') || 'Select All')}
          >
            {allSelected ? <CheckSquare size={18} /> : <Square size={18} />}
          </button>

          {selectedCount > 0 && canBatchUpdate && (
            <>
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {selectedCount}
              </span>
              <button
                onClick={onToggleBatchOps}
                className="p-2 rounded-lg btn-secondary text-sm bg-purple-100 text-purple-700 hover:bg-purple-200 dark:bg-purple-900 dark:text-purple-300 dark:hover:bg-purple-800"
                title={t('batchOperations') || 'Batch Operations'}
              >
                <Layers size={16} />
              </button>
            </>
          )}

          {/* Divider */}
          <div className="h-6 w-px bg-gray-300 dark:bg-gray-600 hidden sm:block"></div>

          {/* Birthday Filter */}
          <div className="flex items-center space-x-2">
            <Cake size={16} className="text-gray-500 dark:text-gray-400" />
            <select
              value={birthdayFilter || ''}
              onChange={(e) => onSetBirthdayFilter(e.target.value || null)}
              className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 focus:ring-2 focus:ring-wa-green focus:border-transparent"
            >
              <option value="">{t('allBirthdays')}</option>
              <option value="today">{t('birthdayToday')}</option>
              <option value="thisWeek">{t('birthdayThisWeek')}</option>
              <option value="thisMonth">{t('birthdayThisMonth')}</option>
            </select>
          </div>

          {/* CED (Contract End Date) Filter - Only show if hasCed is true */}
          {hasCed && (
            <div className="flex items-center space-x-2">
              <Calendar size={16} className="text-gray-500 dark:text-gray-400" />
              <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableCedFilter}
                  onChange={(e) => onToggleEnableCedFilter(e.target.checked)}
                  className="rounded"
                />
                <span>{t('ced') || 'CED'}</span>
              </label>
              {enableCedFilter && (
                <select
                  value={cedFilterDays}
                  onChange={(e) => onSetCedFilterDays(Number(e.target.value))}
                  className="px-2 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                >
                  {getCedFilterOptions().map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {/* Right: Icon Filters */}
        <div className="flex items-center space-x-3">
          {/* Show Selected Only - Icon Only */}
          <button
            onClick={onToggleShowSelected}
            className={`p-2 rounded-lg transition-colors ${
              showSelectedOnly
                ? 'bg-wa-green/20 text-wa-green'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
            title={t('showSelectedOnly') || 'Show Selected Only'}
          >
            <CheckCircle size={16} />
          </button>

          {/* Show Manual Only - Icon Only with Tooltip */}
          <button
            onClick={onToggleShowManual}
            className={`p-2 rounded-lg transition-colors ${
              showManualOnly
                ? 'bg-wa-green/20 text-wa-green'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
            title={t('showManualOnly') || 'Show Non-WhatsApp Only'}
          >
            <Smartphone size={16} className="transform scale-x-[-1]" />
          </button>

          {/* Show Spam Only - Icon Only with Tooltip */}
          <button
            onClick={onToggleShowSpam}
            className={`p-2 rounded-lg transition-colors ${
              showSpamOnly
                ? 'bg-wa-green/20 text-wa-green'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
            title={t('showSpamOnly') || 'Show Spam Only'}
          >
            <Shield size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ActionsBar;
