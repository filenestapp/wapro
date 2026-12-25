import { setOpenNumber } from '../../src/services/auth/sessionStore';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import AuthModal from '../../src/components/billing/AuthModal';
import UpgradeModal from '../../src/components/billing/UpgradeModal';
import { setConnection, setCover } from '../../src/services/access';
import * as accountDatabase from '../../src/services/accountDatabase';
import * as currentAccountModule from '../../src/services/currentAccount';
import * as accountSwitch from '../../src/services/accountSwitch';
import { authService } from '../../src/services/authService';
import { PLAN_READ_WAIT_MS, billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { whatsappService } from '../../src/services/whatsapp';
import { APIError, EMAIL_VERIFICATION_REQUIRED_EVENT } from '../../src/services/apiClient';
import * as googleSignIn from '../../src/services/auth/googleSignIn';
import { translations } from '../../src/i18n/translations';

const jwt = (payload) => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

const renderBillingModals = () => render(
  <TranslationProvider>
    <UpgradeModal />
    <AuthModal />
  </TranslationProvider>,
);

const dispatchEvent = (type, detail) => act(() => {
  window.dispatchEvent(new CustomEvent(type, { detail }));
});

beforeEach(() => {
  setOpenNumber('6580001111@c.us');
  vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
});

describe('AuthModal post-sign-in checkout continuation', () => {
  let authenticated;
  let generation;

  beforeEach(() => {
    localStorage.clear();
    authenticated = false;
    generation = 1;
    vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => authenticated);
    vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => generation);
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
    vi.spyOn(whatsappService, 'checkStatus').mockResolvedValue({ ready: false });
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
    vi.spyOn(billingService, 'listPlans').mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: { isAuthenticated: false } }));
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const trial = { planCode: 'pro', effectivePlanCode: 'pro', status: 'trialing' };
  const signInSucceeds = (method, subscription = trial) => vi.spyOn(authService, method).mockImplementation(async () => {
    authenticated = true;
    generation += 1;
    cacheSubscriptionSnapshot(subscription);
    return {};
  });

  it('mentions the trial at sign-in unless Business was chosen', async () => {
    renderBillingModals();
    for (const [planCode, shown] of [['pro', 1], ['business', 0]]) {
      dispatchEvent('billing:open-auth', { mode: 'login', pendingUpgrade: { planCode, interval: 'month' } });
      const dialog = await screen.findByRole('dialog', { name: 'WAPro Account' });
      expect(within(dialog).queryAllByText(translations.en.billingAuthSubtitle)).toHaveLength(shown);
    }
  });

  it('opens Stripe checkout once on success after a signed-out user picks a plan and signs in', async () => {
    signInSucceeds('login');
    const checkout = vi.spyOn(billingService, 'createCheckoutSession')
      .mockResolvedValue('https://checkout.stripe.com/c/pay/cs_test_ok');
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-upgrade', {});

      const upgradeDialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      fireEvent.click(within(upgradeDialog).getByRole('radio', { name: /Yearly/ }));
      fireEvent.click(within(upgradeDialog).getByRole('button', { name: 'Upgrade to Business' }));

      const authDialog = await screen.findByRole('dialog', { name: 'WAPro Account' });
      fireEvent.click(within(authDialog).getByRole('radio', { name: 'Sign In' }));
      // Business is charged at once, so its way to the payment promises no trial.
      expect(within(authDialog).queryByText(translations.en.billingAuthSubtitle)).toBeNull();
      fireEvent.change(within(authDialog).getByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(within(authDialog).getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(within(authDialog).getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

      await waitFor(() => expect(openWindow).toHaveBeenCalledWith(
        'https://checkout.stripe.com/c/pay/cs_test_ok',
        '_blank',
        'noopener,noreferrer',
      ));
      expect(checkout).toHaveBeenCalledTimes(1);
      expect(checkout).toHaveBeenCalledWith({ planCode: 'business', interval: 'year' });
      expect(signedIn).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
    }
  });

  describe('when the panel is loaded again for the account', () => {
    let steps;
    beforeEach(() => {
      steps = [];
      vi.spyOn(accountSwitch, 'switchAccount').mockImplementation(async () => { steps.push('reload'); });
      vi.spyOn(window, 'open').mockImplementation(() => { steps.push('payment page'); return null; });
      vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://checkout.stripe.com/c/pay/cs_1');
      authService.bindWhatsApp.mockImplementation(async () => { setCover('SWITCHING'); return {}; });
    });
    afterEach(() => setCover(null));
    const signIn = async (pendingUpgrade) => {
      const signedIn = vi.fn();
      window.addEventListener('auth:dialog-signed-in', signedIn, { once: true });
      renderBillingModals();
      dispatchEvent('billing:open-auth', { mode: 'login', pendingUpgrade });
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      return () => {
        window.removeEventListener('auth:dialog-signed-in', signedIn);
        expect(signedIn).not.toHaveBeenCalled();
      };
    };

    it('opens the payment page first', async () => {
      signInSucceeds('login');
      const nobodyGoesOn = await signIn({ planCode: 'business', interval: 'year' });
      await waitFor(() => expect(steps).toEqual(['payment page', 'reload']));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      nobodyGoesOn();
    });

    it('says afterwards that the payment page did not open, once and only to the account', async () => {
      signInSucceeds('login');
      billingService.createCheckoutSession.mockRejectedValue(new Error('down'));
      vi.spyOn(currentAccountModule, 'currentAccount').mockReturnValue('7:2');
      const nobodyGoesOn = await signIn({ planCode: 'business', interval: 'year' });
      await waitFor(() => expect(steps).toEqual(['reload']));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      nobodyGoesOn();
      const start = async () => {
        cleanup();
        setCover(null);
        setConnection('none');
        renderBillingModals();
        act(() => setConnection('connected'));
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
        return screen.queryByRole('dialog');
      };
      const kept = sessionStorage.getItem('wapro_upgrade_after_reload');
      const dialog = await start();
      expect(within(dialog).getByRole('radio', { name: /Yearly/ })).toBeChecked();
      expect(within(dialog).getByRole('alert')).toBeInTheDocument();
      expect(await start()).toBeNull();
      // Signed out, or paid with a newer sign-in.
      sessionStorage.setItem('wapro_upgrade_after_reload', kept);
      authenticated = false;
      act(() => window.dispatchEvent(new CustomEvent('auth:session-changed', { detail: {} })));
      expect(sessionStorage.getItem('wapro_upgrade_after_reload')).toBeNull();
      sessionStorage.setItem('wapro_upgrade_after_reload', kept);
      billingService.createCheckoutSession.mockResolvedValue('https://checkout.stripe.com/c/pay/cs_1');
      cleanup();
      setConnection('none');
      steps = [];
      await signIn({ planCode: 'business', interval: 'year' });
      await waitFor(() => expect(steps).toEqual(['payment page', 'reload']));
      expect(sessionStorage.getItem('wapro_upgrade_after_reload')).toBeNull();
      sessionStorage.setItem('wapro_upgrade_after_reload', kept);
      currentAccountModule.currentAccount.mockReturnValue('7:3');
      expect(await start()).toBeNull();
      expect(sessionStorage.getItem('wapro_upgrade_after_reload')).toBeNull();
      setConnection('none');
    });

    it('keeps nothing for a sign-in that has ended meanwhile', async () => {
      signInSucceeds('login');
      billingService.createCheckoutSession.mockImplementation(async () => { authenticated = false; throw new Error('down'); });
      await signIn({ planCode: 'business', interval: 'year' });
      await waitFor(() => expect(steps).toEqual(['reload']));
      expect(sessionStorage.getItem('wapro_upgrade_after_reload')).toBeNull();
    });

    it('waits until the notice about the payment is closed', async () => {
      signInSucceeds('login', { planCode: 'pro', effectivePlanCode: 'pro', status: 'active' });
      const nobodyGoesOn = await signIn({ planCode: 'business', interval: 'year' });
      expect(await screen.findByText(/already/i)).toBeInTheDocument();
      expect(steps).toEqual([]);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(steps).toEqual(['reload']);
      nobodyGoesOn();
    });
  });

  it('says that the content made before will belong to the first account', async () => {
    const waits = vi.spyOn(accountDatabase, 'readOwner').mockResolvedValue(undefined);
    renderBillingModals();
    dispatchEvent('billing:open-auth', { mode: 'login' });
    expect(await screen.findByText(translations.en.authContentBefore)).toBeInTheDocument();
    cleanup();
    renderBillingModals();
    dispatchEvent('billing:open-auth', { mode: 'login' });
    await screen.findByText(translations.en.authContentBefore);
    // Another tab has connected the first account meanwhile.
    waits.mockResolvedValue('7:1');
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'x' })); });
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.queryByText(translations.en.authContentBefore)).not.toBeInTheDocument();
  });

  it('opens no payment page while the plan of the account is unknown', async () => {
    signInSucceeds('login', null);
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://checkout.stripe.com/c/pay/cs_1');
    renderBillingModals();
    dispatchEvent('billing:open-auth', { mode: 'login', pendingUpgrade: { planCode: 'business', interval: 'year' } });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    const reopened = await screen.findByRole('dialog', { name: 'Upgrade to Business' });
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(checkout).not.toHaveBeenCalled();
  });

  it('still opens the checkout after sign-in when the plan request stalls', async () => {
    signInSucceeds('login');
    billingService.getSubscription.mockReturnValue(new Promise(() => {}));
    const checkout = vi.spyOn(billingService, 'createCheckoutSession')
      .mockResolvedValue('https://checkout.stripe.com/c/pay/cs_test_slow');
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);

    renderBillingModals();
    dispatchEvent('billing:open-auth', {
      mode: 'login',
      pendingUpgrade: { planCode: 'pro', interval: 'year' },
    });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      await act(() => vi.advanceTimersByTimeAsync(PLAN_READ_WAIT_MS - 1));
      expect(billingService.getSubscription).toHaveBeenCalled();
      expect(checkout).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(checkout).toHaveBeenCalledTimes(1);
      expect(openWindow).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reopens UpgradeModal with a localized error and chosen interval on checkout request failure, and retries cleanly', async () => {
    signInSucceeds('login');
    const checkout = vi.spyOn(billingService, 'createCheckoutSession')
      .mockRejectedValueOnce(new APIError('internal stripe backend secret', 500, 500, null, false))
      .mockResolvedValueOnce('https://checkout.stripe.com/c/pay/cs_retry_ok');
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);

    const events = [];
    const onSignedIn = () => events.push({ type: 'auth:dialog-signed-in' });
    const onOpenUpgrade = (event) => events.push({ type: 'billing:open-upgrade', detail: event.detail });
    window.addEventListener('auth:dialog-signed-in', onSignedIn);
    window.addEventListener('billing:open-upgrade', onOpenUpgrade);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-upgrade', {});

      const initialUpgrade = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      fireEvent.click(within(initialUpgrade).getByRole('radio', { name: /Yearly/ }));
      fireEvent.click(within(initialUpgrade).getByRole('button', { name: 'Upgrade to Pro' }));
      events.length = 0;

      const authDialog = await screen.findByRole('dialog', { name: 'WAPro Account' });
      fireEvent.click(within(authDialog).getByRole('radio', { name: 'Sign In' }));
      fireEvent.change(within(authDialog).getByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(within(authDialog).getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(within(authDialog).getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

      const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
      expect(screen.queryByText(/internal stripe backend secret/i)).not.toBeInTheDocument();
      expect(within(reopened).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
      expect(within(reopened).queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
      expect(authService.isAuthenticated()).toBe(true);
      expect(checkout).toHaveBeenCalledTimes(1);

      expect(events).toEqual([
        { type: 'auth:dialog-signed-in' },
        { type: 'billing:open-upgrade', detail: { checkoutFailed: true, interval: 'year', planCode: 'pro' } },
      ]);

      // Retry the same plan and interval from the reopened UpgradeModal.
      fireEvent.click(within(reopened).getByRole('button', { name: 'Upgrade to Pro' }));
      await waitFor(() => expect(openWindow).toHaveBeenCalledWith(
        'https://checkout.stripe.com/c/pay/cs_retry_ok',
        '_blank',
        'noopener,noreferrer',
      ));
      expect(checkout).toHaveBeenCalledTimes(2);
      expect(checkout).toHaveBeenLastCalledWith({ planCode: 'pro', interval: 'year' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument());
    } finally {
      window.removeEventListener('auth:dialog-signed-in', onSignedIn);
      window.removeEventListener('billing:open-upgrade', onOpenUpgrade);
    }
  });

  it('handles checkout failure after registration without treating it as a sign-in error', async () => {
    signInSucceeds('register');
    vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({ sent: true, expiresInSeconds: 600, resendAfterSeconds: 60 });
    const checkout = vi.spyOn(billingService, 'createCheckoutSession')
      .mockRejectedValue(new APIError('gateway down', 502, 502, null, false));
    const events = [];
    const onSignedIn = () => events.push('auth:dialog-signed-in');
    const onOpenUpgrade = () => events.push('billing:open-upgrade');
    window.addEventListener('auth:dialog-signed-in', onSignedIn);
    window.addEventListener('billing:open-upgrade', onOpenUpgrade);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-auth', {
        mode: 'register',
        pendingUpgrade: { planCode: 'business', interval: 'month' },
      });

      const authDialog = await screen.findByRole('dialog', { name: 'WAPro Account' });
      fireEvent.change(within(authDialog).getByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(within(authDialog).getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(within(authDialog).getByRole('button', { name: 'Sign up and pay' }));
      fireEvent.change(await screen.findByLabelText(/Enter the 6-digit code/), { target: { value: '123456' } });

      const reopened = await screen.findByRole('dialog', { name: 'Upgrade to Business' });
      expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
      expect(within(reopened).getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
      expect(checkout).toHaveBeenCalledTimes(1);
      expect(events).toEqual(['auth:dialog-signed-in', 'billing:open-upgrade']);
    } finally {
      window.removeEventListener('auth:dialog-signed-in', onSignedIn);
      window.removeEventListener('billing:open-upgrade', onOpenUpgrade);
    }
  });

  it('handles checkout failure after Google sign-in and Google email-code verification without Google error copy', async () => {
    const idToken = jwt({ email: 'new@example.com' });
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue({ kind: 'idToken', idToken });
    const google = vi.spyOn(authService, 'googleSignIn')
      .mockRejectedValueOnce(new APIError('code', 409, 'GOOGLE_EMAIL_CODE_REQUIRED', null, false))
      .mockImplementationOnce(async () => {
        authenticated = true;
        generation += 1;
        return {};
      });
    // Use GOOGLE_TOKEN_INVALID to prove checkout errors never fall into handleGoogleVerify's catch block.
    vi.spyOn(billingService, 'createCheckoutSession')
      .mockRejectedValue(new APIError('unexpected', 401, 'GOOGLE_TOKEN_INVALID', null, false));

    renderBillingModals();
    dispatchEvent('billing:open-auth', {
      mode: 'login',
      pendingUpgrade: { planCode: 'pro', interval: 'year' },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText(/new@example\.com/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '111222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and continue' }));

    const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    expect(google).toHaveBeenCalledTimes(2);
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(within(reopened).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
    expect(screen.queryByText(translations.en.authGoogleRetry)).not.toBeInTheDocument();
  });

  it('handles checkout failure after direct Google sign-in without showing a Google sign-in error', async () => {
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue({ kind: 'idToken', idToken: jwt({ email: 'ok@example.com' }) });
    signInSucceeds('googleSignIn');
    vi.spyOn(billingService, 'createCheckoutSession')
      .mockRejectedValue(new APIError('checkout failed', 503, 503, null, false));

    renderBillingModals();
    dispatchEvent('billing:open-auth', {
      mode: 'login',
      pendingUpgrade: { planCode: 'pro', interval: 'year' },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));

    const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(within(reopened).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
    expect(screen.queryByText(translations.en.authErrorGoogleFailed)).not.toBeInTheDocument();
  });

  it('handles checkout failure after retryBinding without calling the login error handler', async () => {
    signInSucceeds('login');
    vi.mocked(whatsappService.getCurrentUser).mockResolvedValue({ id: '1@c.us' });
    vi.spyOn(authService, 'bindWhatsApp')
      .mockRejectedValueOnce(new Error('Binding unavailable'))
      .mockResolvedValueOnce({});
    vi.spyOn(billingService, 'createCheckoutSession')
      .mockRejectedValue(new APIError('stripe unavailable', 500, 500, null, false));

    renderBillingModals();
    dispatchEvent('billing:open-auth', {
      mode: 'login',
      pendingUpgrade: { planCode: 'pro', interval: 'year' },
    });

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Retry WhatsApp connection' }));

    const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(within(reopened).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('dialog', { name: 'WAPro Account' })).not.toBeInTheDocument();
  });

  it('reopens UpgradeModal with localized error when the checkout URL is refused', async () => {
    signInSucceeds('login');
    vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('http://insecure.example/checkout');
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const events = [];
    const onSignedIn = () => events.push('auth:dialog-signed-in');
    const onOpenUpgrade = (event) => events.push({ type: 'billing:open-upgrade', detail: event.detail });
    window.addEventListener('auth:dialog-signed-in', onSignedIn);
    window.addEventListener('billing:open-upgrade', onOpenUpgrade);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-auth', {
        mode: 'login',
        pendingUpgrade: { planCode: 'pro', interval: 'year' },
      });

      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

      const reopened = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
      expect(openWindow).not.toHaveBeenCalled();
      expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
      expect(screen.queryByText(/Blocked unsafe redirect URL/i)).not.toBeInTheDocument();
      expect(within(reopened).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
      expect(events).toEqual([
        'auth:dialog-signed-in',
        { type: 'billing:open-upgrade', detail: { checkoutFailed: true, interval: 'year', planCode: 'pro' } },
      ]);
    } finally {
      window.removeEventListener('auth:dialog-signed-in', onSignedIn);
      window.removeEventListener('billing:open-upgrade', onOpenUpgrade);
    }
  });

  it('reopens UpgradeModal with localized error when openExternalUrl fails to open the window', async () => {
    signInSucceeds('login');
    vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://checkout.stripe.com/c/pay/cs_ok');
    vi.spyOn(window, 'open').mockImplementation(() => {
      throw new Error('Popup blocked by host');
    });

    renderBillingModals();
    dispatchEvent('billing:open-auth', {
      mode: 'login',
      pendingUpgrade: { planCode: 'business', interval: 'month' },
    });

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

    const reopened = await screen.findByRole('dialog', { name: 'Upgrade to Business' });
    expect(within(reopened).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(screen.queryByText(/Popup blocked by host/i)).not.toBeInTheDocument();
    expect(within(reopened).getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
  });

  it.each(['sign-out', 'switch-account', 'new-sign-in'])(
    'shows nothing when %s happens before checkout fails',
    async (changeKind) => {
      signInSucceeds('login');
      let rejectCheckout;
      vi.spyOn(billingService, 'createCheckoutSession').mockImplementation(
        () => new Promise((_resolve, reject) => { rejectCheckout = reject; }),
      );
      const signedIn = vi.fn();
      const openUpgrade = vi.fn();
      window.addEventListener('auth:dialog-signed-in', signedIn);
      window.addEventListener('billing:open-upgrade', openUpgrade);

      try {
        renderBillingModals();
        dispatchEvent('billing:open-auth', {
          mode: 'login',
          pendingUpgrade: { planCode: 'pro', interval: 'year' },
        });

        fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
        fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
        fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

        await waitFor(() => expect(rejectCheckout).toBeDefined());

        if (changeKind === 'sign-out') {
          authenticated = false;
          generation += 1;
          dispatchEvent('auth:session-changed', { isAuthenticated: false });
        } else if (changeKind === 'switch-account') {
          generation += 1;
          dispatchEvent('auth:session-changed', { isAuthenticated: true });
        } else {
          dispatchEvent('billing:open-auth', { mode: 'login' });
        }

        await act(async () => {
          rejectCheckout(new APIError('network failed', 500, 500, null, false));
        });

        expect(openUpgrade).not.toHaveBeenCalled();
        expect(signedIn).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument();
      } finally {
        window.removeEventListener('auth:dialog-signed-in', signedIn);
        window.removeEventListener('billing:open-upgrade', openUpgrade);
      }
    },
  );

  it('does not open UpgradeModal over an email verification dialog opened by apiClient', async () => {
    signInSucceeds('login');
    vi.spyOn(billingService, 'createCheckoutSession').mockImplementation(async () => {
      window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
      throw new APIError('Verify your email', 403, 'EMAIL_VERIFICATION_REQUIRED', null, false);
    });
    const signedIn = vi.fn();
    const openUpgrade = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);
    window.addEventListener('billing:open-upgrade', openUpgrade);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-auth', {
        mode: 'login',
        pendingUpgrade: { planCode: 'pro', interval: 'year' },
      });

      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

      await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
      expect(openUpgrade).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'Choose your WAPro plan' })).not.toBeInTheDocument();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
      window.removeEventListener('billing:open-upgrade', openUpgrade);
    }
  });

  it('does not hide a more specific paywall dialog opened by apiClient', async () => {
    signInSucceeds('login');
    vi.spyOn(billingService, 'createCheckoutSession').mockImplementation(async () => {
      window.dispatchEvent(new CustomEvent('billing:paywall-required', {
        detail: {
          status: 402,
          code: 'SEAT_LIMIT_REACHED',
          message: 'Workspace seat limit reached.',
        },
      }));
      throw new APIError('Workspace seat limit reached.', 402, 'SEAT_LIMIT_REACHED', null, false);
    });
    const signedIn = vi.fn();
    const openUpgrade = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);
    window.addEventListener('billing:open-upgrade', openUpgrade);

    try {
      renderBillingModals();
      dispatchEvent('billing:open-auth', {
        mode: 'login',
        pendingUpgrade: { planCode: 'pro', interval: 'year' },
      });

      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));

      const seatDialog = await screen.findByRole('dialog', { name: translations.en.billingModalTitleSeatLimit });
      expect(within(seatDialog).getByText('Workspace seat limit reached.')).toBeInTheDocument();
      expect(within(seatDialog).queryByRole('alert')).not.toBeInTheDocument();
      await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
      expect(openUpgrade).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
      window.removeEventListener('billing:open-upgrade', openUpgrade);
    }
  });

  it('clears an old checkout error on a normal open while preserving the selected interval', async () => {
    authenticated = true;
    renderBillingModals();

    dispatchEvent('billing:open-upgrade', { checkoutFailed: true, interval: 'year' });
    const dialog = await screen.findByRole('dialog', { name: 'Choose your WAPro plan' });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(translations.en.billingCheckoutError);
    expect(within(dialog).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');

    dispatchEvent('billing:open-upgrade', {});
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Yearly/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('localizes billingCheckoutError in en, zh, es and pt', () => {
    for (const lang of ['en', 'zh', 'es', 'pt']) {
      expect(translations[lang].billingCheckoutError, lang).toBeTruthy();
    }
  });
});
