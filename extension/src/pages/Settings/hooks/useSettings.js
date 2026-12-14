import { useCallback, useEffect, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { settingService } from '../../../services/settingService';
import { statsService } from '../../../services/statsService';
import whatsappService from '../../../services/whatsapp';
import { downloadJson, loadVersionInfo } from '../../../utils/common';

const DEFAULT_SETTINGS = {
  notificationsEnabled: true,
  autoSave: true,
  messageDelay: 2000,
  batchSize: 50
};

const DEFAULT_CHAT_BUTTONS = {
  showSmartReplyBtn: true,
  showTranslateBtn: true,
  showScreenshotBtn: true,
  showQuickReplyBtn: true,
  showAIAnalysisBtn: true
};

export const useSettings = (t, showAlert, showConfirm) => {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [chatButtonsConfig, setChatButtonsConfig] = useState(DEFAULT_CHAT_BUTTONS);
  const [versionInfo, setVersionInfo] = useState({ version: '1.0.0', buildTime: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [currentTenant, setCurrentTenant] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);

  const loadSettings = useCallback(async () => {
    try {
      const [notifications, autoSave, messageDelay, batchSize, chatButtons] = await Promise.all([
        settingService.getSetting('notificationsEnabled', true),
        settingService.getSetting('autoSave', true),
        settingService.getSetting('messageDelay', 2000),
        settingService.getSetting('batchSize', 50),
        settingService.getSetting('chatButtonsConfig', DEFAULT_CHAT_BUTTONS)
      ]);

      setSettings({
        notificationsEnabled: notifications,
        autoSave,
        messageDelay,
        batchSize
      });

      setChatButtonsConfig(chatButtons);
    } catch (error) {
      debugLogger.error('Failed to load settings:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCurrentTenant = useCallback(() => {
    try {
      const storedTenant = localStorage.getItem('currentTenant');
      if (storedTenant) {
        setCurrentTenant(JSON.parse(storedTenant));
      }
    } catch (error) {
      debugLogger.error('Failed to load current tenant:', error);
    }
  }, []);

  const loadCurrentUser = useCallback(async () => {
    try {
      const user = await whatsappService.getCurrentUser();
      setCurrentUser(user);
    } catch (error) {
      debugLogger.error('Failed to load current user:', error);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    loadCurrentTenant();
    loadCurrentUser();
    loadVersionInfo().then(versionData => {
      if (versionData) {
        setVersionInfo(versionData);
      }
    });
  }, [loadSettings, loadCurrentTenant, loadCurrentUser]);

  const handleTenantBound = useCallback((result) => {
    setCurrentTenant(result.tenant);
    localStorage.setItem('currentTenant', JSON.stringify(result.tenant));
  }, []);

  const saveChatButtonsConfig = useCallback(async (newConfig) => {
    try {
      await settingService.setSetting('chatButtonsConfig', newConfig);
      whatsappService.sendToContent('CHAT_BUTTONS_CONFIG_UPDATED', {
        btnConfig: newConfig
      });
    } catch (error) {
      debugLogger.error('Failed to save chat buttons config:', error);
    }
  }, []);

  const handleChatButtonToggle = useCallback((buttonKey) => {
    const newConfig = {
      ...chatButtonsConfig,
      [buttonKey]: !chatButtonsConfig[buttonKey]
    };
    setChatButtonsConfig(newConfig);
    saveChatButtonsConfig(newConfig);
  }, [chatButtonsConfig, saveChatButtonsConfig]);

  const saveSettings = useCallback(async () => {
    setSaving(true);
    try {
      await Promise.all([
        settingService.setSetting('notificationsEnabled', settings.notificationsEnabled),
        settingService.setSetting('autoSave', settings.autoSave),
        settingService.setSetting('messageDelay', settings.messageDelay),
        settingService.setSetting('batchSize', settings.batchSize)
      ]);

      showAlert({
        title: t('success'),
        message: t('settingsUpdated'),
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to save settings:', error);
      showAlert({
        title: t('error'),
        message: t('failedToSaveSettings'),
        type: 'error'
      });
    } finally {
      setSaving(false);
    }
  }, [settings, showAlert, t]);

  const exportData = useCallback(async () => {
    try {
      const data = await statsService.exportData();
      const fileName = `wa-plus-backup-${new Date().toISOString().split('T')[0]}.json`;
      downloadJson(JSON.stringify(data, null, 2), fileName);
      // const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      // const url = URL.createObjectURL(blob);
      // const a = document.createElement('a');
      // a.href = url;
      // a.download = `wa-plus-backup-${new Date().toISOString().split('T')[0]}.json`;
      // a.click();
      // URL.revokeObjectURL(url);

      showAlert({
        title: t('success'),
        message: t('dataExported'),
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to export data:', error);
      showAlert({
        title: t('error'),
        message: t('exportFailed'),
        type: 'error'
      });
    }
  }, [showAlert, t]);

  const importData = useCallback(async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      const confirmed = await showConfirm({
        title: t('confirmDataReplace'),
        message: t('confirmDataReplaceMessage') || 'This will replace all existing data. Continue?',
        type: 'warning',
        confirmText: t('confirm') || 'Confirm',
        cancelText: t('cancel') || 'Cancel'
      });

      if (confirmed) {
        await statsService.importData(data);
        showAlert({
          title: t('success'),
          message: t('dataImported'),
          type: 'success'
        });
        setTimeout(() => window.location.reload(), 1000);
      }
    } catch (error) {
      debugLogger.error('Failed to import data:', error);
      showAlert({
        title: t('error'),
        message: t('importFailed'),
        type: 'error'
      });
    }

    event.target.value = '';
  }, [showAlert, showConfirm, t]);

  const clearAllData = useCallback(async () => {
    const firstConfirm = await showConfirm({
      title: t('confirmDataClear'),
      message: t('confirmDataClearMessage') || 'Are you sure you want to clear all data?',
      type: 'warning',
      confirmText: t('continue') || 'Continue',
      cancelText: t('cancel') || 'Cancel'
    });

    if (!firstConfirm) return;

    const finalConfirm = await showConfirm({
      title: t('confirmDataClearFinal'),
      message: t('confirmDataClearFinalMessage') || 'This action cannot be undone. All data will be permanently deleted.',
      type: 'danger',
      confirmText: t('deleteAll') || 'Delete All',
      cancelText: t('cancel') || 'Cancel'
    });

    if (finalConfirm) {
      try {
        await statsService.clearAllData();
        showAlert({
          title: t('success'),
          message: t('dataCleared'),
          type: 'success'
        });
        setTimeout(() => window.location.reload(), 1000);
      } catch (error) {
        debugLogger.error('Failed to clear data:', error);
        showAlert({
          title: t('error'),
          message: t('failedToClearData'),
          type: 'error'
        });
      }
    }
  }, [showAlert, showConfirm, t]);

  return {
    settings,
    setSettings,
    chatButtonsConfig,
    handleChatButtonToggle,
    versionInfo,
    loading,
    saving,
    saveSettings,
    currentTenant,
    currentUser,
    handleTenantBound,
    exportData,
    importData,
    clearAllData,
  };
};

export default useSettings;
