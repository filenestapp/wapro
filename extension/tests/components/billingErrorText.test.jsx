import { setOpenNumber } from '../../src/services/auth/sessionStore';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import UpgradeModal from '../../src/components/billing/UpgradeModal';
import AuthModal from '../../src/components/billing/AuthModal';
import AccountEmailModal from '../../src/components/billing/AccountEmailModal';
import ApiErrorToast from '../../src/components/ui/ApiErrorToast';
import { authService } from '../../src/services/authService';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { whatsappService } from '../../src/services/whatsapp';
import { apiClient } from '../../src/services/apiClient';
import { translations } from '../../src/i18n/translations';

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (key) => (key.toLowerCase() === 'content-type' ? 'application/json' : null),
  },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

beforeEach(() => {
  setOpenNumber('6580001111@c.us');
  vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
});

const renderBillingUi = (upgradeProps = {}) => render(
  <TranslationProvider>
    <UpgradeModal {...upgradeProps} />
    <AuthModal />
    <AccountEmailModal />
    <ApiErrorToast />
  </TranslationProvider>,
);

const dispatchEvent = (type, detail) => act(() => {
  window.dispatchEvent(new CustomEvent(type, { detail }));
});

const expectNoApiToast = (forbiddenText) => {
  expect(screen.queryByRole('button', { name: 'Close notification' })).not.toBeInTheDocument();
  expect(screen.queryByText(/^Error \d+$/i)).not.toBeInTheDocument();
  if (forbiddenText) {
    expect(screen.queryByText(forbiddenText)).not.toBeInTheDocument();
  }
};

describe('UpgradeModal checkout and billing portal errors', () => {
  let authenticated;
  let generation;

  beforeEach(() => {
    localStorage.clear();
    authenticated = true;
    generation = 1;
    apiClient.setAuthToken('test-token');
    apiClient.setRefreshToken(null);
    apiClient.setUnauthorizedHandler(null);

    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => authenticated);
    vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => generation);
    vi.spyOn(authService, 'getAccountEmailStatus').mockResolvedValue({
      emailHint: 'a***@example.com',
      emailVerified: false,
      verificationRequired: true,
    });
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
    vi.spyOn(whatsappService, 'checkStatus').mockResolvedValue({ ready: false });
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
    vi.spyOn(billingService, 'listPlans').mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    apiClient.setAuthToken(null);
    apiClient.setRefreshToken(null);
    apiClient.setUnauthorizedHandler(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const mockSignIn = () => vi.spyOn(authService, 'login').mockImplementation(async () => {
    cacheSubscriptionSnapshot({ planCode: 'pro', status: 'trialing' });
    authenticated = true;
    generation += 1;
    apiClient.setAuthToken('signed-in-token');
    return {};
  });

  const signInThroughAuthModal = async () => {
    const authDialog = await screen.findByRole('dialog', { name: 'WAPro Account' });
    fireEvent.click(within(authDialog).getByRole('radio', { name: 'Sign In' }));
    fireEvent.change(within(authDialog).getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(within(authDialog).getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(within(authDialog).getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
  };

  it('names the bulk send limit of the Free plan above the plans', () => {
    renderBillingUi();
    dispatchEvent('billing:open-upgrade', { noticeKey: 'freeBulkLimitRecipients', noticeParams: { limit: 20, count: 21 } });
    expect(screen.getByText(translations.en.freeBulkLimitRecipients.replace('{limit}', '20').replace('{count}', '21'))).toBeInTheDocument();
    expect(screen.getByText('Pro')).toBeInTheDocument();
  });

  it('keeps Escape from the window behind it only while it is open', () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(behind).not.toHaveBeenCalled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(behind).toHaveBeenCalledTimes(1);

    // The browser closed it by itself.
    dispatchEvent('billing:open-upgrade', {});
    const dialog = screen.getByRole('dialog');
    fireEvent(dialog, new Event('close'));
    expect(dialog).toBeInTheDocument();
    dialog.removeAttribute('open');
    fireEvent(dialog, new Event('close'));
    expect(dialog).not.toBeInTheDocument();
    document.removeEventListener('keydown', behind);
  });

  it('shows only localized checkout text and no global toast on a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 500, message: 'Stripe secret backend detail' })),
    );

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade to Pro' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/Stripe secret backend detail/i);
  });

  it('explains a full storage with its numbers and no toast', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(402, {
      code: 'STORAGE_LIMIT_REACHED', message: 'server text', usedBytes: 2047.5 * 1024 ** 2, limitBytes: 2 * 1024 ** 3,
    })));
    renderBillingUi();
    await act(() => apiClient.request('/upload', { method: 'POST', body: new FormData() }).catch(() => {}));
    const dialog = await screen.findByRole('dialog', { name: 'Cloud storage is full' });
    expect(dialog).toHaveTextContent('uses 2 GB of 2 GB');
    expect(within(dialog).getByRole('button', { name: 'Upgrade to Business' })).toBeEnabled();
    expectNoApiToast('server text');
  });

  it('shows only localized checkout text and no toast when the checkout URL is refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { code: 0, data: { checkoutUrl: 'http://insecure.example/pay' } })),
    );
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade to Pro' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    });
    expect(openWindow).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/Blocked unsafe redirect URL/i);
  });

  it('shows only localized checkout text and no toast on repeated failures (signed in and after sign-in)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(500, { code: 500, message: 'first raw server failure' }))
      .mockResolvedValueOnce(jsonResponse(502, { code: 502, message: 'second raw server failure' }));
    vi.stubGlobal('fetch', fetchMock);

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    const proBtn = within(dialog).getByRole('button', { name: 'Upgrade to Pro' });

    fireEvent.click(proBtn);
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError));
    expectNoApiToast(/first raw server failure/i);

    fireEvent.click(proBtn);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(proBtn).toBeEnabled());
    expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/second raw server failure/i);
  });

  it('shows only localized checkout text and no toast when retry fails after post-sign-in checkout failure', async () => {
    authenticated = false;
    apiClient.setAuthToken(null);
    mockSignIn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(500, { code: 500, message: 'post-signin raw failure' }))
      .mockResolvedValueOnce(jsonResponse(200, { code: 0, data: { checkoutUrl: 'http://unsafe.example/retry' } }));
    vi.stubGlobal('fetch', fetchMock);

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const initialDialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(initialDialog).getByRole('button', { name: 'Upgrade to Pro' }));
    await signInThroughAuthModal();

    const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expectNoApiToast(/post-signin raw failure/i);

    const retryBtn = within(reopened).getByRole('button', { name: 'Upgrade to Pro' });
    fireEvent.click(retryBtn);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retryBtn).toBeEnabled());
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/Blocked unsafe redirect URL/i);
  });

  it('shows only localized billing portal text and no toast on portal server and URL failures', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(500, { code: 500, message: 'portal secret stacktrace' }))
      .mockResolvedValueOnce(jsonResponse(200, { code: 0, data: { portalUrl: 'javascript:alert(1)' } }));
    vi.stubGlobal('fetch', fetchMock);
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);

    renderBillingUi({
      subscription: {
        effectivePlanCode: 'pro',
        status: 'active',
        hasStripeCustomer: true,
      },
    });
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    const portalBtn = within(dialog).getByRole('button', { name: translations.en.billingManageBillingInvoices });

    fireEvent.click(portalBtn);
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingPortalError);
    });
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent(translations.en.billingCheckoutError);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/portal secret stacktrace/i);

    fireEvent.click(portalBtn);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(portalBtn).toBeEnabled());
    expect(openWindow).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingPortalError);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expectNoApiToast(/Blocked unsafe redirect URL/i);
  });

  it('shows the plan-limit state without a checkout error or toast when a signed-in checkout returns 402 paywall', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(402, { code: 'SEAT_LIMIT_REACHED', message: 'Workspace seat limit reached.' }),
      ),
    );

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade to Pro' }));

    const seatDialog = await screen.findByRole('dialog', { name: translations.en.billingModalTitleSeatLimit });
    await waitFor(() => expect(within(seatDialog).getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled());
    expect(within(seatDialog).getByText('Workspace seat limit reached.')).toBeInTheDocument();
    expect(within(seatDialog).queryByRole('alert')).not.toBeInTheDocument();
    expectNoApiToast();
  });

  it('shows the quota-limit state without a checkout error or toast when a signed-in checkout returns 429 paywall', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(429, {
          code: 'AI_QUOTA_EXCEEDED',
          remaining: 0,
          limit: 50,
          message: 'Monthly AI credits limit reached.',
        }),
      ),
    );

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade to Pro' }));

    const quotaDialog = await screen.findByRole('dialog', { name: translations.en.billingModalTitleQuotaExceeded });
    await waitFor(() => expect(within(quotaDialog).getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled());
    expect(within(quotaDialog).queryByRole('alert')).not.toBeInTheDocument();
    expectNoApiToast();
  });

  it.each([
    [409, 'SEAT_CONFIRMATION_REQUIRED', /is new in your workspace/],
    [402, 'SEAT_LIMIT_REACHED', translations.en.billingModalTitleSeatLimit],
  ])('explains a bind that is answered with %s %s in a dialog, without a toast', async (status, code, text) => {
    mockSignIn();
    authService.bindWhatsApp.mockRestore();
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '6580001111@c.us' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(status, { code, message: 'server text' })));
    renderBillingUi();
    dispatchEvent('billing:open-auth', { mode: 'login' });
    await signInThroughAuthModal();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expectNoApiToast();
  });

  it('opens the paywall dialog without a checkout error or toast when checkout returns 402 after sign-in', async () => {
    authenticated = false;
    apiClient.setAuthToken(null);
    mockSignIn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(402, { code: 'SEAT_LIMIT_REACHED', message: 'Workspace seat limit reached.' }),
      ),
    );

    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);

    try {
      renderBillingUi();
      dispatchEvent('billing:open-upgrade', {});

      const initialDialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      fireEvent.click(within(initialDialog).getByRole('button', { name: 'Upgrade to Pro' }));
      await signInThroughAuthModal();

      const seatDialog = await screen.findByRole('dialog', { name: translations.en.billingModalTitleSeatLimit });
      await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
      expect(within(seatDialog).getByText('Workspace seat limit reached.')).toBeInTheDocument();
      expect(within(seatDialog).queryByRole('alert')).not.toBeInTheDocument();
      expectNoApiToast();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
    }
  });

  it('opens the email verification dialog without a toast when a signed-in checkout returns 403 EMAIL_VERIFICATION_REQUIRED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(403, { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify your account email.' }),
      ),
    );

    renderBillingUi();
    dispatchEvent('billing:open-upgrade', {});

    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upgrade to Pro' }));

    await screen.findByRole('dialog', { name: translations.en.accountEmailVerifyTitle });
    await screen.findByText(/a\*\*\*@example\.com/);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument();
    });
    expectNoApiToast();
  });

  it('opens the email verification dialog without UpgradeModal or a toast when checkout returns 403 after sign-in', async () => {
    authenticated = false;
    apiClient.setAuthToken(null);
    mockSignIn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(403, { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify your account email.' }),
      ),
    );

    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);

    try {
      renderBillingUi();
      dispatchEvent('billing:open-upgrade', {});

      const initialDialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      fireEvent.click(within(initialDialog).getByRole('button', { name: 'Upgrade to Pro' }));
      await signInThroughAuthModal();

      await screen.findByRole('dialog', { name: translations.en.accountEmailVerifyTitle });
      await screen.findByText(/a\*\*\*@example\.com/);
      await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument();
      expectNoApiToast();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
    }
  });

  it('localizes billingCheckoutError and billingPortalError in en, zh, es and pt', () => {
    for (const lang of ['en', 'zh', 'es', 'pt']) {
      expect(translations[lang].billingCheckoutError, lang).toBeTruthy();
      expect(translations[lang].billingPortalError, lang).toBeTruthy();
      expect(translations[lang].billingPortalError, lang).not.toBe(translations[lang].billingCheckoutError);
    }
  });
});
