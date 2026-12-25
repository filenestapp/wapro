import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Layout from '../../src/components/Layout';
import { storageUsage } from '../../src/components/billing/AccountCenter';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import { authService } from '../../src/services/authService';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { apiClient } from '../../src/services/apiClient';
import * as paymentPage from '../../src/components/billing/paymentPage';
import * as common from '../../src/utils/common';
import { settingService } from '../../src/services/settingService';

const trial = {
  tenantId: 1, planCode: 'pro', effectivePlanCode: 'pro', status: 'trialing',
  trialEndsAt: new Date(Date.now() + 3.5 * 86400000).toISOString(),
  aiCreditsUsed: 13, aiCreditsRemaining: 1987, aiCreditsLimit: 2000, seatsUsed: 0, seatLimit: 1,
};
const seat = {
  tenant: { id: 1, name: 'Studio' }, subscription: trial,
  user: { role: 'user', displayName: 'Chat alias', externalId: 'seat@c.us', email: 'seat@example.invalid' },
};
const verified = { emailHint: 'a***@example.invalid', emailVerified: true, verificationRequired: true };
const event = (type, detail) => act(() => { window.dispatchEvent(new CustomEvent(type, { detail })); });
const button = name => screen.getByRole('button', { name });
const open = () => {
  fireEvent.click(button('My account'));
  return within(screen.getByRole('dialog', { name: 'My account' }));
};
const panel = () => render(
  <ThemeProvider><TranslationProvider>
    <Layout currentPage="dashboard" pagePermissions={{ dashboard: true }} onPageChange={vi.fn()} />
  </TranslationProvider></ThemeProvider>,
);

describe('shared account center', () => {
  let session, generation;
  function change(next) {
    session = next;
    generation++;
    event('auth:session-changed', { isAuthenticated: Boolean(next) });
  }

  beforeEach(() => {
    // jsdom does not implement modal dialogs. Exercise native behavior in Chrome.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    session = seat;
    generation = 1;
    vi.spyOn(settingService, 'getSetting').mockImplementation(async key => key === 'language' ? 'en' : 'light');
    vi.spyOn(common, 'loadVersionInfo').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => Boolean(session));
    vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => generation);
    vi.spyOn(authService, 'getState').mockImplementation(() => ({ userAuth: session }));
    vi.spyOn(authService, 'logout').mockImplementation(() => change(null));
    vi.spyOn(authService, 'getAccountEmailStatus').mockResolvedValue(verified);
    vi.spyOn(apiClient, 'request').mockImplementation(async path => {
      if (path === '/billing/subscription') return { data: session.subscription };
      throw new Error('Unexpected request');
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete HTMLDialogElement.prototype.showModal;
    delete HTMLDialogElement.prototype.close;
    localStorage.clear();
  });

  it('uses account hints, never seat identity, and tracks trial, paid and expired snapshots', async () => {
    panel();
    const view = open();
    expect(await view.findByText(verified.emailHint)).toBeVisible();
    expect(view.queryByText(/seat@|Chat alias/)).toBeNull();
    for (const value of ['Studio', 'Member', '4', '13 / 2,000', '1,987 left', '0 / 1']) expect(view.getByText(value)).toBeVisible();
    const paid = { ...trial, status: 'active', currentPeriodEnd: '2030-06-12T12:00:00Z', hasStripeCustomer: true, hasStripeSubscription: true };
    event('billing:subscription-updated', paid);
    expect(view.getByText(/Jun 12, 2030/)).toBeVisible();
    expect(view.queryByText('Trial days left')).toBeNull();
    // Only the owner pays.
    expect(view.getByText('Please ask the workspace owner to upgrade or manage the plan.')).toBeVisible();
    expect(view.queryByRole('button', { name: /Manage plan|Upgrade|Subscribe/ })).toBeNull();
    event('billing:subscription-updated', { ...trial, trialEndsAt: '2000-01-01T00:00:00Z', effectivePlanCode: 'free' });
    expect(view.getByText('Your trial has ended.')).toBeVisible();
    expect(view.getByText('0')).toBeVisible();
    expect(view.getByText('Free')).toBeVisible();
  });

  it('lets only the workspace owner change the workspace name and their own name', async () => {
    panel();
    let view = open();
    expect(await view.findByText('Studio')).toBeVisible();
    expect(view.queryByRole('button', { name: /Change/ })).toBeNull();

    change({ tenant: { id: 1, name: 'Studio' }, user: { id: 7, role: 'owner', displayName: 'ana' }, subscription: trial });
    const update = vi.spyOn(authService, 'updateProfile')
      .mockRejectedValueOnce({ code: 'NAME_TOO_LONG' })
      .mockResolvedValueOnce({ displayName: 'ana', workspaceName: 'Studio North' });
    view = open();
    fireEvent.click(view.getByRole('button', { name: 'Change workspace name' }));
    const input = view.getByRole('textbox', { name: 'Workspace' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByRole('alert')).toHaveTextContent('Enter a name.');
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: ' Studio North ' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(await view.findByRole('alert')).toHaveTextContent('The name is too long');
    expect(input).toHaveFocus();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(await view.findByText('Studio North')).toBeVisible();
    expect(update).toHaveBeenLastCalledWith({ workspaceName: 'Studio North' });
    expect(view.getByRole('button', { name: 'Change workspace name' })).toHaveFocus();

    fireEvent.click(view.getByRole('button', { name: 'Change name' }));
    fireEvent.keyDown(view.getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
    expect(view.getByText('ana')).toBeVisible();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('offers the owner Business during the trial and on Pro, and plan management on Business', async () => {
    const owner = subscription => ({ tenant: { id: 1, name: 'Studio' }, user: { id: 7, role: 'owner', displayName: 'ana' }, subscription });
    const opened = vi.fn();
    window.addEventListener('billing:open-upgrade', opened);
    vi.spyOn(billingService, 'listPlans').mockResolvedValue([]);
    try {
      session = owner(trial);
      panel();
      let view = open();
      expect(view.getByRole('button', { name: 'Subscribe to Pro' })).toBeVisible();
      fireEvent.click(view.getByRole('button', { name: 'Upgrade to Business' }));
      expect(opened.mock.lastCall[0].detail).toEqual({ planCode: 'business' });

      // A checkout that was opened but not paid is no plan to manage.
      change(owner({ ...trial, trialEndsAt: '2000-01-01T00:00:00Z', effectivePlanCode: 'free', hasStripeCustomer: true }));
      view = open();
      expect(view.getByRole('button', { name: 'Subscribe to Pro' })).toBeVisible();
      expect(view.queryByRole('button', { name: 'Manage plan' })).toBeNull();

      const paid = { ...trial, status: 'active', hasStripeCustomer: true, hasStripeSubscription: true };
      change(owner(paid));
      view = open();
      expect(view.getByText(/From \$49\/mo/)).toBeVisible();
      expect(view.getByRole('button', { name: 'Upgrade to Business' })).toBeVisible();
      expect(view.getByRole('button', { name: 'Manage plan' })).toBeVisible();

      change(owner({ ...paid, billingInterval: 'year' }));
      view = open();
      expect(view.getByText(/From \$470\/yr/)).toBeVisible();
      // After it ended, the upgrade starts with monthly prices again.
      change(owner({ ...paid, billingInterval: 'year', status: 'canceled', hasStripeSubscription: false }));
      view = open();
      expect(view.getByText(/From \$49\/mo/)).toBeVisible();

      change(owner({ ...paid, planCode: 'business', effectivePlanCode: 'business' }));
      view = open();
      expect(view.queryByRole('button', { name: 'Upgrade to Business' })).toBeNull();
      expect(view.getByRole('button', { name: 'Manage plan' })).toBeVisible();
    } finally {
      window.removeEventListener('billing:open-upgrade', opened);
    }
  });

  it('links the owner of a Business workspace to the Admin Portal, and nobody else', () => {
    const business = { ...trial, planCode: 'business', effectivePlanCode: 'business', status: 'active', trialEndsAt: null, seatsUsed: 3, seatLimit: 3, hasStripeSubscription: true };
    const as = (role, subscription) => ({ tenant: { id: 1, name: 'Studio' }, user: { id: 7, role, displayName: 'ana' }, subscription });
    const watch = vi.spyOn(paymentPage, 'watchPlan').mockImplementation(() => {});
    session = as('owner', business);
    panel();
    let view = open();
    const links = view.getAllByRole('link');
    expect(links.map(link => link.href)).toEqual(['billing', 'seats', 'dashboard'].map(page => `https://admin-portal.wapro.ai/${page}`));
    for (const link of links) expect(link).toHaveAttribute('target', '_blank');
    links[0].addEventListener('click', click => click.preventDefault());
    fireEvent.click(links[0]);
    expect(watch).toHaveBeenCalledTimes(1);

    // The subscription ended, the paid time did not.
    change(as('owner', { ...business, status: 'canceled', hasStripeSubscription: false }));
    view = open();
    expect(view.getAllByRole('link').map(link => new URL(link.href).pathname)).toEqual(['/seats', '/dashboard']);

    for (const [role, subscription] of [
      ['user', business], ['admin', business], [undefined, business], ['owner', { ...business, planCode: 'pro', effectivePlanCode: 'pro' }],
      ['owner', { ...business, status: 'canceled', effectivePlanCode: 'free' }], ['owner', { ...business, emailVerificationRequired: true }],
    ]) {
      change(as(role, subscription));
      view = open();
      expect(view.getByText('Studio')).toBeVisible();
      expect(view.queryByRole('link')).toBeNull();
    }
  });

  it('marks used up credits, but not unknown ones', () => {
    panel();
    const view = open();
    const bar = () => view.getByText('AI Credits').parentElement.nextElementSibling.firstElementChild.className;
    event('billing:subscription-updated', { ...trial, aiCreditsRemaining: 0 });
    expect(bar()).toContain('#B42318');
    event('billing:subscription-updated', { ...trial, aiCreditsRemaining: null });
    expect(bar()).not.toContain('#B42318');
  });

  it('shows the storage of the workspace beside the credits', () => {
    panel();
    const view = open();
    expect(screen.queryByText('Cloud storage')).toBeNull(); // the use is not known yet
    const plan = { ...trial, storageLimitMb: 2048, features: { cloud_media: true } };
    event('billing:subscription-updated', { ...plan, storageUsedBytes: 0 });
    expect(view.getByText('0 KB / 2 GB')).toBeVisible();
    event('billing:subscription-updated', { ...plan, storageUsedBytes: 1.5 * 1024 ** 3 });
    expect(screen.getAllByText('1.5 GB / 2 GB')).toHaveLength(2); // the sidebar and the account
    // Rounding does not make it look full before it is.
    event('billing:subscription-updated', { ...plan, storageUsedBytes: 2007 * 1024 ** 2 });
    expect(view.getByText('1.9 GB / 2 GB')).toBeVisible();
    expect(storageUsage({ ...plan, storageUsedBytes: 2 * 1024 ** 3 - 1 })).toEqual({ text: '1.9 GB / 2 GB', percent: 99 });
    event('billing:subscription-updated', { ...plan, storageUsedBytes: 2 * 1024 ** 3 });
    expect(view.getByText('2 GB / 2 GB')).toBeVisible();
    event('billing:subscription-updated', { ...plan, storageUsedBytes: 2 * 1024 ** 3 + 1 });
    expect(view.getByText('2.1 GB / 2 GB')).toBeVisible();
    // After the plan ended the files are still there. Without files a plan without storage shows nothing.
    const free = { ...trial, storageLimitMb: 100, features: { cloud_media: false } };
    event('billing:subscription-updated', { ...free, storageUsedBytes: 1.5 * 1024 ** 3 });
    expect(view.getByText('1.5 GB / 100 MB')).toBeVisible();
    event('billing:subscription-updated', { ...free, storageUsedBytes: 0 });
    expect(screen.queryByText('Cloud storage')).toBeNull();
  });

  it('explains a seat over the plan and offers the plan only to the owner', async () => {
    const snapshot = { ...trial, planCode: 'business', effectivePlanCode: 'free', status: 'active', trialEndsAt: null, seatsUsed: 4, seatLimit: 3 };
    session = { ...seat, subscription: { ...snapshot, seatOverLimit: true } };
    panel();
    expect(screen.queryByRole('button', { name: /^(Upgrade|Manage)/ })).toBeNull();
    expect(await open().findByText(/More seats are in use than the plan includes/)).toBeVisible();
    expect(screen.queryByText(/upgrade|manage plan|manage the plan/i)).toBeNull();
    change({ ...seat, user: { ...seat.user, role: 'owner' }, subscription: { ...snapshot, effectivePlanCode: 'business' } });
    expect(screen.getByRole('button', { name: /^(Upgrade|Manage)/ })).toBeVisible();
    expect(screen.queryByText(/More seats are in use/)).toBeNull();
  });

  it('clears guest and switched sessions, ignoring old replies and unscoped credit values', async () => {
    session = null;
    cacheSubscriptionSnapshot(trial);
    panel();
    expect(screen.queryByText('My account')).toBeNull();
    expect(button('Sign in / Free trial')).toBeVisible();
    change(seat);
    let oldEmail, oldPlan;
    authService.getAccountEmailStatus.mockReturnValueOnce(new Promise(resolve => { oldEmail = resolve; }));
    apiClient.request.mockReturnValueOnce(new Promise(resolve => { oldPlan = resolve; }));
    const first = open();
    fireEvent.click(first.getByRole('button', { name: 'Sign out' }));
    event('billing:subscription-updated', trial);
    expect(screen.queryByText(/Studio|1987|My account/)).toBeNull();
    change({ tenant: { id: 2, name: 'Other' }, user: { role: 'admin' }, subscription: { tenantId: 2 } });
    authService.getAccountEmailStatus.mockResolvedValue({ ...verified, emailHint: 'b***@example.invalid' });
    const next = open();
    expect(await next.findByText('b***@example.invalid')).toBeVisible();
    await act(async () => { oldEmail(verified); oldPlan({ data: trial }); });
    event('billing:subscription-updated', trial);
    event('billing:credits-updated', { remaining: 1987, limit: 2000 });
    expect(screen.queryByText(/Studio|1,?987|a\*\*\*|50 \/ 50/)).toBeNull();
    expect(next.getByText('Other')).toBeVisible();
    expect(next.getAllByText('Unavailable').length).toBeGreaterThan(2);
    change(seat);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Other')).toBeNull();
  });

  it('retries failures, shows a gate separately from the subscription and opens verification', async () => {
    session = { ...seat, subscription: { ...trial, effectivePlanCode: 'free', emailVerificationRequired: true } };
    authService.getAccountEmailStatus.mockRejectedValueOnce(new Error('private diagnostic'))
      .mockResolvedValue({ ...verified, emailVerified: false });
    apiClient.request.mockRejectedValueOnce(new TypeError('private diagnostic'));
    panel();
    const view = open();
    fireEvent.click(await view.findByRole('button', { name: 'Try again' }));
    expect(await view.findByText('Unverified')).toBeVisible();
    expect(view.queryByText(/private diagnostic/)).toBeNull();
    expect(view.getByText('Pro')).toBeVisible();
    expect(view.getByText('Free')).toBeVisible();
    expect(view.getByText(/Verify the account email/)).toBeVisible();
    fireEvent.click(view.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByText('Verify your account email')).toBeVisible();
  });

  it('keeps a cold verification prompt across remounts without carrying over another account or a paid snapshot', async () => {
    session = { ...seat, user: { ...seat.user, id: 7 }, subscription: undefined };
    const marker = {
      verificationOnly: true, verificationScope: '1:7', emailVerificationRequired: true,
      effectivePlanCode: 'free',
    };
    const first = panel();
    await act(async () => { cacheSubscriptionSnapshot(marker); });
    expect(button('Verify email')).toBeVisible();
    expect(screen.getByText('Free')).toBeVisible();
    first.unmount();
    await act(async () => { panel(); });
    expect(button('Verify email')).toBeVisible();
    change({ ...session, user: { ...session.user, id: 8 } });
    expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
    event('billing:subscription-updated', marker);
    expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
    event('billing:subscription-updated', { ...marker, verificationScope: '1:8' });
    expect(button('Verify email')).toBeVisible();
    event('billing:subscription-updated', null);
    expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
    expect(screen.queryByText('Pro')).toBeNull();
  });

  it('does not publish plan grants over role restrictions when viewing the account', async () => {
    const permissions = vi.fn();
    const eventName = 'auth:permissions-updated';
    window.addEventListener(eventName, permissions);
    try {
      session = { ...seat, subscription: { ...trial, pages: { workflow: true }, aiCreditsUsed: 34 } };
      panel();
      const view = open();
      expect(await view.findByText('Verified')).toBeVisible();
      expect(view.getByText('34 / 2,000')).toBeVisible();
      expect(permissions).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(eventName, permissions);
    }
  });

  it('opens the existing binding dialog only for a confirmed missing email', async () => {
    authService.getAccountEmailStatus.mockRejectedValue({ code: 'NO_ACCOUNT_EMAIL' });
    panel();
    const view = open();
    fireEvent.click(await view.findByRole('button', { name: 'Add an account email' }));
    expect(await screen.findByLabelText('Email')).toBeVisible();
  });

  it('rejects a different tenant cache and only uses an email owner as an offline fallback', async () => {
    session = {
      tenant: { id: 2 }, user: { role: 'owner', email: 'owner@example.invalid', externalId: 'acct:fixture' },
    };
    generation = 0;
    cacheSubscriptionSnapshot(trial);
    panel();
    event('offline');
    const view = open();
    expect(view.getByText('owner@example.invalid')).toBeVisible();
    expect(view.queryByText('Pro')).toBeNull();
    expect(view.queryByText('Verified')).toBeNull();
    await act(async () => {});
  });

  it('discards a superseded email lookup after manual refresh', async () => {
    let stale;
    authService.getAccountEmailStatus.mockReturnValueOnce(new Promise(resolve => { stale = resolve; }));
    panel();
    const view = open();
    fireEvent.click(view.getByRole('button', { name: 'Refresh account' }));
    expect(await view.findByText('Verified')).toBeVisible();
    await act(async () => { stale({ ...verified, emailVerified: false }); });
    expect(view.queryByText('Unverified')).toBeNull();
  });

  it('isolates restored data by tenant and falls back to Free offline without a lease', async () => {
    generation = 0;
    session = { ...seat, subscription: undefined };
    cacheSubscriptionSnapshot(trial);
    panel();
    event('offline');
    const view = open();
    expect(view.getByText(/Offline/)).toBeVisible();
    expect(view.getByText('Free')).toBeVisible();
    expect(view.getByText('Pro')).toBeVisible();
    expect(apiClient.request).not.toHaveBeenCalled();
    expect(authService.getAccountEmailStatus).not.toHaveBeenCalled();
    session = seat;
    event('online');
    expect(await view.findByText('Verified')).toBeVisible();
    expect(view.getByText('Pro')).toBeVisible();
    expect(view.queryByText('Current access')).toBeNull();
  });
});
