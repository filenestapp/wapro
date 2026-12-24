import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const sync = vi.hoisted(() => ({ isCloudSyncTurnedOn: vi.fn(), setCloudSyncEnabled: vi.fn() }));
vi.mock('../../src/services/syncTimeManager', async (importOriginal) => ({ ...(await importOriginal()), ...sync }));

import { TranslationProvider } from '../../src/hooks/useTranslation';
import SharedContentNotice from '../../src/components/sync/SharedContentNotice';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { settingService } from '../../src/services/settingService';
import { translations } from '../../src/i18n/translations';

const en = translations.en;
const BUSINESS = { tenantId: 7, effectivePlanCode: 'business', features: { cloud_sync: true } };
let role;
let signedIn;
const onSynced = vi.fn();

const show = async () => {
  await act(async () => {
    render(<TranslationProvider><SharedContentNotice onSynced={onSynced} /></TranslationProvider>);
  });
};
const button = () => screen.queryByRole('button', { name: en.sharedContentTurnOn });

describe('SharedContentNotice', () => {
  beforeEach(() => {
    role = 'user';
    signedIn = true;
    onSynced.mockReset();
    sync.isCloudSyncTurnedOn.mockReset().mockResolvedValue(false);
    sync.setCloudSyncEnabled.mockReset().mockResolvedValue(undefined);
    cacheSubscriptionSnapshot(BUSINESS);
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    vi.spyOn(authService, 'getState').mockImplementation(() => ({ userAuth: { user: { id: 3, role }, tenant: { id: 7 } } }));
    vi.spyOn(appStartupManager, 'needsRestartForSync').mockReturnValue(false);
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('en');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('says what is missing and what turning on uploads, and turns nothing on by itself', async () => {
    await show();
    expect(await screen.findByText(en.sharedContentOffBody)).toBeVisible();
    expect(button()).toBeEnabled();
    expect(sync.setCloudSyncEnabled).not.toHaveBeenCalled();
  });

  it.each([
    ['the owner', () => { role = 'owner'; }],
    ['a guest', () => { signedIn = false; }],
    ['a Pro workspace', () => cacheSubscriptionSnapshot({ ...BUSINESS, effectivePlanCode: 'pro' })],
    ['a plan read for another workspace', () => cacheSubscriptionSnapshot({ ...BUSINESS, tenantId: 8 })],
    ['an unknown plan', () => cacheSubscriptionSnapshot(null)],
    ['a member with Cloud Sync on', () => sync.isCloudSyncTurnedOn.mockResolvedValue(true)],
  ])('shows nothing to %s', async (_who, prepare) => {
    prepare();
    await show();
    expect(sync.isCloudSyncTurnedOn).toHaveBeenCalled();
    expect(screen.queryByText(en.sharedContentOffTitle)).toBeNull();
  });

  it('follows a plan that arrives later or ends', async () => {
    cacheSubscriptionSnapshot(null);
    await show();
    expect(button()).toBeNull();
    act(() => cacheSubscriptionSnapshot(BUSINESS));
    expect(button()).toBeVisible();
    act(() => cacheSubscriptionSnapshot({ ...BUSINESS, effectivePlanCode: 'free', features: {} }));
    expect(button()).toBeNull();
  });

  it('turns Cloud Sync on, waits for the sync and then lets the page read its list again', async () => {
    let finish;
    sync.setCloudSyncEnabled.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await show();
    fireEvent.click(button());
    expect(await screen.findByRole('button', { name: en.sharedContentTurningOn })).toBeDisabled();
    expect(onSynced).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(sync.setCloudSyncEnabled.mock.calls).toEqual([[true]]);
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(en.sharedContentOffTitle)).toBeNull();
  });

  it('shows a failure and can be tried again', async () => {
    sync.setCloudSyncEnabled.mockRejectedValueOnce(new Error('no'));
    await show();
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent(en.syncToggleFailed);
    expect(onSynced).not.toHaveBeenCalled();
    fireEvent.click(button());
    await waitFor(() => expect(onSynced).toHaveBeenCalledTimes(1));
  });

  it('asks for a restart when this panel started as a guest', async () => {
    appStartupManager.needsRestartForSync.mockReturnValue(true);
    await show();
    fireEvent.click(button());
    expect(await screen.findByText(en.cloudSyncRestartRequired)).toBeVisible();
    expect(onSynced).not.toHaveBeenCalled();
  });

  it('has its texts in every language', () => {
    for (const language of ['zh', 'es', 'pt']) {
      for (const key of ['sharedContentOffTitle', 'sharedContentOffBody', 'sharedContentTurnOn', 'sharedContentTurningOn']) {
        expect(translations[language][key]).toBeTruthy();
        expect(translations[language][key]).not.toBe(en[key]);
      }
    }
  });
});
