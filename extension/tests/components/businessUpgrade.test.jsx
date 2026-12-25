import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import UpgradeModal from '../../src/components/billing/UpgradeModal';
import { openPaymentPage } from '../../src/components/billing/paymentPage';
import { authService } from '../../src/services/authService';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { APIError } from '../../src/services/apiClient';
import { translations } from '../../src/i18n/translations';

const DAY = 86_400_000;
const trial = {
  tenantId: 1, planCode: 'pro', effectivePlanCode: 'pro', status: 'trialing', billingInterval: 'month', hasStripeCustomer: false, hasStripeSubscription: false,
  trialEndsAt: new Date(Date.now() + 8.5 * DAY).toISOString(),
};
const paid = { ...trial, status: 'active', trialEndsAt: null, hasStripeCustomer: true, hasStripeSubscription: true };

let role;
let checkout;

beforeEach(() => {
  role = 'owner';
  localStorage.clear();
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(authService, 'getSessionGeneration').mockReturnValue(1);
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ userAuth: { user: { role } } }));
  vi.spyOn(billingService, 'listPlans').mockResolvedValue([]);
  vi.spyOn(billingService, 'openExternalUrl').mockImplementation(() => {});
  checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://checkout.stripe.com/c/pay/cs_1');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function show(subscription, detail = { planCode: 'business' }) {
  render(<TranslationProvider><UpgradeModal subscription={subscription} /></TranslationProvider>);
  act(() => { window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail })); });
  return within(await screen.findByRole('dialog'));
}
const valueOf = (view, label) => view.getByText(label).nextSibling.textContent;

describe('upgrade to Business', () => {
  it('writes numbers in the format of the interface language', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('pt-BR');
    const plans = await show(trial, {});
    expect(plans.getByText(/10\.000 .* \/ Mensal/)).toBeVisible();
    cleanup();
    expect((await show(trial)).getByText(/adiciona 2\.000 créditos de IA por mês e 2 GB/)).toBeVisible();
  });

  it('shows what a trial user pays for the chosen seats and sends the total number of seats', async () => {
    const view = await show(trial);
    expect(valueOf(view, 'Due today')).toBe('$49');
    expect(view.getByText(/Each extra seat adds 2,000 AI credits a month and 2 GB/)).toBeVisible();
    expect(view.getByText(/days left: 9/)).toBeVisible();
    expect(view.getByRole('button', { name: 'One seat less' })).toBeDisabled();
    fireEvent.click(view.getByRole('button', { name: 'One seat more' }));
    fireEvent.click(view.getByRole('button', { name: 'One seat more' }));
    expect(valueOf(view, 'Extra seats: 2 × $20')).toBe('$40');
    expect(valueOf(view, 'Due today')).toBe('$89');
    expect(valueOf(view, 'Then every month')).toBe('$89');
    fireEvent.click(view.getByRole('radio', { name: /Yearly/ }));
    expect(valueOf(view, 'Due today')).toBe('$854');
    expect(valueOf(view, 'Then every year')).toBe('$854');
    fireEvent.click(view.getByRole('button', { name: 'Pay on Stripe' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(checkout).toHaveBeenCalledWith({ planCode: 'business', interval: 'year', quantity: 5 });
  });

  it('promises no amount to a paid Pro customer, only the difference', async () => {
    const view = await show(paid);
    expect(valueOf(view, 'Now: Pro')).toBe('$19/mo');
    expect(valueOf(view, 'After: Business')).toBe('$49/mo');
    expect(valueOf(view, 'Due today')).toBe('Only the difference for the rest of this period');
    expect(view.getByText(/Your renewal date stays the same/)).toBeVisible();
    fireEvent.click(view.getByRole('radio', { name: /Yearly/ }));
    expect(valueOf(view, 'After: Business')).toBe('$470/yr');
    expect(view.getByText(/the new year starts today/)).toBeVisible();
    expect(view.getByRole('button', { name: 'See the difference and confirm' })).toBeEnabled();
  });

  it('keeps a yearly Pro customer on yearly billing', async () => {
    const view = await show({ ...paid, billingInterval: 'year' });
    expect(view.queryByRole('radio')).toBeNull();
    expect(valueOf(view, 'Now: Pro')).toBe('$182/yr');
    fireEvent.click(view.getByRole('button', { name: 'See the difference and confirm' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith({ planCode: 'business', interval: 'year', quantity: 3 }));
  });

  it('opens the Business step from the plan list', async () => {
    const view = await show(trial, {});
    fireEvent.click(view.getByRole('radio', { name: /Yearly/ }));
    fireEvent.click(view.getByRole('button', { name: 'Upgrade to Business' }));
    expect(screen.getByRole('dialog', { name: 'Upgrade to Business' })).toBeVisible();
    expect(valueOf(view, 'Due today')).toBe('$470');
    expect(checkout).not.toHaveBeenCalled();
  });

  it('sends everyone except the owner to the owner', async () => {
    role = 'user';
    const view = await show(trial, {});
    expect(view.getByText(translations.en.upgradeOwnerOnly)).toBeVisible();
    expect(view.queryByRole('button', { name: /Upgrade|Pay/ })).toBeNull();
  });

  it('asks for the open payment first', async () => {
    const view = await show({ ...paid, status: 'past_due', effectivePlanCode: 'free' });
    expect(view.getByText(/last payment is not complete/)).toBeVisible();
    expect(view.queryByRole('button', { name: /Pay on Stripe|See the difference/ })).toBeNull();
    expect(view.getByRole('button', { name: 'Manage Billing & Invoices' })).toBeVisible();
  });

  it.each([
    [409, 'SUBSCRIPTION_PAYMENT_DUE', /last payment is not complete/],
    [409, 'SEAT_CHANGE_SCHEDULED', /already waits for the end/],
    [409, 'BUSINESS_PLAN_ACTIVE', /cannot change to Pro while Business is running/],
    [403, 'OWNER_REQUIRED', /ask the workspace owner/],
    [500, 500, translations.en.billingCheckoutError],
  ])('explains a refusal %s %s', async (status, code, text) => {
    checkout.mockRejectedValue(new APIError('private detail', status, code, null, false));
    const view = await show(paid);
    fireEvent.click(view.getByRole('button', { name: 'See the difference and confirm' }));
    expect(await view.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByText(/private detail/)).toBeNull();
  });

  describe('with Business', () => {
    const business = { ...paid, planCode: 'business', effectivePlanCode: 'business', currentPeriodEnd: new Date(Date.now() + 20 * DAY).toISOString() };

    it('names the current plan and says when Pro can be chosen', async () => {
      const view = await show(business, {});
      const pro = view.getByRole('button', { name: 'Not available now' });
      expect(pro).toBeDisabled();
      expect(pro).toHaveAccessibleDescription(/^Business runs until .*\d{4}\. You cannot change to Pro .* under “Manage Billing & Invoices”/);
      expect(view.getByRole('button', { name: 'Current plan' })).toBeDisabled();
      expect(view.queryByRole('button', { name: /Upgrade/ })).toBeNull();
      expect(view.getByText('WhatsApp seats: 1')).toBeVisible();
      expect(view.getByText('WhatsApp seats: 3')).toBeVisible();
      fireEvent.click(pro);
      expect(checkout).not.toHaveBeenCalled();
    });

    it.each([
      ['canceled renewal', { cancelAtPeriodEnd: true }, /^Business runs until .* Business will not renew/],
      ['ended in Stripe', { status: 'canceled', hasStripeSubscription: false }, /^Business runs until .* choose Pro or Business again/],
      ['late payment', { status: 'past_due' }, /^Business runs until .* cancel the renewal/],
      ['no end date', { currentPeriodEnd: null }, /^You cannot change to Pro while Business/],
      ['no end date and a canceled renewal', { currentPeriodEnd: null, cancelAtPeriodEnd: true }, /^Business will not renew/],
      ['end date in the past', { currentPeriodEnd: new Date(Date.now() - DAY).toISOString() }, /^You cannot change to Pro while Business/],
    ])('keeps Pro closed: %s', async (_, change, text) => {
      const view = await show({ ...business, ...change }, {});
      expect(view.getByRole('button', { name: 'Not available now' })).toHaveAccessibleDescription(text);
      expect(view.getByRole('button', { name: 'Current plan' })).toBeDisabled();
    });

    it.each([
      ['a late payment', { status: 'past_due' }],
      ['Pro', { planCode: 'pro', effectivePlanCode: 'pro' }],
    ])('keeps the current plan after the end date: %s', async (_, change) => {
      const view = await show({ ...business, cancelAtPeriodEnd: true, currentPeriodEnd: new Date(Date.now() - DAY).toISOString(), ...change }, {});
      expect(view.getByRole('button', { name: 'Current plan' })).toBeDisabled();
    });

    it.each([
      ['it has ended', { status: 'canceled', effectivePlanCode: 'free', hasStripeSubscription: false }],
      ['its last day, before the server knows', { cancelAtPeriodEnd: true, currentPeriodEnd: new Date(Date.now() - DAY).toISOString() }],
    ])('offers both plans after %s', async (_, change) => {
      const view = await show({ ...business, ...change }, {});
      expect(view.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled();
      expect(view.getByRole('button', { name: 'Upgrade to Business' })).toBeEnabled();
    });
  });

  it('has every text in the four panel languages', () => {
    const keys = Object.keys(translations.en).filter(key => key.startsWith('upgrade'));
    expect(keys.length).toBeGreaterThan(20);
    for (const lang of ['zh', 'es', 'pt']) {
      for (const key of keys) {
        expect(translations[lang][key], `${lang}/${key}`).toBeTruthy();
        expect(translations[lang][key].match(/\{\w+\}/g)?.sort(), `${lang}/${key}`).toEqual(translations.en[key].match(/\{\w+\}/g)?.sort());
      }
    }
  });
});

describe('plan after a payment', () => {
  it('reads the plan until it changes, then the permissions once', async () => {
    vi.useFakeTimers();
    try {
      cacheSubscriptionSnapshot(trial);
      const read = vi.spyOn(billingService, 'getSubscription').mockResolvedValue(trial);
      const permissions = vi.spyOn(authService, 'getPermissions').mockResolvedValue({});
      openPaymentPage('https://checkout.stripe.com/c/pay/cs_1');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(read).toHaveBeenCalledTimes(1);
      read.mockRejectedValueOnce(new Error('offline'));
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      expect(read).toHaveBeenCalledTimes(2);
      expect(permissions).not.toHaveBeenCalled();
      read.mockResolvedValue({ ...trial, planCode: 'business', effectivePlanCode: 'business', status: 'active' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(permissions).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(read).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after 15 minutes and when the session changes', async () => {
    vi.useFakeTimers();
    try {
      const read = vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
      openPaymentPage('https://checkout.stripe.com/c/pay/cs_1');
      await vi.advanceTimersByTimeAsync(16 * 60_000);
      const calls = read.mock.calls.length;
      expect(calls).toBe(90);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(read).toHaveBeenCalledTimes(calls);
      openPaymentPage('https://checkout.stripe.com/c/pay/cs_2');
      authService.getSessionGeneration.mockReturnValue(2);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(read).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });
});
