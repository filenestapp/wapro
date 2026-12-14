import React from 'react';
import SettingSection from './SettingSection';
import SyncTimeManager from '../../../components/sync/SyncTimeManager';

const SyncTimeSection = ({ t }) => (
  <SettingSection
    title={t('syncTimeManagement') || 'Sync Time Management'}
    description={t('syncTimeManagementDescription') || 'View and manage the last sync time for each module'}
  >
    <SyncTimeManager />
  </SettingSection>
);

export default SyncTimeSection;
