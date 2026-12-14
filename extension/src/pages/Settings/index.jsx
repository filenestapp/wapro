import React, { useEffect, useRef } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { useTheme } from '../../hooks/useTheme';
import { useNotification } from '../../contexts/NotificationContext';
import SettingsHeader from './components/SettingsHeader';
import AppearanceSettings from './components/AppearanceSettings';
import ChatButtonsSettings from './components/ChatButtonsSettings';
import NotificationSettings from './components/NotificationSettings';
import AIAssistantBotInfo from './components/AIAssistantBotInfo';
import SyncTimeSection from './components/SyncTimeSection';
import AboutSection from './components/AboutSection';
import useSettings from './hooks/useSettings';
import { settingService } from '../../services/settingService';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

const Settings = () => {
  const { t, currentLanguage, changeLanguage } = useTranslation();
  const { theme, changeTheme } = useTheme();
  const { showAlert, showConfirm } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canUpdateSettings = hasOperation('settings:update');
  const hasShownBotInfoWarning = useRef(false);

  const {
    settings,
    setSettings,
    chatButtonsConfig,
    handleChatButtonToggle,
    versionInfo,
    loading,
    currentUser,
  } = useSettings(t, showAlert, showConfirm);

  // Check if we need to show bot info warning on mount
  useEffect(() => {
    const checkBotInfoAndShowWarning = async () => {
      try {
        // Prevent showing warning multiple times
        if (hasShownBotInfoWarning.current) {
          return;
        }

        const botInfo = await settingService.get('aiAssistantBotInfo');
        const hasValidBotInfo = botInfo?.role?.trim() && botInfo?.workContent?.trim();

        if (!hasValidBotInfo) {
          // Mark as shown
          hasShownBotInfoWarning.current = true;

          // Show warning alert
          showAlert({
            title: t('aiAssistantBotInfoRequired') || 'AI Assistant Bot Information Required',
            message: t('aiAssistantBotInfoWarning') || 'Please configure the AI Assistant bot information (role and work content) to enable better AI responses.',
            type: 'warning',
            duration: 0 // Don't auto-close
          });
        }
      } catch (error) {
        console.error('Failed to check bot info:', error);
      }
    };

    checkBotInfoAndShowWarning();
  }, [t, showAlert]);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full"></div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <SettingsHeader title={t('settings')} description={t('customizeExperience')} />

      <div className="space-y-6">
        {canUpdateSettings && <AIAssistantBotInfo t={t} />}

        <AppearanceSettings
          t={t}
          theme={theme}
          onThemeChange={(e) => canUpdateSettings && changeTheme(e.target.value)}
          currentLanguage={currentLanguage}
          onLanguageChange={(language) => canUpdateSettings && changeLanguage(language)}
        />

        <ChatButtonsSettings
          t={t}
          config={chatButtonsConfig}
          onToggle={canUpdateSettings ? handleChatButtonToggle : () => showAlert({ title: t('error'), message: 'No permission', type: 'error' })}
        />

        <NotificationSettings
          t={t}
          notificationsEnabled={settings.notificationsEnabled}
          onToggle={(value) => {
            if (!canUpdateSettings) {
              showAlert({ title: t('error'), message: 'No permission', type: 'error' });
              return;
            }
            setSettings(prev => ({ ...prev, notificationsEnabled: value }));
          }}
        />

        {!currentUser?.isBusiness && canUpdateSettings && <SyncTimeSection t={t} />}

        <AboutSection t={t} versionInfo={versionInfo} />
      </div>
    </div>
  );
};

export default Settings;
