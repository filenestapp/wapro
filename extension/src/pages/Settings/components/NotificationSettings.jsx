import React from 'react';
import SettingSection from './SettingSection';
import SettingRow from './SettingRow';

const NotificationSettings = ({ t, notificationsEnabled, onToggle }) => (
  <SettingSection title={t('notifications')} description={t('notificationsDescription')}>
    <SettingRow label={t('enableNotifications')} description={t('enableNotificationsDescription')}>
      <label className="flex items-center">
        <input
          type="checkbox"
          checked={notificationsEnabled}
          onChange={(e) => onToggle(e.target.checked)}
          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
        />
      </label>
    </SettingRow>
  </SettingSection>
);

export default NotificationSettings;
