import React from 'react';
import LanguageSelector from '../../../components/ui/LanguageSelector';
import SettingSection from './SettingSection';
import SettingRow from './SettingRow';

const AppearanceSettings = ({ t, theme, onThemeChange, currentLanguage, onLanguageChange }) => (
  <SettingSection title={t('appearance')} description={t('customizeExperience')}>
    <SettingRow label={t('theme')} description={t('themeDescription')}>
      <select value={theme} onChange={onThemeChange} className="input-field w-32">
        <option value="light">{t('light')}</option>
        <option value="dark">{t('dark')}</option>
        <option value="system">{t('system')}</option>
      </select>
    </SettingRow>
    <SettingRow label={t('language')} description={t('languageDescription')}>
      <div className="w-60">
        <LanguageSelector value={currentLanguage} onChange={onLanguageChange} placeholder={t('selectLanguage')} />
      </div>
    </SettingRow>
  </SettingSection>
);

export default AppearanceSettings;
