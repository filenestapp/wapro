import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const syncMocks = vi.hoisted(() => ({
  getAllSyncTimes: vi.fn(),
  getSyncStatusSummary: vi.fn(),
  isCloudSyncTurnedOn: vi.fn(),
  setCloudSyncEnabled: vi.fn(),
  resetModuleSyncTime: vi.fn(),
  resetAllSyncTimes: vi.fn(),
}));

vi.mock('../../src/services/syncTimeManager', () => ({
  SYNC_MODULES: [],
  getAllSyncTimes: (...args) => syncMocks.getAllSyncTimes(...args),
  getSyncStatusSummary: (...args) => syncMocks.getSyncStatusSummary(...args),
  isCloudSyncTurnedOn: (...args) => syncMocks.isCloudSyncTurnedOn(...args),
  setCloudSyncEnabled: (...args) => syncMocks.setCloudSyncEnabled(...args),
  resetModuleSyncTime: (...args) => syncMocks.resetModuleSyncTime(...args),
  resetAllSyncTimes: (...args) => syncMocks.resetAllSyncTimes(...args),
}));

vi.mock('../../src/services/billingService', async (importOriginal) => ({
  ...(await importOriginal()),
  planAllowsCloudSync: () => true,
}));

import { TranslationProvider } from '../../src/hooks/useTranslation';
import SyncTimeManager from '../../src/components/sync/SyncTimeManager';
import { authService } from '../../src/services/authService';
import { appStartupManager } from '../../src/services/appStartupManager';
import { settingService } from '../../src/services/settingService';
import { translations } from '../../src/i18n/translations';

describe('SyncTimeManager Cloud Sync switch', () => {
  beforeEach(() => {
    syncMocks.getAllSyncTimes.mockResolvedValue([]);
    syncMocks.getSyncStatusSummary.mockResolvedValue({
      totalModules: 0,
      syncedModules: 0,
      notSyncedModules: 0,
      oldestSync: null,
      newestSync: null,
    });
    syncMocks.isCloudSyncTurnedOn.mockResolvedValue(false);
    syncMocks.setCloudSyncEnabled.mockResolvedValue(undefined);
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(appStartupManager, 'needsRestartForSync').mockReturnValue(false);
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('en');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('exposes role="switch", type="button", accessible name and toggles aria-checked on click', async () => {
    render(
      <TranslationProvider>
        <SyncTimeManager />
      </TranslationProvider>,
    );

    const cloudSwitch = await screen.findByRole('switch', { name: translations.en.cloudSync });
    expect(cloudSwitch).toHaveAttribute('type', 'button');
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'false'));

    fireEvent.click(cloudSwitch);
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'true'));
    expect(syncMocks.setCloudSyncEnabled).toHaveBeenCalledWith(true);

    fireEvent.click(cloudSwitch);
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'false'));
    expect(syncMocks.setCloudSyncEnabled).toHaveBeenLastCalledWith(false);
  });

  it('uses the localized Cloud Sync name as its accessible label', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('zh');
    syncMocks.isCloudSyncTurnedOn.mockResolvedValue(true);

    render(
      <TranslationProvider>
        <SyncTimeManager />
      </TranslationProvider>,
    );

    const cloudSwitch = await screen.findByRole('switch', { name: translations.zh.cloudSync });
    expect(cloudSwitch).toHaveAttribute('type', 'button');
    expect(cloudSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(cloudSwitch);
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'false'));
    expect(syncMocks.setCloudSyncEnabled).toHaveBeenCalledWith(false);
  });

  it('disables the switch and keeps the old aria-checked while toggling, then updates on resolve', async () => {
    let resolveToggle;
    syncMocks.setCloudSyncEnabled.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveToggle = resolve;
      }),
    );

    render(
      <TranslationProvider>
        <SyncTimeManager />
      </TranslationProvider>,
    );

    const cloudSwitch = await screen.findByRole('switch', { name: translations.en.cloudSync });
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'false'));
    expect(cloudSwitch).not.toBeDisabled();

    fireEvent.click(cloudSwitch);

    await waitFor(() => expect(cloudSwitch).toBeDisabled());
    expect(cloudSwitch).toHaveAttribute('aria-checked', 'false');
    expect(syncMocks.setCloudSyncEnabled).toHaveBeenCalledWith(true);

    await act(async () => {
      resolveToggle();
    });

    await waitFor(() => expect(cloudSwitch).not.toBeDisabled());
    expect(cloudSwitch).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps aria-checked and shows localized syncToggleFailed when toggling rejects', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('zh');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    syncMocks.isCloudSyncTurnedOn.mockResolvedValue(false);
    syncMocks.setCloudSyncEnabled.mockRejectedValueOnce(new Error('save failed'));

    render(
      <TranslationProvider>
        <SyncTimeManager />
      </TranslationProvider>,
    );

    const cloudSwitch = await screen.findByRole('switch', { name: translations.zh.cloudSync });
    await waitFor(() => expect(cloudSwitch).toHaveAttribute('aria-checked', 'false'));

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(cloudSwitch);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(syncMocks.setCloudSyncEnabled).toHaveBeenCalledWith(true);
    expect(cloudSwitch).not.toBeDisabled();
    expect(cloudSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(translations.zh.syncToggleFailed)).toBeInTheDocument();

    act(() => {
      vi.runAllTimers();
    });
    expect(screen.queryByText(translations.zh.syncToggleFailed)).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });
});
