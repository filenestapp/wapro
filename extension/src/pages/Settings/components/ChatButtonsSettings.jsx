import React from 'react';
import SettingSection from './SettingSection';
import SettingRow from './SettingRow';

const ChatButtonsSettings = ({ t, config, onToggle }) => (
  <SettingSection title={t('chatButtons')} description={t('chatButtonsDescription')}>
    <SettingRow label={t('smartReplyButton')} description={t('smartReplyButtonDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={config.showSmartReplyBtn}
          onChange={() => onToggle('showSmartReplyBtn')}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
    <SettingRow label={t('translateButton')} description={t('translateButtonDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={config.showTranslateBtn}
          onChange={() => onToggle('showTranslateBtn')}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
    <SettingRow label={t('screenshotButton')} description={t('screenshotButtonDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={config.showScreenshotBtn}
          onChange={() => onToggle('showScreenshotBtn')}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
    <SettingRow label={t('quickReplyButton')} description={t('quickReplyButtonDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={config.showQuickReplyBtn}
          onChange={() => onToggle('showQuickReplyBtn')}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
    <SettingRow label={t('aiAnalysisButton')} description={t('aiAnalysisButtonDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={config.showAIAnalysisBtn}
          onChange={() => onToggle('showAIAnalysisBtn')}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
  </SettingSection>
);

export default ChatButtonsSettings;
