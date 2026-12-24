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
let on;
let role;
let signedIn;
const onSynced = vi.fn();

const show = async () => {
  await act(async () => {
    render(<TranslationProvider><SharedContentNotice onSynced={onSynced} /><input aria-label="next" /></TranslationProvider>);
  });
};
const status = () => screen.queryByRole('status');
const retry = () => screen.getByRole('button', { name: en.retry });
const arrive = (changed) => act(() => { window.dispatchEvent(new CustomEvent(SHARED_CONTENT_EVENT, { detail: { changed } })); });
const turnOn = async () => {
  await show();
  await act(async () => { fireEvent.click(button()); });
};
const button = () => screen.queryByRole('button', { name: en.sharedContentTurnOn });

describe('SharedContentNotice', () => {
  beforeEach(() => {
    role = 'user';
    signedIn = true;
    on = false;
    onSynced.mockReset();
    sync.isCloudSyncTurnedOn.mockReset().mockImplementation(async () => on);
    cacheSubscriptionSnapshot(BUSINESS);
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => signedIn);
    vi.spyOn(authService, 'getState').mockImplementation(() => ({ userAuth: { user: { id: 3, role }, tenant: { id: 7 } } }));
    dbUtils.setSetting.mockReset().mockImplementation(async (_key, value) => { on = value; });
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
    ['a member with Cloud Sync on', () => { on = true; }],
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
    expect(status()).toBeNull();
    expect(screen.getByLabelText('next')).toHaveFocus();
  });

  it.each([
    ['the shared content was not read', { ran: true, sharedContentRead: false }],
    ['no sync ran', { ran: false }],
  ])('says that Cloud Sync is on, also on another page, and can be tried again when %s', async (_what, result) => {
    trigger.mockResolvedValueOnce(result);
    await turnOn();
    const expectMissing = () => {
      expect(screen.getByRole('heading', { name: en.sharedContentOn })).toBeVisible();
      expect(status()).toHaveTextContent(en.sharedContentFailed);
      expect(screen.queryByText(en.sharedContentOffBody)).toBeNull();
      expect(button()).toBeNull();
    };
    expectMissing();
    expect(onSynced).not.toHaveBeenCalled();
    cleanup();
    await show();
    expectMissing();

    let finish;
    trigger.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(retry());
    expect(status()).toHaveTextContent(en.syncing);
    expect(screen.queryByText(en.sharedContentOffBody)).toBeNull();
    await act(async () => finish(READ));
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(status()).toHaveTextContent(en.sharedContentDone);
  });

  it('says that Cloud Sync is still off when the setting was not saved', async () => {
    dbUtils.setSetting.mockRejectedValueOnce(new Error('no'));
    await turnOn();
    expect(status()).toHaveTextContent(en.sharedContentNotTurnedOn);
    expect(screen.getByText(en.sharedContentOffBody)).toBeVisible();
    await act(async () => { fireEvent.click(button()); });
    expect(status()).toHaveTextContent(en.sharedContentDone);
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

  it('follows shared content that arrives by itself, on the page and while it is left', async () => {
    trigger.mockResolvedValue({ ran: true, sharedContentRead: false });
    await turnOn();
    arrive(true);
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(status()).toHaveTextContent(en.sharedContentDone);
    arrive(false);
    expect(onSynced).toHaveBeenCalledTimes(1);

    cleanup();
    on = false;
    await turnOn();
    expect(retry()).toBeVisible();
    cleanup();
    arrive(false);
    await show();
    expect(status()).toBeNull();
  });

  it('forgets what was missing once Cloud Sync was turned off in the settings', async () => {
    trigger.mockResolvedValueOnce({ ran: true, sharedContentRead: false });
    await turnOn();
    cleanup();
    on = false;
    await show();
    expect(button()).toBeVisible();
    expect(status()).toBeEmptyDOMElement();
  });

  it('asks for a restart until it is closed when this panel started as a guest', async () => {
    appStartupManager.needsRestartForSync.mockReturnValue(true);
    await turnOn();
    expect(status()).toHaveTextContent(en.cloudSyncRestartRequired);
    expect(onSynced).not.toHaveBeenCalled();
    cleanup();
    await show();
    expect(status()).toHaveTextContent(en.cloudSyncRestartRequired);
    fireEvent.click(screen.getByRole('button', { name: en.close }));
    cleanup();
    await show();
    expect(status()).toBeNull();
  });

  it('has its texts in every language', () => {
    for (const language of ['zh', 'es', 'pt']) {
      for (const key of ['sharedContentOffTitle', 'sharedContentOffBody', 'sharedContentTurnOn', 'sharedContentTurningOn', 'sharedContentFailed', 'sharedContentDone', 'sharedContentOn', 'sharedContentNotTurnedOn', 'retry', 'syncing']) {
        expect(translations[language][key]).toBeTruthy();
        expect(translations[language][key]).not.toBe(en[key]);
      }
    }
  });
});
