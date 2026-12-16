import React, { useCallback, useState } from 'react';
import { ChevronDown, ChevronRight, Loader } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useTheme } from '../../hooks/useTheme';
import { useNotification } from '../../contexts/NotificationContext';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import LanguageSelector from '../../components/ui/LanguageSelector';
import Switch from '../../components/ui/Switch';
import SyncTimeManager from '../../components/sync/SyncTimeManager';
import BusinessEditor from './components/BusinessEditor';
import { CHAT_BUTTONS, useSettings } from './hooks/useSettings';

const THEMES = ['light', 'dark', 'system'];

const Group = ({ title, children }) => (
  <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
    <h2 className="px-5 pb-1 pt-4 text-sm font-semibold text-gray-600 dark:text-gray-300">{title}</h2>
    <ul className="divide-y divide-gray-100 dark:divide-gray-700/70">{children}</ul>
  </section>
);

const Row = ({ label, hint, hintTone, children, id }) => (
  <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
    <div className="min-w-[180px] flex-1">
      <p id={id} className="text-sm text-[#16132B] dark:text-gray-100">{label}</p>
      {hint && (
        <p className={`mt-0.5 text-xs ${hintTone === 'warn' ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
          {hint}
        </p>
      )}
    </div>
    {children}
  </li>
);

const LinkRow = ({ label, hint, onClick }) => (
  <li>
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-[#16132B] dark:text-gray-100">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
      </span>
      <ChevronRight className="h-4 w-4 flex-none text-gray-400" aria-hidden="true" />
    </button>
  </li>
);

const Settings = ({ onPageChange }) => {
  const { t, currentLanguage, changeLanguage } = useTranslation();
  const { theme, changeTheme } = useTheme();
  const { showToast } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canUpdate = hasOperation('settings:update');
  const settings = useSettings();
  const [editingBusiness, setEditingBusiness] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);

  const closeEditor = useCallback(() => setEditingBusiness(false), []);

  const saveBusiness = async (info) => {
    try {
      await settings.saveBusiness(info);
      setEditingBusiness(false);
      showToast({ type: 'success', message: t('spSaved') });
    } catch {
      showToast({ type: 'error', message: t('spSaveFailed') });
    }
  };

  const toggleButton = async (key, on) => {
    try {
      await settings.setChatButton(key, on);
    } catch {
      showToast({ type: 'error', message: t('spSaveFailed') });
    }
  };

  const { business } = settings;
  const hasBusiness = business.role.trim() && business.workContent.trim();
  const businessSummary = hasBusiness ? [business.role, business.workContent].join(' · ') : t('spBusinessEmpty');

  if (settings.loading) {
    return (
      <div className="theme-grape flex flex-1 items-center justify-center bg-[#FAF9FF] dark:bg-gray-900">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="theme-grape relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-6">
          <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('spTitle')}</h1>

          <Group title={t('spAiGroup')}>
            <li>
              <button
                type="button"
                onClick={() => setEditingBusiness(true)}
                className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-[#16132B] dark:text-gray-100">{t('spBusinessRow')}</span>
                  <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('spBusinessHint')}</span>
                </span>
                <span className={`max-w-[45%] truncate text-sm ${hasBusiness ? 'text-gray-600 dark:text-gray-300' : 'text-[#B42318] dark:text-red-300'}`}>
                  {businessSummary}
                </span>
                <ChevronRight className="h-4 w-4 flex-none text-gray-400" aria-hidden="true" />
              </button>
            </li>
          </Group>

          <Group title={t('spChatGroup')}>
            {CHAT_BUTTONS.map((key) => (
              <Row key={key} id={`sp-${key}`} label={t(`spBtn_${key}`)} hint={t(`spBtnHint_${key}`)}>
                <Switch
                  size="sm"
                  checked={Boolean(settings.chatButtons[key])}
                  disabled={!canUpdate}
                  onChange={(on) => toggleButton(key, on)}
                  ariaLabel={t(`spBtn_${key}`)}
                />
              </Row>
            ))}
          </Group>

          <Group title={t('spGeneralGroup')}>
            <Row label={t('spLanguage')} hint={t('spLanguageHint')}>
              <div className="w-56">
                <LanguageSelector
                  value={currentLanguage}
                  onChange={(code) => code && canUpdate && changeLanguage(code)}
                  clearable={false}
                  disabled={!canUpdate}
                  placeholder={t('selectLanguage')}
                />
              </div>
            </Row>
            <Row label={t('spAppearance')}>
              <div role="radiogroup" aria-label={t('spAppearance')} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900/60">
                {THEMES.map((option) => {
                  const on = theme === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!canUpdate}
                      onClick={() => changeTheme(option)}
                      className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm transition-colors ${
                        on
                          ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                          : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                      }`}
                    >
                      {t(`spTheme_${option}`)}
                    </button>
                  );
                })}
              </div>
            </Row>
          </Group>

          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <button
              type="button"
              onClick={() => setAdvancedOpen((open) => !open)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center gap-4 px-5 py-4 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{t('spAdvanced')}</span>
                <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('spAdvancedHint')}</span>
              </span>
              <ChevronDown className={`h-4 w-4 flex-none text-gray-400 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {advancedOpen && (
              <ul className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-700/70 dark:border-gray-700/70">
                <LinkRow label={t('spConnections')} hint={t('spConnectionsHint')} onClick={() => onPageChange?.('credentials')} />
                <LinkRow label={t('spPlugins')} hint={t('spPluginsHint')} onClick={() => onPageChange?.('plugins')} />
                {!settings.isBusinessAccount && canUpdate && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setSyncOpen((open) => !open)}
                      aria-expanded={syncOpen}
                      className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-[#16132B] dark:text-gray-100">{t('spSync')}</span>
                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('spSyncHint')}</span>
                      </span>
                      <ChevronDown className={`h-4 w-4 flex-none text-gray-400 transition-transform ${syncOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                    {syncOpen && (
                      <div className="px-5 pb-4">
                        <SyncTimeManager />
                      </div>
                    )}
                  </li>
                )}
                <li className="px-5 py-4 text-xs leading-5 text-gray-500 dark:text-gray-400">
                  <p>
                    {t('spVersion', { version: settings.versionInfo?.version || '—' })}
                    {settings.versionInfo?.buildTime ? ` (${settings.versionInfo.buildTime})` : ''}
                  </p>
                  <p className="mt-1">{t('spPrivacy')}</p>
                </li>
              </ul>
            )}
          </section>
        </div>
      </div>

      {editingBusiness && (
        <>
          <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={closeEditor} aria-hidden="true" />
          <aside
            aria-label={t('spBusinessTitle')}
            className="absolute inset-y-0 right-0 z-30 flex w-[420px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          >
            <BusinessEditor info={business} canUpdate={canUpdate} onSave={saveBusiness} onClose={closeEditor} t={t} />
          </aside>
        </>
      )}
    </div>
  );
};

export default Settings;
