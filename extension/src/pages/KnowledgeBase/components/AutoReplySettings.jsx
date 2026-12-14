import React, { useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { PhoneCall, Power, PowerOff, Edit3, Save, X } from 'lucide-react';
import { settingService } from '../../../services/settingService';
import whatsappService from '../../../services/whatsapp';

const DEFAULT_CALL_AUTO_REPLY_SETTINGS = {
  missed: {
    enabled: false,
    source: 'knowledge',
    customMessage: ''
  },
  rejected: {
    enabled: false,
    source: 'knowledge',
    customMessage: ''
  }
};

const normalizeCallAutoReplySettings = (settings = {}) => {
  const parsedSettings = typeof settings === 'string'
    ? (() => {
      try {
        return JSON.parse(settings);
      } catch (_error) {
        return {};
      }
    })()
    : settings;

  return {
    missed: {
      ...DEFAULT_CALL_AUTO_REPLY_SETTINGS.missed,
      ...(parsedSettings?.missed || {})
    },
    rejected: {
      ...DEFAULT_CALL_AUTO_REPLY_SETTINGS.rejected,
      ...(parsedSettings?.rejected || {})
    }
  };
};

/**
 * Auto-reply settings component
 */
const AutoReplySettings = ({
  autoReplyEnabled,
  setAutoReplyEnabled,
  autoReplyMessage,
  setAutoReplyMessage,
  callAutoReplySettings,
  setCallAutoReplySettings,
  saving,
  setSaving,
  onAutoReplyStateChange,
  showToast,
  t
}) => {
  const [editingAutoReply, setEditingAutoReply] = useState(false);
  const normalizedCallSettings = normalizeCallAutoReplySettings(callAutoReplySettings);

  const updateCallAutoReplySetting = (type, patch) => {
    setCallAutoReplySettings((current) => {
      const normalized = normalizeCallAutoReplySettings(current);
      return {
        ...normalized,
        [type]: {
          ...normalized[type],
          ...patch
        }
      };
    });
  };

  // Handle auto-reply enabled toggle
  const handleAutoReplyToggle = async (e) => {
    const newEnabled = e.target.checked;
    setAutoReplyEnabled(newEnabled);

    // Save immediately and notify parent
    try {
      await settingService.setSetting('autoReplyEnabled', newEnabled);
      whatsappService.sendToContent(
        'AUTO_REPLY_STATE_CHANGED',
        { autoReplyEnabled: newEnabled }
      );
    } catch (err) {
      debugLogger.error('Failed to save auto-reply state:', err);
      // Revert on error
      setAutoReplyEnabled(!newEnabled);
    }
  };

  // Save auto-reply settings
  const saveAutoReplySettings = async () => {
    setSaving(true);
    try {
      await Promise.all([
        settingService.setSetting('autoReplyEnabled', autoReplyEnabled),
        settingService.setSetting('autoReplyMessage', autoReplyMessage),
        settingService.setSetting('callAutoReplySettings', normalizedCallSettings)
      ]);
      setEditingAutoReply(false);

      // Notify parent window (content script) about the change
      whatsappService.sendToContent(
        'AUTO_REPLY_STATE_CHANGED',
        {
          autoReplyEnabled: autoReplyEnabled,
          autoReplyMessage: autoReplyMessage,
          callAutoReplySettings: normalizedCallSettings,
        }
      );

      showToast({
        type: 'success',
        title: 'Success',
        message: t('autoReplySettingsSaved')
      });
    } catch (err) {
      debugLogger.error('Failed to save auto-reply settings:', err);
      showToast({
        type: 'error',
        title: 'Error',
        message: t('failedToSaveSettings')
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="flex items-center">
            {autoReplyEnabled ? (
              <Power size={20} className="text-green-500 mr-2" />
            ) : (
              <PowerOff size={20} className="text-gray-400 mr-2" />
            )}
          </div>
          <div>
            <div className="font-medium text-gray-900 dark:text-gray-100">
              {t('enableAutoReply')}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">
              {autoReplyEnabled ? t('autoReplyActive') : t('autoReplyInactive')}
            </div>
          </div>
        </div>
        <label className="flex items-center">
          <input
            type="checkbox"
            checked={autoReplyEnabled}
            onChange={handleAutoReplyToggle}
            className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
          />
        </label>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium text-gray-900 dark:text-gray-100">
              {t('autoReplyMessage')}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('autoReplyFallbackDescription')}
            </div>
          </div>
          <button
            onClick={() => setEditingAutoReply(!editingAutoReply)}
            className="text-wa-green hover:text-wa-green-dark flex items-center text-sm"
          >
            <Edit3 size={14} className="mr-1" />
            {editingAutoReply ? t('cancel') : t('edit')}
          </button>
        </div>

        {editingAutoReply ? (
          <div className="space-y-3">
            <textarea
              value={autoReplyMessage}
              onChange={(e) => setAutoReplyMessage(e.target.value)}
              placeholder={t('autoReplyMessagePlaceholder')}
              className="w-full h-24 p-3 border border-gray-300 dark:border-gray-600 rounded-lg resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100"
            />
            <div className="flex space-x-2">
              <button
                onClick={saveAutoReplySettings}
                disabled={saving}
                className="btn-primary flex items-center text-sm"
              >
                {saving ? (
                  <>
                    <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full mr-2"></div>
                    {t('saving')}
                  </>
                ) : (
                  <>
                    <Save size={14} className="mr-2" />
                    {t('save')}
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setEditingAutoReply(false);
                }}
                className="btn-secondary flex items-center text-sm"
              >
                <X size={14} className="mr-2" />
                {t('cancel')}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
            <p className="text-gray-700 dark:text-gray-300 text-sm">
              {autoReplyMessage || t('noAutoReplyMessage')}
            </p>
          </div>
        )}
      </div>

      <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
        <div className="flex items-start space-x-3 mb-4">
          <PhoneCall size={20} className="text-wa-green mt-0.5" />
          <div>
            <div className="font-medium text-gray-900 dark:text-gray-100">
              {t('callAutoReply')}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('callAutoReplyDescription')}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <CallAutoReplyCard
            type="missed"
            title={t('missedCallAutoReply')}
            description={t('missedCallAutoReplyDescription')}
            settings={normalizedCallSettings.missed}
            onChange={(patch) => updateCallAutoReplySetting('missed', patch)}
            t={t}
          />
          <CallAutoReplyCard
            type="rejected"
            title={t('rejectedCallAutoReply')}
            description={t('rejectedCallAutoReplyDescription')}
            settings={normalizedCallSettings.rejected}
            onChange={(patch) => updateCallAutoReplySetting('rejected', patch)}
            t={t}
          />
        </div>

        <div className="flex justify-end mt-4">
          <button
            onClick={saveAutoReplySettings}
            disabled={saving}
            className="btn-primary flex items-center text-sm"
          >
            {saving ? (
              <>
                <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full mr-2"></div>
                {t('saving')}
              </>
            ) : (
              <>
                <Save size={14} className="mr-2" />
                {t('save')}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

const CallAutoReplyCard = ({ title, description, settings, onChange, t }) => (
  <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-3">
    <div className="flex items-start justify-between gap-3">
      <div>
        <div className="font-medium text-gray-900 dark:text-gray-100">{title}</div>
        <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">{description}</div>
      </div>
      <input
        type="checkbox"
        checked={!!settings.enabled}
        onChange={(event) => onChange({ enabled: event.target.checked })}
        className="mt-1 rounded border-gray-300 text-wa-green focus:ring-wa-green"
      />
    </div>

    <div>
      <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
        {t('replyContentSource')}
      </label>
      <select
        value={settings.source}
        onChange={(event) => onChange({ source: event.target.value })}
        className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
      >
        <option value="knowledge">{t('knowledgeBase')}</option>
        <option value="custom">{t('customMessage')}</option>
      </select>
    </div>

    {settings.source === 'custom' && (
      <textarea
        value={settings.customMessage}
        onChange={(event) => onChange({ customMessage: event.target.value })}
        placeholder={t('callAutoReplyCustomMessagePlaceholder')}
        className="w-full h-24 p-3 border border-gray-300 dark:border-gray-600 rounded-lg resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100 text-sm"
      />
    )}
  </div>
);

export default AutoReplySettings;
