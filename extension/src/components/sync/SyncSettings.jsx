import React, { useState, useEffect } from 'react';
import { RotateCw, Cloud, Database, Info, AlertTriangle, CheckCircle } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import syncManager from '../../services/sync/syncManager';

const SyncSettings = () => {
  const { t } = useTranslation();
  const { success, error, warning } = useToast();
  const [syncSettings, setSyncSettings] = useState(null);
  const [syncStatus, setSyncStatus] = useState(null);
  const [syncProgress, setSyncProgress] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadSettings();
    loadStatus();

    // 设置同步进度回调
    syncManager.setProgressCallback((progress) => {
      setSyncProgress(progress);
    });

    // 定时更新状态
    const interval = setInterval(() => {
      loadStatus();
    }, 5000);

    return () => {
      clearInterval(interval);
      syncManager.setProgressCallback(null);
    };
  }, []);

  const loadSettings = () => {
    setSyncSettings(syncManager.getSyncSettings());
  };

  const loadStatus = () => {
    setSyncStatus(syncManager.getSyncStatus());
  };

  const handleSettingChange = (key, value) => {
    const newSettings = { ...syncSettings, [key]: value };
    setSyncSettings(newSettings);
    syncManager.updateSyncSettings({ [key]: value });

    success(t('syncUpdated'), '');
  };

  const handleManualSync = async () => {
    setLoading(true);
    setSyncProgress(null);

    try {
      const success = await syncManager.manualSync();
      if (success) {
        success(t('syncSuccess'), '');
      } else {
        warning(t('syncFailed'), '');
      }
    } catch (error) {
      error(t('syncError'), '');
    } finally {
      setLoading(false);
      loadStatus();
    }
  };

  const getStatusTag = (status) => {
    if (!status) return null;

    if (!status.isOnline) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400">
          <Database className="w-3 h-3 mr-1" />
          {t('offlineMode')}
        </span>
      );
    }

    if (!status.hasPermissions) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-800 dark:bg-orange-900/20 dark:text-orange-400">
          <Info className="w-3 h-3 mr-1" />
          {t('insufficient')}
        </span>
      );
    }

    if (!status.syncEnabled) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 dark:bg-gray-900/20 dark:text-gray-400">
          <Database className="w-3 h-3 mr-1" />
          {t('syncDisabled')}
        </span>
      );
    }

    if (status.isActive) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-400">
          <RotateCw className="w-3 h-3 mr-1 animate-spin" />
          {t('syncing')}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400">
        <Cloud className="w-3 h-3 mr-1" />
        {t('cloudSync')}
      </span>
    );
  };

  const getSyncIntervalText = (minutes) => {
    if (minutes < 60) {
      return `${minutes} ${t('minutes')}`;
    } else {
      const hours = Math.floor(minutes / 60);
      const remainingMinutes = minutes % 60;
      return remainingMinutes > 0 ? `${hours} ${t('hours')} ${remainingMinutes} ${t('minutes')}` : `${hours} ${t('hours')}`;
    }
  };

  const getProgressPercent = () => {
    if (!syncProgress) return 0;
    return Math.round((syncProgress.current / syncProgress.total) * 100);
  };

  const getProgressStatus = () => {
    if (!syncProgress) return 'normal';
    return syncProgress.phase === 'error' ? 'exception' :
           syncProgress.phase === 'completed' ? 'success' : 'active';
  };

  if (!syncSettings || !syncStatus) {
    return <div>{t('loading')}</div>;
  }

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center space-x-2">
          <Cloud className="w-5 h-5 text-wa-green" />
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('sync.settings.title')}
          </h2>
        </div>
        {getStatusTag(syncStatus)}
      </div>
        {/* 同步状态信息 */}
        <div className="mb-6 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg">
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-4">
            {t('sync.status.title')}
          </h3>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('sync.status.connection')}
              </div>
              <div>
                {syncStatus.isOnline ?
                  <span className="inline-flex items-center px-2 py-1 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400 rounded">
                    {t('online')}
                  </span> :
                  <span className="inline-flex items-center px-2 py-1 text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400 rounded">
                    {t('offline')}
                  </span>
                }
              </div>
            </div>

            <div>
              <div className="font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('sync.status.permissions')}
              </div>
              <div>
                {syncStatus.hasPermissions ?
                  <span className="inline-flex items-center px-2 py-1 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400 rounded">
                    {t('authorized')}
                  </span> :
                  <span className="inline-flex items-center px-2 py-1 text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400 rounded">
                    {t('insufficient')}
                  </span>
                }
              </div>
            </div>

            <div>
              <div className="font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('sync.status.lastSync')}
              </div>
              <div className="text-gray-600 dark:text-gray-400">
                {syncStatus.lastSync ?
                  new Date(syncStatus.lastSync).toLocaleString() :
                  t('notSynced')
                }
              </div>
            </div>

            <div>
              <div className="font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('sync.status.nextSync')}
              </div>
              <div className="text-gray-600 dark:text-gray-400">
                {syncStatus.nextSync && syncSettings.autoSync ?
                  new Date(syncStatus.nextSync).toLocaleString() :
                  t('manualTrigger')
                }
              </div>
            </div>
          </div>
        </div>

        {/* 同步进度 */}
        {syncProgress && (
          <div className="mb-6 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg">
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-4">
              {t('sync.progress.title')}
            </h3>
            <div className="w-full">
              <div className="flex justify-between items-center mb-2">
                <span className="text-sm text-gray-600 dark:text-gray-400">
                  {syncProgress.message}
                </span>
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {getProgressPercent()}%
                </span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2 dark:bg-gray-700">
                <div
                  className={`h-2 rounded-full transition-all duration-300 ${
                    getProgressStatus() === 'exception' ? 'bg-red-500' :
                    getProgressStatus() === 'success' ? 'bg-green-500' :
                    'bg-wa-green'
                  }`}
                  style={{ width: `${getProgressPercent()}%` }}
                ></div>
              </div>
            </div>
          </div>
        )}

        {/* 权限不足警告 */}
        {!syncStatus.hasPermissions && (
          <div className="mb-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg dark:bg-yellow-900/20 dark:border-yellow-800">
            <div className="flex">
              <AlertTriangle className="w-5 h-5 text-yellow-500 mt-0.5 mr-3 flex-shrink-0" />
              <div>
                <h3 className="text-sm font-medium text-yellow-800 dark:text-yellow-200 mb-1">
                  {t('sync.permissions.warning')}
                </h3>
                <p className="text-sm text-yellow-700 dark:text-yellow-300">
                  {t('sync.permissions.description')}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 同步设置 */}
        <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg">
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-4">
            {t('sync.config.title')}
          </h3>
          <div className="space-y-4">
            {/* 启用云端同步 */}
            <div className="flex justify-between items-center">
              <div>
                <div className="font-medium text-gray-900 dark:text-gray-100">
                  {t('sync.enable.title')}
                </div>
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  {t('sync.enable.description')}
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncSettings.enabled}
                  onChange={(e) => handleSettingChange('enabled', e.target.checked)}
                  disabled={!syncStatus.isOnline || !syncStatus.hasPermissions}
                  className="sr-only"
                />
                <div className={`w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all ${
                  syncSettings.enabled ? 'bg-wa-green' : 'bg-gray-200 dark:bg-gray-700'
                } ${(!syncStatus.isOnline || !syncStatus.hasPermissions) ? 'opacity-50 cursor-not-allowed' : ''}`}></div>
              </label>
            </div>

            {/* 自动同步 */}
            <div className="flex justify-between items-center">
              <div>
                <div className="font-medium text-gray-900 dark:text-gray-100">
                  {t('sync.auto.title')}
                </div>
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  {t('sync.auto.description')}
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncSettings.autoSync}
                  onChange={(e) => handleSettingChange('autoSync', e.target.checked)}
                  disabled={!syncSettings.enabled || !syncStatus.isOnline || !syncStatus.hasPermissions}
                  className="sr-only"
                />
                <div className={`w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all ${
                  syncSettings.autoSync ? 'bg-wa-green' : 'bg-gray-200 dark:bg-gray-700'
                } ${(!syncSettings.enabled || !syncStatus.isOnline || !syncStatus.hasPermissions) ? 'opacity-50 cursor-not-allowed' : ''}`}></div>
              </label>
            </div>

            {/* 同步间隔 */}
            {syncSettings.autoSync && (
              <div className="flex justify-between items-center">
                <div>
                  <div className="font-medium text-gray-900 dark:text-gray-100">
                    {t('sync.interval.title')}
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-400">
                    {t('currentInterval')}: {getSyncIntervalText(syncSettings.syncInterval)}
                  </div>
                </div>
                <select
                  className="input-field w-32"
                  value={syncSettings.syncInterval}
                  onChange={(e) => handleSettingChange('syncInterval', parseInt(e.target.value))}
                  disabled={!syncSettings.enabled || !syncSettings.autoSync}
                >
                  <option value={1}>1 {t('minute')}</option>
                  <option value={5}>5 {t('minutes')}</option>
                  <option value={10}>10 {t('minutes')}</option>
                  <option value={15}>15 {t('minutes')}</option>
                  <option value={30}>30 {t('minutes')}</option>
                  <option value={60}>1 {t('hour')}</option>
                </select>
              </div>
            )}

            {/* 冲突解决策略 */}
            <div className="flex justify-between items-center">
              <div>
                <div className="font-medium text-gray-900 dark:text-gray-100">
                  {t('sync.conflict.title')}
                </div>
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  {t('sync.conflict.description')}
                </div>
              </div>
              <select
                className="input-field w-32"
                value={syncSettings.conflictResolution}
                onChange={(e) => handleSettingChange('conflictResolution', e.target.value)}
                disabled={!syncSettings.enabled}
              >
                <option value="server">{t('cloudFirst')}</option>
                <option value="client">{t('localFirst')}</option>
                <option value="manual">{t('manualChoice')}</option>
              </select>
            </div>

            {/* 手动同步按钮 */}
            <div className="flex justify-center mt-6">
              <button
                className={`btn-primary flex items-center ${
                  (loading || syncStatus.isActive) ? 'opacity-50 cursor-not-allowed' : ''
                } ${
                  (!syncSettings.enabled || !syncStatus.isOnline || !syncStatus.hasPermissions) ? 'opacity-50 cursor-not-allowed' : ''
                }`}
                onClick={handleManualSync}
                disabled={loading || syncStatus.isActive || !syncSettings.enabled || !syncStatus.isOnline || !syncStatus.hasPermissions}
              >
                {(loading || syncStatus.isActive) ? (
                  <RotateCw className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <RotateCw className="w-4 h-4 mr-2" />
                )}
                {syncStatus.isActive ?
                  t('sync.manual.syncing') :
                  t('sync.manual.start')
                }
              </button>
            </div>
          </div>
        </div>
    </div>
  );
};

export default SyncSettings;