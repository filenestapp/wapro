import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../utils/debug';
import { RefreshCw, Clock, AlertCircle, CheckCircle, Cloud, CloudOff, Upload } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import {
  getAllSyncTimes,
  resetModuleSyncTime,
  resetAllSyncTimes,
  getSyncStatusSummary,
  isCloudSyncTurnedOn,
  setCloudSyncEnabled,
  SYNC_MODULES
} from '../../services/syncTimeManager';
import { SYNC_QUEUE_EVENT, syncQueue } from '../../services/dataProviders/syncQueue';
import { appStartupManager } from '../../services/appStartupManager';
import { authService } from '../../services/authService';
import { isAccountEmailUnverified, planAllowsCloudSync, rereadPlan } from '../../services/billingService';
import { openSignInPrompt } from '../../services/auth/signInPrompt';
import { canRunModuleFullSync, runModuleFullSync } from '../../services/sync/moduleFullSyncService';
import Prompt from '../ui/Prompt';
import Toast from '../ui/Toast';

// Read the plan again before refusing: the user may have upgraded a moment ago.
const ensureCloudSyncPlan = async () => {
  if (planAllowsCloudSync()) return true;
  await rereadPlan();
  if (planAllowsCloudSync()) return true;
  window.dispatchEvent(isAccountEmailUnverified()
    ? new CustomEvent('billing:open-account-email')
    : new CustomEvent('billing:open-upgrade', {
      detail: { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync' },
    }));
  return false;
};

const SyncTimeManager = () => {
  const { t } = useTranslation();
  const { toasts, success, error: showError, warning } = useToast();
  const [syncTimes, setSyncTimes] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [resetPrompt, setResetPrompt] = useState({ isOpen: false, module: null });
  const [manualSyncPrompt, setManualSyncPrompt] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabledState] = useState(true);
  const [planHasCloudSync, setPlanHasCloudSync] = useState(planAllowsCloudSync);
  const [togglingSync, setTogglingSync] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncingModules, setSyncingModules] = useState({});
  const [unsynced, setUnsynced] = useState({ waiting: 0, refused: [] });
  const [retryingRefused, setRetryingRefused] = useState(false);
  const [dismissPrompt, setDismissPrompt] = useState(false);

  useEffect(() => {
    loadSyncTimes();
    loadCloudSyncStatus();
    const updatePlan = () => setPlanHasCloudSync(planAllowsCloudSync());
    window.addEventListener('billing:subscription-updated', updatePlan);
    return () => window.removeEventListener('billing:subscription-updated', updatePlan);
  }, []);

  useEffect(() => {
    let mounted = true;
    const loadUnsynced = () => syncQueue.getUnsynced()
      .then(result => { if (mounted) setUnsynced(result); })
      .catch(error => debugLogger.error('Failed to read the unsynced changes:', error));
    loadUnsynced();
    window.addEventListener(SYNC_QUEUE_EVENT, loadUnsynced);
    return () => {
      mounted = false;
      window.removeEventListener(SYNC_QUEUE_EVENT, loadUnsynced);
    };
  }, []);

  const handleRetryRefused = async () => {
    setRetryingRefused(true);
    try {
      await syncQueue.retryRefused();
    } catch (error) {
      debugLogger.error('Failed to send the refused changes again:', error);
    } finally {
      setRetryingRefused(false);
    }
  };

  const handleDismissRefused = async () => {
    setDismissPrompt(false);
    await syncQueue.dismissRefused();
  };

  const loadSyncTimes = async () => {
    setLoading(true);
    try {
      const [times, statusSummary] = await Promise.all([
        getAllSyncTimes(),
        getSyncStatusSummary()
      ]);
      setSyncTimes(times);
      setSummary(statusSummary);
    } catch (error) {
      debugLogger.error('Failed to load sync times:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadCloudSyncStatus = async () => {
    try {
      const enabled = await isCloudSyncTurnedOn();
      setCloudSyncEnabledState(enabled);
    } catch (error) {
      debugLogger.error('Failed to load cloud sync status:', error);
    }
  };

  const handleToggleCloudSync = async () => {
    // Option A: cloud sync needs an account; turning it off is always allowed.
    if (!cloudSyncEnabled && !authService.isAuthenticated()) {
      openSignInPrompt('authRequiredCloudSync');
      return;
    }
    setTogglingSync(true);
    try {
      const newState = !cloudSyncEnabled;
      if (newState && !(await ensureCloudSyncPlan())) return;
      await setCloudSyncEnabled(newState);
      setCloudSyncEnabledState(newState);
      // Signed in after this panel started as a guest: sync starts after a restart.
      if (newState && appStartupManager.needsRestartForSync()) {
        showError(t('info') || 'Info', t('cloudSyncRestartRequired'));
        return;
      }

      // Notify user about the change
      if (!newState) {
        // Switched to local-only mode
        debugLogger.log('Cloud sync disabled - using local data only');
      } else {
        // Switched to cloud sync mode
        debugLogger.log('Cloud sync enabled - syncing with cloud');
      }
    } catch (error) {
      debugLogger.error('Failed to toggle cloud sync:', error);
      showError(t('error') || 'Error', t('syncToggleFailed') || 'Failed to toggle cloud sync');
    } finally {
      setTogglingSync(false);
    }
  };

  const handleResetModule = (module) => {
    setResetPrompt({
      isOpen: true,
      module
    });
  };

  const handleConfirmReset = async () => {
    if (resetPrompt.module) {
      try {
        await resetModuleSyncTime(resetPrompt.module);
        await loadSyncTimes();
      } catch (error) {
        debugLogger.error('Failed to reset sync time:', error);
        showError(t('error') || 'Error', t('syncResetFailed') || 'Failed to reset sync time');
      }
    }
    setResetPrompt({ isOpen: false, module: null });
  };

  const handleResetAll = () => {
    setResetPrompt({
      isOpen: true,
      module: 'all'
    });
  };

  const handleConfirmResetAll = async () => {
    try {
      await resetAllSyncTimes();
      await loadSyncTimes();
    } catch (error) {
      debugLogger.error('Failed to reset all sync times:', error);
      showError(t('error') || 'Error', t('syncResetAllFailed') || 'Failed to reset all sync times');
    }
    setResetPrompt({ isOpen: false, module: null });
  };

  const handleManualSync = () => {
    if (!authService.isAuthenticated()) {
      openSignInPrompt('authRequiredCloudSync');
      return;
    }
    setManualSyncPrompt(true);
  };

  const handleConfirmManualSync = async () => {
    setManualSyncPrompt(false);
    if (!authService.isAuthenticated()) {
      openSignInPrompt('authRequiredCloudSync');
      return;
    }
    if (appStartupManager.needsRestartForSync()) {
      showError(t('info') || 'Info', t('cloudSyncRestartRequired'));
      return;
    }
    setSyncing(true);

    try {
      if (!(await ensureCloudSyncPlan())) return;
      const result = await appStartupManager.triggerSyncWithResult();
      if (result?.sessionChanged && authService.isAuthenticated()) {
        showError(t('info') || 'Info', t('cloudSyncRestartRequired'));
        return;
      }
      if (!result?.ran || result.outcome === 'failed' || result.outcome === 'not_run') {
        if (result?.ran) {
          await loadSyncTimes();
        }
        showError(t('error') || 'Error', t('manualSyncFailed') || 'Manual sync failed. Please try again.');
        return;
      }

      // Reload sync times to show updated data
      await loadSyncTimes();

      if (result.outcome === 'partial') {
        const incompleteModuleKeys = Array.isArray(result.modules) && result.modules.length > 0
          ? result.modules.filter((item) => item.status !== 'succeeded').map((item) => item.module)
          : [...(result.failedModules || []), ...(result.skippedModules || [])];
        const moduleList = incompleteModuleKeys.map(getModuleNameByKey).join(', ');
        warning(
          t('warning') || 'Warning',
          t('manualSyncPartial', { modules: moduleList }) || `Manual sync partially completed. Some modules were not synced: ${moduleList}`
        );
        return;
      }

      // Show success toast
      success(t('success') || 'Success', t('manualSyncSuccess') || 'Manual sync completed successfully');
    } catch (error) {
      debugLogger.error('Manual sync error:', error);

      // Show error toast
      showError(t('error') || 'Error', t('manualSyncError') || 'An error occurred during manual sync');
    } finally {
      setSyncing(false);
    }
  };

  const handleModuleFullSync = async (module) => {
    if (!canRunModuleFullSync(module) || syncingModules[module.key]) return;
    if (!authService.isAuthenticated()) {
      openSignInPrompt('authRequiredCloudSync');
      return;
    }
    if (appStartupManager.needsRestartForSync()) {
      showError(t('info') || 'Info', t('cloudSyncRestartRequired'));
      return;
    }

    setSyncingModules(prev => ({ ...prev, [module.key]: true }));
    try {
      if (!(await ensureCloudSyncPlan())) return;
      await runModuleFullSync(module);
      await loadSyncTimes();
      success(
        t('success') || 'Success',
        t('moduleFullSyncSuccess', { module: getModuleName(module) }) || `${getModuleName(module)} full sync completed`
      );
    } catch (syncError) {
      debugLogger.error(`Failed to run full sync for ${module.key}:`, syncError);
      showError(
        t('error') || 'Error',
        t('moduleFullSyncError', { module: getModuleName(module) }) || `Failed to full sync ${getModuleName(module)}`
      );
    } finally {
      setSyncingModules(prev => {
        const next = { ...prev };
        delete next[module.key];
        return next;
      });
    }
  };

  const formatDateTime = (date) => {
    if (!date) return t('neverSynced') || 'Never synced';

    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (days > 0) {
      return `${t('daysAgo', {count: days})} (${date.toLocaleString()})`;
    } else if (hours > 0) {
      return `${t('hoursAgo', {count: hours})} (${date.toLocaleString()})`;
    } else if (minutes > 0) {
      return `${t('minutesAgo', {count: minutes})} (${date.toLocaleString()})`;
    } else {
      return t('justNow') || 'Just now';
    }
  };

  const getModuleName = (module) => {
    // Try to get translated name
    const translationKey = `syncModule${module.key.charAt(0).toUpperCase() + module.key.slice(1)}`;
    const translated = t(translationKey);
    return translated !== translationKey ? translated : module.name;
  };

  const getModuleNameByKey = (moduleKey) => {
    const existing = SYNC_MODULES.find((item) => item.key === moduleKey);
    if (existing) {
      return getModuleName(existing);
    }
    const translationKey = `syncModule${moduleKey.charAt(0).toUpperCase() + moduleKey.slice(1)}`;
    const translated = t(translationKey);
    return translated !== translationKey ? translated : moduleKey;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="animate-spin w-6 h-6 border-2 border-wa-green border-t-transparent rounded-full"></div>
      </div>
    );
  }

  return (
    <>
      <Prompt
        isOpen={resetPrompt.isOpen}
        onClose={() => setResetPrompt({ isOpen: false, module: null })}
        onConfirm={resetPrompt.module === 'all' ? handleConfirmResetAll : handleConfirmReset}
        onCancel={() => setResetPrompt({ isOpen: false, module: null })}
        title={t('confirmResetSyncTime') || 'Confirm Reset'}
        message={
          resetPrompt.module === 'all'
            ? (t('confirmResetAllSyncTimes') || 'Are you sure you want to reset all sync times? This will trigger a full resync on next sync.')
            : resetPrompt.module
            ? (t('confirmResetModuleSyncTime', { module: getModuleName(resetPrompt.module) }) || `Are you sure you want to reset sync time for ${getModuleName(resetPrompt.module)}? This will trigger a full resync on next sync.`)
            : ''
        }
        type="confirm"
        variant="warning"
        confirmText={t('reset') || 'Reset'}
        cancelText={t('cancel') || 'Cancel'}
      />

      <Prompt
        isOpen={manualSyncPrompt}
        onClose={() => setManualSyncPrompt(false)}
        onConfirm={handleConfirmManualSync}
        onCancel={() => setManualSyncPrompt(false)}
        title={t('confirmManualSync') || 'Confirm Manual Sync'}
        message={t('confirmManualSyncMessage') || 'Are you sure you want to trigger a manual sync now? This will sync all data with the cloud server.'}
        type="confirm"
        variant="info"
        confirmText={t('syncNow') || 'Sync Now'}
        cancelText={t('cancel') || 'Cancel'}
      />

      <Prompt
        isOpen={dismissPrompt}
        onClose={() => setDismissPrompt(false)}
        onConfirm={handleDismissRefused}
        onCancel={() => setDismissPrompt(false)}
        title={t('syncRefusedDismiss')}
        message={t('syncRefusedDismissConfirm')}
        type="confirm"
        variant="warning"
        confirmText={t('syncRefusedDismiss')}
        cancelText={t('cancel')}
      />

      {/* Render all toasts */}
      {toasts.map(toast => (
        <Toast
          key={toast.id}
          isOpen={toast.isOpen}
          onClose={() => {}}
          type={toast.type}
          title={toast.title}
          message={toast.message}
          duration={toast.duration}
          position={toast.position}
        />
      ))}

      <div className="space-y-4">
        {/* Cloud Sync Toggle */}
        <div className="p-4 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {cloudSyncEnabled ? (
                <Cloud size={24} className="text-wa-green" />
              ) : (
                <CloudOff size={24} className="text-gray-400" />
              )}
              <div>
                <h3 className="font-medium text-gray-900 dark:text-gray-100">
                  {t('cloudSync') || 'Cloud Sync'}
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {cloudSyncEnabled && planHasCloudSync
                    ? (t('cloudSyncEnabledDesc') || 'Data syncs with cloud server')
                    : (t('cloudSyncDisabledDesc') || 'Using local data only')}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(cloudSyncEnabled)}
              aria-label={t('cloudSync') || 'Cloud Sync'}
              onClick={handleToggleCloudSync}
              disabled={togglingSync}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                cloudSyncEnabled
                  ? 'bg-wa-green'
                  : 'bg-gray-300 dark:bg-gray-600'
              } ${togglingSync ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  cloudSyncEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
        {cloudSyncEnabled && unsynced.waiting > 0 && (
          <p role="status" className="flex items-center gap-2 p-4 text-sm text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-600">
            <Clock size={16} className="shrink-0" />
            {t('syncWaitingChanges', { count: unsynced.waiting })}
          </p>
        )}
        {cloudSyncEnabled && unsynced.refused.length > 0 && (
          <div role="alert" className="p-4 bg-orange-50 dark:bg-orange-900/20 rounded-lg border border-orange-200 dark:border-orange-800">
            <div className="flex items-start gap-2 text-sm text-gray-900 dark:text-gray-100">
              <AlertCircle size={16} className="mt-0.5 shrink-0 text-orange-600 dark:text-orange-400" />
              <div>
                <p className="font-medium">{t('syncRefusedTitle')}</p>
                <p>{unsynced.refused.map(({ module, count }) => `${getModuleNameByKey(module)} (${count})`).join(', ')}</p>
                <p className="mt-1 text-gray-600 dark:text-gray-300">{t('syncRefusedDesc')}</p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 mt-3">
              <button
                type="button"
                onClick={() => setDismissPrompt(true)}
                disabled={retryingRefused}
                className="px-3 py-1.5 text-sm text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-md disabled:opacity-50"
              >
                {t('syncRefusedDismiss')}
              </button>
              <button
                type="button"
                onClick={handleRetryRefused}
                disabled={retryingRefused}
                className="px-3 py-1.5 text-sm text-orange-700 dark:text-orange-300 bg-orange-100 dark:bg-orange-900/30 hover:bg-orange-200 dark:hover:bg-orange-900/50 rounded-md disabled:opacity-50"
              >
                {t('syncRefusedRetry')}
              </button>
            </div>
          </div>
        )}
        {/* Summary Card */}
        {cloudSyncEnabled && summary && (
          <div className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-600">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  {t('totalModules') || 'Total Modules'}
                </div>
                <div className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {summary.totalModules}
                </div>
              </div>
              <div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  {t('syncedModules') || 'Synced'}
                </div>
                <div className="text-lg font-semibold text-green-600 dark:text-green-400">
                  {summary.syncedModules}
                </div>
              </div>
              <div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  {t('notSyncedModules') || 'Not Synced'}
                </div>
                <div className="text-lg font-semibold text-orange-600 dark:text-orange-400">
                  {summary.notSyncedModules}
                </div>
              </div>
              <div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                  {t('newestSync') || 'Latest Sync'}
                </div>
                <div className="text-xs font-medium text-gray-900 dark:text-gray-100">
                  {summary.newestSync ? formatDateTime(summary.newestSync).split('(')[0].trim() : t('neverSynced') || 'Never'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Module List */}
        {cloudSyncEnabled && (
        <div className="space-y-2">
          {syncTimes.map(({ module, lastSyncTime }) => (
            <div
              key={module.key}
              className="flex items-center justify-between p-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg hover:border-gray-300 dark:hover:border-gray-600 transition-colors"
            >
              <div className="flex items-center gap-3 flex-1">
                <div className={`p-2 rounded-lg ${lastSyncTime ? 'bg-green-100 dark:bg-green-900/30' : 'bg-gray-100 dark:bg-gray-700'}`}>
                  {lastSyncTime ? (
                    <CheckCircle size={20} className="text-green-600 dark:text-green-400" />
                  ) : (
                    <AlertCircle size={20} className="text-gray-400" />
                  )}
                </div>
                <div className="flex-1">
                  <div className="font-medium text-gray-900 dark:text-gray-100">
                    {getModuleName(module)}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-1">
                    <Clock size={12} />
                    {formatDateTime(lastSyncTime)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canRunModuleFullSync(module) && (
                  <button
                    onClick={() => handleModuleFullSync(module)}
                    disabled={!!syncingModules[module.key]}
                    className={`px-3 py-1.5 text-sm text-wa-green dark:text-wa-green bg-green-50 dark:bg-green-900/20 hover:bg-green-100 dark:hover:bg-green-900/30 rounded-md transition-colors flex items-center gap-1 ${
                      syncingModules[module.key] ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                    title={t('fullSyncModule') || 'Run full sync for this module'}
                  >
                    <RefreshCw size={14} className={syncingModules[module.key] ? 'animate-spin' : ''} />
                    {syncingModules[module.key] ? (t('syncing') || 'Syncing...') : (t('fullSync') || 'Full Sync')}
                  </button>
                )}
                <button
                  onClick={() => handleResetModule(module)}
                  disabled={!!syncingModules[module.key]}
                  className={`px-3 py-1.5 text-sm text-gray-700 dark:text-gray-300 hover:text-wa-green dark:hover:text-wa-green bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-md transition-colors flex items-center gap-1 ${
                    syncingModules[module.key] ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                  title={t('resetSyncTime') || 'Reset sync time'}
                >
                  <RefreshCw size={14} />
                  {t('reset') || 'Reset'}
                </button>
              </div>
            </div>
          ))}
        </div>
        )}

        {/* Manual Sync and Reset All Buttons */}
        {cloudSyncEnabled && (
        <div className="flex justify-end gap-3 pt-2">
          <button
            onClick={handleManualSync}
            disabled={syncing}
            className={`px-4 py-2 text-sm font-medium text-wa-green dark:text-wa-green bg-green-50 dark:bg-green-900/20 hover:bg-green-100 dark:hover:bg-green-900/30 rounded-md transition-colors flex items-center gap-2 ${
              syncing ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            {syncing ? (
              <>
                <div className="animate-spin w-4 h-4 border-2 border-wa-green border-t-transparent rounded-full"></div>
                {t('syncing') || 'Syncing...'}
              </>
            ) : (
              <>
                <Upload size={16} />
                {t('manualSync') || 'Manual Sync'}
              </>
            )}
          </button>
          <button
            onClick={handleResetAll}
            disabled={syncing}
            className={`px-4 py-2 text-sm font-medium text-orange-700 dark:text-orange-300 bg-orange-100 dark:bg-orange-900/30 hover:bg-orange-200 dark:hover:bg-orange-900/50 rounded-md transition-colors flex items-center gap-2 ${
              syncing ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            <RefreshCw size={16} />
            {t('resetAllSyncTimes') || 'Reset All Sync Times'}
          </button>
        </div>
        )}
      </div>
    </>
  );
};

export default SyncTimeManager;
