import React from 'react';
import { Info } from 'lucide-react';
import SettingSection from './SettingSection';

const AboutSection = ({ t, versionInfo }) => (
  <SettingSection title={t('about')}>
    <div className="space-y-4">
      <div className="flex items-center space-x-3">
        <div className="w-12 h-12 bg-wa-green rounded-lg flex items-center justify-center">
          <span className="text-white font-bold">WA+</span>
        </div>
        <div>
          <h3 className="font-semibold text-gray-900 dark:text-gray-100">WA Pro</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('version')} {versionInfo.version}
          </p>
          {versionInfo.buildTime && (
            <p className="text-xs text-gray-500 dark:text-gray-500">
              {t('buildTime') || 'Build Time'}: {versionInfo.buildTime}
            </p>
          )}
        </div>
      </div>

      <div className="text-sm text-gray-600 dark:text-gray-400">
        <p className="mb-2 whitespace-pre-wrap">{t('appDescription')}</p>
      </div>

      <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-l-4 border-blue-500">
        <div className="flex">
          <Info size={20} className="text-blue-500 mr-3 mt-0.5 flex-shrink-0" />
          <div className="text-sm">
            <p className="text-blue-800 dark:text-blue-200 font-medium mb-1">{t('privacyNotice')}</p>
            <p className="text-blue-700 dark:text-blue-300">{t('privacyDescription')}</p>
          </div>
        </div>
      </div>
    </div>
  </SettingSection>
);

export default AboutSection;
