import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const sync = vi.hoisted(() => ({ isCloudSyncTurnedOn: vi.fn() }));
const dbUtils = vi.hoisted(() => ({ setSetting: vi.fn(), getSetting: vi.fn() }));
vi.mock('../../src/utils/database', async (importOriginal) => ({ ...(await importOriginal()), dbUtils }));
vi.mock('../../src/services/syncTimeManager', async (importOriginal) => ({ ...(await importOriginal()), ...sync }));

import { TranslationProvider } from '../../src/hooks/useTranslation';
import SharedContentNotice from '../../src/components/sync/SharedContentNotice';
import { SHARED_CONTENT_EVENT, appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { settingService } from '../../src/services/settingService';
import { translations } from '../../src/i18n/translations';

const en = translations.en;
const BUSINESS = { tenantId: 7, effectivePlanCode: 'business', features: { cloud_sync: true } };
const READ = { ran: true, outcome: 'succeeded', sharedContentRead: true };
let trigger;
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
    cacheSubscriptionSnapshot(BUSINESS);
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    vi.spyOn(authService, 'getState').mockImplementation(() => ({ userAuth: { user: { id: 3, role }, tenant: { id: 7 } } }));
    dbUtils.setSetting.mockReset().mockResolvedValue(undefined);
    trigger = vi.spyOn(appStartupManager, 'triggerSyncWithResult').mockResolvedValue(READ);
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
    expect(trigger).not.toHaveBeenCalled();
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

  it('turns Cloud Sync on, keeps the focus, tells the result and lets the page read its list again', async () => {
    let finish;
    trigger.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await show();
    button().focus();
    fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentTurningOn);
    fireEvent.click(button());
    await act(async () => finish(READ));
    expect(dbUtils.setSetting.mock.calls).toEqual([['cloudSyncEnabled', true]]);
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentDone);
    const close = screen.getByRole('button', { name: en.close });
    expect(close).toHaveFocus();
    fireEvent.click(close);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([
    ['the shared content was not read', () => trigger.mockResolvedValueOnce({ ran: true, sharedContentRead: false })],
    ['no sync ran', () => trigger.mockResolvedValueOnce({ ran: false })],
    ['the setting was not saved', () => dbUtils.setSetting.mockRejectedValueOnce(new Error('no'))],
  ])('stays, also on another page, and can be tried again when %s', async (_what, fail) => {
    fail();
    await show();
    await act(async () => { fireEvent.click(button()); });
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentFailed);
    expect(onSynced).not.toHaveBeenCalled();
    cleanup();
    sync.isCloudSyncTurnedOn.mockResolvedValue(true);
    await show();
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentFailed);
    await act(async () => { fireEvent.click(button()); });
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentDone);
  });

  it('is found again, and the list is read, when the page was left during the sync', async () => {
    let finish;
    trigger.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await show();
    await act(async () => { fireEvent.click(button()); });
    cleanup();
    await show();
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentTurningOn);
    await act(async () => finish(READ));
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentDone);
  });

  it('reads the list again when shared content arrives by itself', async () => {
    trigger.mockResolvedValueOnce({ ran: true, sharedContentRead: false });
    await show();
    await act(async () => { fireEvent.click(button()); });
    act(() => { window.dispatchEvent(new CustomEvent(SHARED_CONTENT_EVENT)); });
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(en.sharedContentDone);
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
      for (const key of ['sharedContentOffTitle', 'sharedContentOffBody', 'sharedContentTurnOn', 'sharedContentTurningOn', 'sharedContentFailed', 'sharedContentDone']) {
        expect(translations[language][key]).toBeTruthy();
        expect(translations[language][key]).not.toBe(en[key]);
      }
    }
  });
});
