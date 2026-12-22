import React from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import enSync from '../../src/i18n/locales/en/sync.js';
import enCommon from '../../src/i18n/locales/en/common.js';
import enBilling from '../../src/i18n/locales/en/billing.js';
import zhSync from '../../src/i18n/locales/zh/sync.js';
import zhCommon from '../../src/i18n/locales/zh/common.js';
import zhBilling from '../../src/i18n/locales/zh/billing.js';
import esSync from '../../src/i18n/locales/es/sync.js';
import esCommon from '../../src/i18n/locales/es/common.js';
import esBilling from '../../src/i18n/locales/es/billing.js';
import ptSync from '../../src/i18n/locales/pt/sync.js';
import ptCommon from '../../src/i18n/locales/pt/common.js';
import ptBilling from '../../src/i18n/locales/pt/billing.js';

const localeMaps = {
  en: { ...enCommon, ...enBilling, ...enSync },
  zh: { ...zhCommon, ...zhBilling, ...zhSync },
  es: { ...esCommon, ...esBilling, ...esSync },
  pt: { ...ptCommon, ...ptBilling, ...ptSync },
};

const mocks = vi.hoisted(() => ({
  locale: 'en',
  getAllSyncTimes: vi.fn(),
  getSyncStatusSummary: vi.fn(),
  isCloudSyncTurnedOn: vi.fn(),
  setCloudSyncEnabled: vi.fn(),
  resetModuleSyncTime: vi.fn(),
  resetAllSyncTimes: vi.fn(),
  triggerSync: vi.fn(),
  triggerSyncWithResult: vi.fn(),
  needsRestartForSync: vi.fn(),
  isAuthenticated: vi.fn(),
  openSignInPrompt: vi.fn(),
  canRunModuleFullSync: vi.fn(),
  runModuleFullSync: vi.fn(),
  planAllowsCloudSync: vi.fn(),
  getSubscription: vi.fn(),
  isAccountEmailUnverified: vi.fn(() => false),
}));

vi.mock('../../src/hooks/useTranslation', () => ({
  useTranslation: () => ({
    currentLanguage: mocks.locale,
    t: (key, variables = {}) => {
      const map = localeMaps[mocks.locale] || localeMaps.en;
      let text = map[key] || localeMaps.en[key] || key;
      if (typeof text === 'string' && variables && Object.keys(variables).length > 0) {
        text = text.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (match, doubleVar, singleVar) => {
          const varName = doubleVar || singleVar;
          return variables[varName] !== undefined ? String(variables[varName]) : match;
        });
      }
      return text;
    },
  }),
}));

vi.mock('../../src/services/syncTimeManager', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getAllSyncTimes: mocks.getAllSyncTimes,
    getSyncStatusSummary: mocks.getSyncStatusSummary,
    isCloudSyncTurnedOn: mocks.isCloudSyncTurnedOn,
    setCloudSyncEnabled: mocks.setCloudSyncEnabled,
    resetModuleSyncTime: mocks.resetModuleSyncTime,
    resetAllSyncTimes: mocks.resetAllSyncTimes,
  };
});

vi.mock('../../src/services/appStartupManager', () => ({
  appStartupManager: {
    triggerSync: mocks.triggerSync,
    triggerSyncWithResult: mocks.triggerSyncWithResult,
    needsRestartForSync: mocks.needsRestartForSync,
  },
}));

vi.mock('../../src/services/authService', () => ({
  authService: {
    isAuthenticated: mocks.isAuthenticated,
  },
}));

vi.mock('../../src/services/auth/signInPrompt', () => ({
  openSignInPrompt: mocks.openSignInPrompt,
}));

vi.mock('../../src/services/sync/moduleFullSyncService', () => ({
  canRunModuleFullSync: mocks.canRunModuleFullSync,
  runModuleFullSync: mocks.runModuleFullSync,
}));

vi.mock('../../src/services/billingService', () => ({
  planAllowsCloudSync: mocks.planAllowsCloudSync,
  isAccountEmailUnverified: mocks.isAccountEmailUnverified,
  billingService: { getSubscription: mocks.getSubscription },
}));

import SyncTimeManager from '../../src/components/sync/SyncTimeManager';

async function triggerManualSyncFromUI(locale = 'en') {
  const map = localeMaps[locale];
  render(<SyncTimeManager />);

  const manualSyncBtn = await screen.findByRole('button', { name: map.manualSync });
  fireEvent.click(manualSyncBtn);

  const confirmBtn = await screen.findByRole('button', { name: map.syncNow });
  fireEvent.click(confirmBtn);
}

describe('SyncTimeManager manual sync feedback', () => {
  // Prompt closes itself 150 ms after a click. Let the last timer end before the test window is gone.
  afterAll(() => new Promise((resolve) => setTimeout(resolve, 200)));

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locale = 'en';
    mocks.isAuthenticated.mockReturnValue(true);
    mocks.planAllowsCloudSync.mockReset().mockReturnValue(true);
    mocks.getSubscription.mockResolvedValue(null);
    mocks.needsRestartForSync.mockReturnValue(false);
    mocks.isCloudSyncTurnedOn.mockResolvedValue(true);
    mocks.canRunModuleFullSync.mockReturnValue(false);
    mocks.getAllSyncTimes.mockResolvedValue([
      {
        module: { key: 'contacts', name: 'Contacts', storageKey: 'cloudContactsLastSync' },
        lastSyncTime: new Date('2026-12-22T00:00:00Z'),
      },
    ]);
    mocks.getSyncStatusSummary.mockResolvedValue({
      totalModules: 1,
      syncedModules: 1,
      notSyncedModules: 0,
      oldestSync: new Date('2026-12-22T00:00:00Z'),
      newestSync: new Date('2026-12-22T00:00:00Z'),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows success toast when all modules succeed', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: true,
      outcome: 'succeeded',
      modules: [{ module: 'contacts', status: 'succeeded' }],
      succeededModules: ['contacts'],
      failedModules: [],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(enSync.manualSyncSuccess);
    expect(mocks.getAllSyncTimes).toHaveBeenCalledTimes(2);
  });

  it('shows partial warning naming failed modules without raw error text or contact data', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: true,
      outcome: 'partial',
      modules: [
        { module: 'contacts', status: 'failed' },
        { module: 'messages', status: 'succeeded' },
        { module: 'campaigns', status: 'failed' },
      ],
      succeededModules: ['messages'],
      failedModules: ['contacts', 'campaigns'],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
    expect(alert.textContent).toContain('Contacts');
    expect(alert.textContent).toContain('Campaigns');
    expect(alert.textContent).not.toContain('Message Templates');
    expect(mocks.getAllSyncTimes).toHaveBeenCalledTimes(2);
  });

  it('shows partial warning when a module is skipped because another sync is running', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: true,
      outcome: 'partial',
      modules: [
        { module: 'contacts', status: 'succeeded' },
        { module: 'chatList', status: 'skipped' },
      ],
      succeededModules: ['contacts'],
      failedModules: [],
      skippedModules: ['chatList'],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
    expect(alert.textContent).toContain('Chat Messages');
  });

  it('shows failure toast when all modules fail', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: true,
      outcome: 'failed',
      modules: [{ module: 'contacts', status: 'failed' }],
      succeededModules: [],
      failedModules: ['contacts'],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(enSync.manualSyncFailed);
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
  });

  it('shows restart-required toast when sync stops due to session change while signed in', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: false,
      outcome: 'not_run',
      sessionChanged: true,
      modules: [{ module: 'contacts', status: 'succeeded' }],
      succeededModules: ['contacts'],
      failedModules: [],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(enBilling.cloudSyncRestartRequired);
    expect(alert.textContent).not.toContain(enSync.manualSyncFailed);
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
    await waitFor(() => {
      expect(mocks.getAllSyncTimes).toHaveBeenCalledTimes(1);
    });
  });

  it('shows failure toast when user signs out during manual sync', async () => {
    mocks.triggerSyncWithResult.mockImplementation(async () => {
      mocks.isAuthenticated.mockReturnValue(false);
      return {
        ran: false,
        outcome: 'not_run',
        sessionChanged: true,
        modules: [{ module: 'contacts', status: 'succeeded' }],
        succeededModules: ['contacts'],
        failedModules: [],
        skippedModules: [],
      };
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(enSync.manualSyncFailed);
    expect(alert.textContent).not.toContain(enBilling.cloudSyncRestartRequired);
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
    expect(mocks.triggerSyncWithResult).toHaveBeenCalledTimes(1);
    expect(mocks.openSignInPrompt).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mocks.getAllSyncTimes).toHaveBeenCalledTimes(1);
    });
  });

  it('shows failure toast when sync did not run without a session change', async () => {
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: false,
      outcome: 'not_run',
      modules: [],
      succeededModules: [],
      failedModules: [],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('en');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(enSync.manualSyncFailed);
    expect(alert.textContent).not.toContain(enBilling.cloudSyncRestartRequired);
    expect(alert.textContent).not.toContain(enSync.manualSyncSuccess);
    await waitFor(() => {
      expect(mocks.getAllSyncTimes).toHaveBeenCalledTimes(1);
    });
  });

  it('uses localized module names in Chinese for partial failure', async () => {
    mocks.locale = 'zh';
    mocks.triggerSyncWithResult.mockResolvedValue({
      ran: true,
      outcome: 'partial',
      modules: [
        { module: 'contacts', status: 'failed' },
        { module: 'campaigns', status: 'failed' },
        { module: 'settings', status: 'succeeded' },
      ],
      succeededModules: ['settings'],
      failedModules: ['contacts', 'campaigns'],
      skippedModules: [],
    });

    await triggerManualSyncFromUI('zh');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(zhSync.syncModuleContacts);
    expect(alert.textContent).toContain(zhSync.syncModuleCampaigns);
    expect(alert.textContent).not.toContain(zhSync.manualSyncSuccess);
  });

  it('defines manual sync messages and all module names in en, zh, es and pt', () => {
    const requiredKeys = [
      'manualSyncSuccess',
      'manualSyncPartial',
      'manualSyncFailed',
      'manualSyncError',
      'syncModuleContacts',
      'syncModuleMessages',
      'syncModuleTodos',
      'syncModuleKnowledge',
      'syncModuleCampaigns',
      'syncModuleTimeBasedReplies',
      'syncModuleActions',
      'syncModuleCustomTags',
      'syncModuleAiPrompts',
      'syncModuleAiAnalysisReports',
      'syncModuleMedia',
      'syncModuleChatList',
      'syncModuleCallLogs',
      'syncModulePlugins',
      'syncModuleSettings',
    ];

    for (const [lang, locale] of Object.entries({ en: enSync, zh: zhSync, es: esSync, pt: ptSync })) {
      for (const key of requiredKeys) {
        expect(locale[key], `${lang}.${key} should be defined`).toBeTruthy();
      }
      expect(locale.manualSyncPartial, `${lang}.manualSyncPartial should interpolate {modules}`).toContain('{modules}');
    }
  });

  describe('on a plan without cloud sync', () => {
    const upgrade = vi.fn();

    beforeEach(() => {
      mocks.planAllowsCloudSync.mockReturnValue(false);
      window.addEventListener('billing:open-upgrade', upgrade);
    });
    afterEach(() => window.removeEventListener('billing:open-upgrade', upgrade));

    it('offers the upgrade instead of a failed manual sync', async () => {
      await triggerManualSyncFromUI('en');

      await waitFor(() => expect(upgrade).toHaveBeenCalledTimes(1));
      expect(upgrade.mock.calls[0][0].detail).toEqual({ code: 'UPGRADE_REQUIRED', feature: 'cloud_sync' });
      expect(mocks.triggerSyncWithResult).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('syncs when the plan was upgraded a moment ago', async () => {
      mocks.getSubscription.mockImplementation(async () => { mocks.planAllowsCloudSync.mockReturnValue(true); });
      mocks.triggerSyncWithResult.mockResolvedValue({ ran: true, outcome: 'succeeded', modules: [] });

      await triggerManualSyncFromUI('en');

      await waitFor(() => expect(mocks.triggerSyncWithResult).toHaveBeenCalledTimes(1));
      expect(mocks.getSubscription).toHaveBeenCalledTimes(1);
      expect(upgrade).not.toHaveBeenCalled();
    });

    it('does not turn cloud sync on, and says that only local data is used', async () => {
      mocks.isCloudSyncTurnedOn.mockResolvedValue(false);
      const { container } = render(<SyncTimeManager />);
      await screen.findByText(enSync.cloudSyncDisabledDesc);
      fireEvent.click(container.querySelector('button.rounded-full'));
      await waitFor(() => expect(upgrade).toHaveBeenCalledTimes(1));
      expect(mocks.setCloudSyncEnabled).not.toHaveBeenCalled();
    });

    it('can still be turned off', async () => {
      const { container } = render(<SyncTimeManager />);
      await screen.findByText(enSync.cloudSyncDisabledDesc);
      await waitFor(() => expect(container.querySelector('button.rounded-full.bg-wa-green')).not.toBeNull());
      fireEvent.click(container.querySelector('button.rounded-full'));
      await waitFor(() => expect(mocks.setCloudSyncEnabled).toHaveBeenCalledWith(false));
      expect(upgrade).not.toHaveBeenCalled();
    });

    it('asks an unverified account to verify its email instead', async () => {
      mocks.isAccountEmailUnverified.mockReturnValueOnce(true);
      const verify = vi.fn();
      window.addEventListener('billing:open-account-email', verify);
      await triggerManualSyncFromUI('en');
      await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
      window.removeEventListener('billing:open-account-email', verify);
      expect(upgrade).not.toHaveBeenCalled();
    });
  });
});
