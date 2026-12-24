import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const mocks = vi.hoisted(() => ({ turnedOn: true }));
vi.mock('../../src/services/syncTimeManager', () => ({
  SYNC_MODULES: [{ key: 'actions', name: 'Workflow' }],
  getAllSyncTimes: async () => [],
  getSyncStatusSummary: async () => null,
  isCloudSyncTurnedOn: async () => mocks.turnedOn,
  setCloudSyncEnabled: vi.fn(),
  resetModuleSyncTime: vi.fn(),
  resetAllSyncTimes: vi.fn(),
}));

import { TranslationProvider } from '../../src/hooks/useTranslation';
import SyncTimeManager from '../../src/components/sync/SyncTimeManager';
import { SYNC_QUEUE_EVENT, syncQueue } from '../../src/services/dataProviders/syncQueue';
import { settingService } from '../../src/services/settingService';
import { translations } from '../../src/i18n/translations';

const en = translations.en;
let unsynced;
const show = () => render(<TranslationProvider><SyncTimeManager /></TranslationProvider>);

describe('changes that were not synced', () => {
  beforeEach(() => {
    mocks.turnedOn = true;
    unsynced = { waiting: 0, refused: [{ module: 'actions', count: 2 }, { module: 'settings', count: 1 }] };
    vi.spyOn(syncQueue, 'getUnsynced').mockImplementation(async () => unsynced);
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('en');
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('are shown by type and disappear once they are sent', async () => {
    const retry = vi.spyOn(syncQueue, 'retryRefused').mockImplementation(async () => {
      unsynced = { waiting: 0, refused: [] };
      window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT));
    });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Workflow (2), Settings (1)');
    fireEvent.click(screen.getByRole('button', { name: en.syncRefusedRetry }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('are only given up after a confirmation', async () => {
    const dismiss = vi.spyOn(syncQueue, 'dismissRefused').mockResolvedValue();
    show();
    fireEvent.click(await screen.findByRole('button', { name: en.syncRefusedDismiss }));
    expect(await screen.findByText(en.syncRefusedDismissConfirm)).toBeInTheDocument();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: en.syncRefusedDismiss })[0]);
    await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1));
  });

  it('that still wait are counted', async () => {
    unsynced = { waiting: 0, refused: [] };
    show();
    await screen.findByRole('switch');
    unsynced = { waiting: 4, refused: [] };
    act(() => { window.dispatchEvent(new CustomEvent(SYNC_QUEUE_EVENT)); });
    expect(await screen.findByText(en.syncWaitingChanges.replace('{count}', '4'))).toBeInTheDocument();
  });

  it('are not shown while Cloud Sync is off', async () => {
    mocks.turnedOn = false;
    show();
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('have every text in every language', () => {
    for (const language of ['en', 'zh', 'es', 'pt']) {
      for (const key of ['syncWaitingChanges', 'syncRefusedTitle', 'syncRefusedDesc', 'syncRefusedRetry', 'syncRefusedDismiss', 'syncRefusedDismissConfirm']) {
        expect(translations[language][key], `${key} in ${language}`).toBeTruthy();
      }
    }
  });
});
