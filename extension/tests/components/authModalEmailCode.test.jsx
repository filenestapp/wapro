import { setOpenNumber } from '../../src/services/auth/sessionStore';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import AuthModal from '../../src/components/billing/AuthModal';
import { StaleSignInError, authService } from '../../src/services/authService';
import { appStartupManager } from '../../src/services/appStartupManager';
import { billingService, cacheSubscriptionSnapshot } from '../../src/services/billingService';
import { whatsappService } from '../../src/services/whatsapp';
import { APIError } from '../../src/services/apiClient';
import * as googleSignIn from '../../src/services/auth/googleSignIn';

const open = (detail) => act(() => {
  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail }));
});

const renderModal = () => render(
  <TranslationProvider>
    <AuthModal />
  </TranslationProvider>,
);

const jwt = (payload) => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

beforeEach(() => {
  setOpenNumber('6580001111@c.us');
  vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
});

describe('AuthModal email code, reset and Google', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
    vi.spyOn(whatsappService, 'checkStatus').mockResolvedValue({ ready: false });
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const sent = { sent: true, expiresInSeconds: 600, resendAfterSeconds: 60 };
  const codeInput = () => screen.findByLabelText(/Enter the 6-digit code we sent to/);
  // Fills in the first step of sign-up.
  const signUp = async (email, detail = {}) => {
    renderModal();
    open({ mode: 'register', ...detail });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
  };
  const submit = (name = 'Sign up and start the trial') => fireEvent.click(screen.getByRole('button', { name }));

  it('signs up with email and password, then with the emailed code', async () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue(sent);
    const register = vi.spyOn(authService, 'register').mockResolvedValue({});
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    // A guest who came from "Upgrade to Pro" gets the trial, not a payment page.
    await signUp(' ana@example.com ', { pendingUpgrade: { planCode: 'pro', interval: 'year' } });
    expect(screen.queryByLabelText(/name/i)).not.toBeInTheDocument();
    submit();

    const input = await codeInput();
    expect(send).toHaveBeenCalledWith({ email: 'ana@example.com', purpose: 'register', locale: 'en' });
    expect(input).toHaveFocus();
    expect(screen.getByText(/sent to ana@example\.com/)).toBeInTheDocument();
    expect(screen.getByText(/Resend in \d+s/)).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '123 456' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(
      { email: 'ana@example.com', password: 'longpassword', code: '123456', locale: 'en' },
      expect.objectContaining({ isCurrent: expect.any(Function) }),
    );
    expect(checkout).not.toHaveBeenCalled();
  });

  it.each(['chosen in the form', 'chosen before'])('continues to the payment after a Business sign-up (%s)', async (origin) => {
    cacheSubscriptionSnapshot({ planCode: 'pro', status: 'trialing' });
    vi.spyOn(authService, 'sendEmailCode').mockResolvedValue(sent);
    vi.spyOn(authService, 'register').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    const external = vi.spyOn(billingService, 'openExternalUrl').mockImplementation(() => {});
    const before = origin === 'chosen before';
    await signUp(before ? 'biz1@example.com' : 'biz2@example.com', before ? { pendingUpgrade: { planCode: 'business', interval: 'year' } } : {});
    if (!before) {
      expect(screen.queryByRole('radiogroup', { name: 'Billing period' })).not.toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole('radio', { name: /^Pro/ }), { key: 'ArrowRight' });
      expect(screen.getByRole('radio', { name: /^Business/ })).toHaveFocus();
      fireEvent.click(screen.getByRole('radio', { name: /Yearly/ }));
    }
    expect(screen.getByText('$470/yr')).toBeInTheDocument();
    submit('Sign up and pay');
    fireEvent.change(await codeInput(), { target: { value: '123456' } });
    await waitFor(() => expect(external).toHaveBeenCalledWith('https://example.test/checkout'));
    expect(checkout).toHaveBeenCalledWith({ planCode: 'business', interval: 'year' });
  });

  it('does not open a payment page when a returning user signs in instead', async () => {
    vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    renderModal();
    open({ mode: 'register' });
    fireEvent.click(await screen.findByRole('radio', { name: /^Business/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Sign In' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(checkout).not.toHaveBeenCalled();
  });

  const past = new Date(Date.now() - 86400000).toISOString();
  const accounts = {
    trial: { planCode: 'pro', status: 'trialing', trialEndsAt: new Date(Date.now() + 86400000).toISOString() },
    'ended trial': { planCode: 'pro', status: 'trialing', trialEndsAt: past },
    'expired trial': { planCode: 'pro', status: 'expired', trialEndsAt: past },
    'canceled Pro': { planCode: 'pro', status: 'canceled', currentPeriodEnd: past },
    'paid Pro': { planCode: 'pro', status: 'active' },
    'late Pro': { planCode: 'pro', status: 'past_due' },
    'unpaid Pro': { planCode: 'pro', status: 'unpaid' },
    'incomplete Pro': { planCode: 'pro', status: 'incomplete' },
    'paused Pro': { planCode: 'pro', status: 'paused' },
    'paid Business': { planCode: 'business', status: 'active' },
  };
  it.each([
    ['trial', 'pro', 'trial notice'], ['trial', 'business', 'payment'],
    ['ended trial', 'pro', 'payment'], ['ended trial', 'business', 'payment'],
    ['expired trial', 'pro', 'payment'], ['expired trial', 'business', 'payment'],
    ['canceled Pro', 'pro', 'payment'], ['canceled Pro', 'business', 'payment'],
    ['paid Pro', 'pro', 'notice'], ['paid Pro', 'business', 'notice'],
    ['late Pro', 'pro', 'notice'], ['late Pro', 'business', 'notice'],
    ['unpaid Pro', 'pro', 'notice'], ['unpaid Pro', 'business', 'notice'],
    ['incomplete Pro', 'pro', 'payment'], ['incomplete Pro', 'business', 'payment'],
    ['paused Pro', 'pro', 'payment'], ['paused Pro', 'business', 'payment'],
    ['paid Business', 'pro', 'notice'], ['paid Business', 'business', 'notice'],
  ])('Google from the sign-up form finds an account with a %s: choosing %s leads to %s', async (account, planCode, outcome) => {
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue({ kind: 'idToken', idToken: 'token' });
    vi.spyOn(authService, 'googleSignIn').mockImplementation(async () => { cacheSubscriptionSnapshot(accounts[account]); return {}; });
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    vi.spyOn(billingService, 'openExternalUrl').mockImplementation(() => {});
    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);
    renderModal();
    open({ mode: 'register', pendingUpgrade: { planCode, interval: 'year' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    if (outcome === 'payment') {
      await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
      expect(checkout).toHaveBeenCalledWith({ planCode, interval: 'year' });
    } else {
      const text = outcome === 'trial notice' ? 'The Pro trial is still running, so'
        : 'It is on ' + (account === 'paid Business' ? 'Business' : 'Pro') + ', so';
      expect(await screen.findByText(new RegExp(text + ' no payment page was opened. The workspace owner'))).toBeVisible();
      const [, done] = screen.getAllByRole('button', { name: 'Close' });
      expect(done).toHaveFocus();
      expect(checkout).not.toHaveBeenCalled();
      expect(signedIn).not.toHaveBeenCalled();
      if (planCode === 'pro') fireEvent.keyDown(window, { key: 'Escape' });
      else fireEvent.click(done);
      expect(signedIn).toHaveBeenCalledTimes(1);
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    window.removeEventListener('auth:dialog-signed-in', signedIn);
  });

  it('shows a wrong code on the code field and tries again with the next one', async () => {
    vi.spyOn(authService, 'sendEmailCode').mockResolvedValue(sent);
    const register = vi.spyOn(authService, 'register').mockRejectedValue(new APIError('bad', 400, 'INVALID_CODE', null, false));
    await signUp('wrong@example.com');
    submit();
    const input = await codeInput();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and finish sign-up' }));
    expect(register).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(input, { target: { value: '000000' } });
    await waitFor(() => expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toBe('The verification code is incorrect.'));
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.change(input, { target: { value: '00000' } });
    expect(input).not.toHaveAttribute('aria-invalid');
    fireEvent.change(input, { target: { value: '000001' } });
    await waitFor(() => expect(register).toHaveBeenCalledTimes(2));
  });

  it('changes the email without losing the password, and sends no second code to the same address', async () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue(sent);
    await signUp('first@example.com');
    submit();
    fireEvent.change(await codeInput(), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(screen.getByLabelText('Email')).toHaveValue('first@example.com');
    expect(screen.getByLabelText('Password')).toHaveValue('longpassword');
    submit();
    expect(await codeInput()).toHaveValue('');
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'second@example.com' } });
    submit();
    await codeInput();
    expect(send).toHaveBeenLastCalledWith({ email: 'second@example.com', purpose: 'register', locale: 'en' });
    // The hint offers signing in. It never says whether the address has an account.
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(screen.getByLabelText('Email')).toHaveValue('second@example.com');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('stays on the first step while no code can be sent', async () => {
    const send = vi.spyOn(authService, 'sendEmailCode')
      .mockRejectedValueOnce(new APIError('wait', 429, 'RESEND_COOLDOWN', { retryAfterSeconds: 1800 }, false))
      .mockRejectedValueOnce(new APIError('down', 503, 'EMAIL_CODE_UNAVAILABLE', null, false));
    await signUp('busy@example.com');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Please wait before requesting another code\. Resend in \d+:\d\d/);
    submit();
    expect(await screen.findByText(/Email verification is temporarily unavailable/)).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Password')).toHaveValue('longpassword');
  });

  it('checks the email and the password before sending a code', async () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue(sent);
    renderModal();
    open({ mode: 'register' });
    submit();
    const email = screen.getByLabelText('Email');
    expect(email).toHaveFocus();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(email, { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    submit();
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(send).not.toHaveBeenCalled();
  });

  it('focuses the email field when a reset code requires an address', () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({});
    renderModal();
    open({ mode: 'login' });
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    const email = screen.getByLabelText('Email');
    expect(email).toHaveFocus();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Verification code')).not.toHaveAttribute('aria-invalid');
    expect(send).not.toHaveBeenCalled();
  });

  it('resets the password and returns to sign in', async () => {
    const reset = vi.spyOn(authService, 'resetPassword').mockResolvedValue(undefined);
    renderModal();
    open({ mode: 'login' });
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '654321' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpassword1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'newpassword2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The two passwords do not match.');
    expect(screen.getByLabelText('Confirm new password')).toHaveFocus();
    expect(reset).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'newpassword1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await waitFor(() => expect(reset).toHaveBeenCalledWith({ email: 'ana@example.com', code: '654321', newPassword: 'newpassword1' }));
    expect(await screen.findByText(/Your password was reset\./)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' })).toBeInTheDocument();
  });

  it.each([
    ['register', 'googleExchange', { kind: 'desktopCode', code: 'c', codeVerifier: 'v', redirectUri: 'http://localhost:12345/callback' }],
    ['login', 'googleSignIn', { kind: 'idToken', idToken: 'test-token' }],
  ].flatMap(([mode, method, credential]) => [
    [500, 'Something went wrong. Please try again later.', mode, method, credential],
    [400, 'Google sign-in failed. Please try again.', mode, method, credential],
  ]))('after the status %i at the Google sign-in it says "%s" in %s mode', async (status, text, mode, method, credential) => {
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue(credential);
    const request = vi.spyOn(authService, method).mockRejectedValue(new APIError('private diagnostic', status, status, null, false));
    renderModal();
    open({ mode });
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/private diagnostic|check your details/i)).not.toBeInTheDocument();
  });

  it('Google sign-in asks for an email code, then retries with the same ID token', async () => {
    const idToken = jwt({ email: 'new@example.com' });
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue({ kind: 'idToken', idToken });
    vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({ sent: true, expiresInSeconds: 600, resendAfterSeconds: 60 });
    const google = vi.spyOn(authService, 'googleSignIn')
      .mockRejectedValueOnce(new APIError('code', 409, 'GOOGLE_EMAIL_CODE_REQUIRED', null, false))
      .mockResolvedValueOnce({});
    renderModal();
    open({ mode: 'login' });

    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText(/new@example\.com/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '111222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and continue' }));
    await waitFor(() => expect(google).toHaveBeenLastCalledWith(expect.objectContaining({ idToken, emailCode: '111222' }), expect.anything()));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('drops a sign-in answer that arrives after the dialog was closed', async () => {
    let finish;
    let options;
    vi.spyOn(authService, 'login').mockImplementation((_payload, opts) => {
      options = opts;
      return new Promise((resolve) => { finish = resolve; });
    });
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(options).toBeDefined());
    expect(options.isCurrent()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(options.isCurrent()).toBe(false);
    await act(async () => finish({}));
    expect(bind).not.toHaveBeenCalled();
  });

  it.each([
    [402, 'SEAT_LIMIT_REACHED'], [403, 'SEAT_DISABLED'], [403, 403], [409, 'WHATSAPP_MISMATCH'],
  ])('closes for a number that the account cannot use, which the panel explains (%s %s)', async (status, code) => {
    vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '1@c.us' });
    vi.spyOn(authService, 'bindWhatsApp').mockRejectedValue(new APIError('private diagnostic', status, code, null, false));
    const logout = vi.spyOn(authService, 'logout').mockImplementation(() => {});
    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn, { once: true });
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(logout).not.toHaveBeenCalled();
    window.removeEventListener('auth:dialog-signed-in', signedIn);
    expect(signedIn).not.toHaveBeenCalled();
  });

  describe('a number that would take one more seat', () => {
    const asks = (data = { seatsUsed: 2, seatLimit: 5 }) => new APIError('private diagnostic', 409, 'SEAT_CONFIRMATION_REQUIRED', data, false);
    const question = /6580001111 is new in your workspace/;
    let bind;
    let logout;
    let generation;
    beforeEach(() => {
      generation = 1;
      cacheSubscriptionSnapshot({ planCode: 'business', status: 'active' });
      vi.spyOn(authService, 'getSessionGeneration').mockImplementation(() => generation);
      vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
      vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '6580001111@c.us' });
      bind = vi.spyOn(authService, 'bindWhatsApp');
      logout = vi.spyOn(authService, 'logout').mockImplementation(() => { generation += 1; });
      renderModal();
    });
    const confirmations = () => bind.mock.calls.map(([, , options]) => options.confirmNewSeat);
    const signIn = async () => {
      vi.spyOn(authService, 'login').mockResolvedValue({});
      open({ mode: 'login' });
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      expect(await screen.findByText(question)).toBeInTheDocument();
    };
    const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

    it('is bound after a yes', async () => {
      bind.mockRejectedValueOnce(asks()).mockResolvedValueOnce({});
      await signIn();
      expect(screen.getByText(/^2 of 5 seats are in use/)).toBeInTheDocument();
      expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
      press('Use a seat');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(confirmations()).toEqual([false, true]);
      expect(logout).not.toHaveBeenCalled();
    });

    it.each(['Cancel', 'Close', 'Escape'])('is not bound after %s, and only Cancel is an answer', async (way) => {
      const wait = vi.spyOn(appStartupManager, 'waitForSeat').mockImplementation(() => {});
      bind.mockRejectedValueOnce(asks());
      await signIn();
      expect(wait).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ externalId: '6580001111@c.us', seatsUsed: 2 }), true);
      if (way === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
      else press(way);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(bind).toHaveBeenCalledOnce();
      expect(logout).toHaveBeenCalledTimes(way === 'Cancel' ? 1 : 0);
    });

    it('can be tried again when the answer to the yes is missing', async () => {
      bind.mockRejectedValueOnce(asks()).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({});
      await signIn();
      press('Use a seat');
      fireEvent.click(await screen.findByRole('button', { name: 'Retry WhatsApp connection' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      // The yes belongs to the sign-in, see authService.
      expect(confirmations()).toEqual([false, true, false]);
    });

    it('has the focus and names the dialog, so that Enter presses nothing', async () => {
      bind.mockRejectedValueOnce(asks());
      await signIn();
      expect(screen.getByText(question)).toHaveFocus();
      expect(screen.getByRole('dialog')).toHaveAccessibleDescription(question);
    });

    it('does not count for a sign-in that came after the yes', async () => {
      bind.mockRejectedValueOnce(asks()).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({});
      await signIn();
      press('Use a seat');
      await screen.findByRole('button', { name: 'Retry WhatsApp connection' });
      generation += 1;
      open({ mode: 'login' });
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'eva@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      await waitFor(() => expect(confirmations()).toEqual([false, true, false]));
    });

    it('gives way to a newer question, an ended sign-in and another one', async () => {
      const seatQuestion = { externalId: '6580001111@c.us', phone: '6580001111', seatsUsed: 2, seatLimit: 5 };
      open({ mode: 'login', seatQuestion });
      expect(await screen.findByText(question)).toBeInTheDocument();
      open({ mode: 'login', seatQuestion: { externalId: '6580002222@c.us', phone: '6580002222' } });
      expect(screen.getByText(/6580002222 is new in your workspace/)).toBeInTheDocument();
      open({ mode: 'login', noticeKey: 'authRequiredAi' });
      expect(screen.getByText(/6580002222 is new in your workspace/)).toBeInTheDocument();
      open({ mode: 'login', noticeKey: 'authSignInAgain', noticeParams: { account: 'ana@example.com' } });
      expect(screen.getByText(/sign-in of ana@example.com is over/)).toBeInTheDocument();
      expect(screen.queryByText(/is new in your workspace/)).not.toBeInTheDocument();
      open({ mode: 'login', seatQuestion });
      generation += 1;
      open({ mode: 'login' });
      expect(screen.queryByText(question)).not.toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(logout).not.toHaveBeenCalled();
    });

    it('keeps the session when the last free seat was taken meanwhile', async () => {
      bind.mockRejectedValueOnce(asks()).mockRejectedValueOnce(new APIError('full', 402, 'SEAT_LIMIT_REACHED', null, false));
      await signIn();
      press('Use a seat');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(logout).not.toHaveBeenCalled();
    });

    it('is asked about for a session that was signed in before, and never for a newer one', async () => {
      const seatQuestion = { externalId: '6580001111@c.us', phone: '6580001111', seatsUsed: 2, seatLimit: 5 };
      open({ mode: 'login', seatQuestion });
      expect(await screen.findByText(question)).toBeInTheDocument();
      // Another request to sign in does not hide the question.
      open({ mode: 'register' });
      expect(screen.getByText(question)).toBeInTheDocument();
      generation += 1;
      press('Use a seat');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(bind).not.toHaveBeenCalled();
      expect(logout).not.toHaveBeenCalled();
      bind.mockResolvedValueOnce({});
      open({ mode: 'login', seatQuestion });
      press('Use a seat');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(confirmations()).toEqual([true]);
    });
  });

  it('goes on connecting later when that failed and the dialog was closed', async () => {
    const later = vi.spyOn(appStartupManager, 'keepConnecting').mockImplementation(() => {});
    vi.spyOn(authService, 'login').mockResolvedValue({});
    authService.bindWhatsApp.mockRejectedValue(new Error('timeout'));
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await screen.findByRole('button', { name: 'Retry WhatsApp connection' });
    // The person can try again there.
    expect(later).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(later).toHaveBeenCalledOnce();
  });

  describe('the open number', () => {
    const fill = async () => {
      open({ mode: 'login' });
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    };
    const button = () => screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' });
    let login;
    let giveUp;
    beforeEach(() => {
      login = vi.spyOn(authService, 'login').mockResolvedValue({});
      giveUp = vi.spyOn(appStartupManager, 'giveUpSignIn').mockResolvedValue(undefined);
    });

    it('has to be known before the sign-in', async () => {
      act(() => setOpenNumber(null));
      renderModal();
      await fill();
      expect(button()).toBeDisabled();
      fireEvent.submit(button().closest('form'));
      expect(login).not.toHaveBeenCalled();
      act(() => setOpenNumber('6580001111@c.us'));
      expect(button()).toBeEnabled();
    });

    it('is the one that is connected, also when WhatsApp names another one', async () => {
      vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '6580009999@c.us', name: 'Other' });
      renderModal();
      await fill();
      fireEvent.click(button());
      await waitFor(() => expect(authService.bindWhatsApp).toHaveBeenCalledOnce());
      expect(authService.bindWhatsApp.mock.calls[0][0]).toEqual({ id: '6580001111@c.us' });
    });

    it.each([
      ['an ended sign-in', () => new APIError('no', 401, 401, null, false), 'The sign-in of ana@example.com is over. Please sign in again.'],
      ['the end in another tab', () => new StaleSignInError(), null],
    ])('goes back to the former account after %s', async (_, error, message) => {
      // The former account is the signed-in one as soon as the new one is given up.
      const name = vi.spyOn(authService, 'getAccountName').mockReturnValue('ana@example.com');
      giveUp.mockImplementation(async () => { name.mockReturnValue('former@example.com'); });
      authService.bindWhatsApp.mockRejectedValue(error());
      renderModal();
      await fill();
      fireEvent.click(button());
      await waitFor(() => expect(giveUp).toHaveBeenCalledOnce());
      expect(giveUp.mock.calls[0][0]).toEqual({ id: '6580001111@c.us' });
      if (message) expect(await screen.findByRole('alert')).toHaveTextContent(message);
      else await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('goes back to the former account after a no', async () => {
      renderModal();
      open({ mode: 'login', seatQuestion: { externalId: '6580001111@c.us', phone: '6580001111' } });
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      expect(giveUp).toHaveBeenCalledOnce();
    });

    it('closes the question when its sign-in ends', async () => {
      renderModal();
      open({ mode: 'login', seatQuestion: { externalId: '6580001111@c.us', phone: '6580001111' } });
      expect(await screen.findByText(/6580001111 is new in your workspace/)).toBeInTheDocument();
      act(() => { window.dispatchEvent(new Event('auth:session-changed')); });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      act(() => authService.logout());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(giveUp).not.toHaveBeenCalled();
    });

    it('closes the retry when its sign-in ends', async () => {
      authService.bindWhatsApp.mockRejectedValue(new Error('timeout'));
      renderModal();
      await fill();
      fireEvent.click(button());
      await screen.findByRole('button', { name: 'Retry WhatsApp connection' });
      act(() => authService.logout());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('closes the dialog when the sign-in ended meanwhile', async () => {
      authService.bindWhatsApp.mockImplementation(async () => { authService.logout(); throw new StaleSignInError(); });
      renderModal();
      await fill();
      fireEvent.click(button());
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(giveUp).not.toHaveBeenCalled();
    });
  });

  it('drops the notice of an ended sign-in at the next attempt and on the other tab', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(new APIError('no', 401, 401, null, false));
    renderModal();
    const refused = { mode: 'login', noticeKey: 'authSignInAgain' };
    open(refused);
    expect(await screen.findByText(/is over\. Please sign in again/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrongpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/is over\. Please sign in again/)).not.toBeInTheDocument();
    open(refused);
    expect(screen.getByText(/is over\. Please sign in again/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Sign up' }));
    expect(screen.queryByText(/is over\. Please sign in again/)).not.toBeInTheDocument();
    // Any other notice still says why to sign in.
    open({ mode: 'login', noticeKey: 'authRequiredAi' });
    fireEvent.click(screen.getByRole('radio', { name: 'Sign up' }));
    expect(screen.getByText(/AI features need a WAPro account/)).toBeInTheDocument();
  });

  it('explains a deactivated seat when the email and the password are right', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(new APIError('private diagnostic', 403, 'SEAT_DISABLED', null, false));
    const bind = vi.spyOn(authService, 'bindWhatsApp');
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    expect(await screen.findByText(/Your seat has been deactivated/)).toBeInTheDocument();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
    expect(bind).not.toHaveBeenCalled();
  });

  it.each(['success', 'seat refusal', 'retry'])('protects an installed session through seat binding (%s)', async (outcome) => {
    cacheSubscriptionSnapshot({ planCode: 'pro', status: 'trialing' });
    const login = vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '1@c.us' });
    let finish;
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockImplementationOnce(
      (_user, _locale, options) => new Promise((resolve, reject) => {
        finish = () => {
          if (outcome === 'seat refusal') reject({ status: 402, code: 'SEAT_LIMIT_REACHED' });
          else if (outcome === 'retry') reject(new Error('Binding unavailable'));
          else if (options.isCurrent()) resolve({});
          else reject(new Error('Binding was superseded'));
        };
      }),
    ).mockResolvedValue({});
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    const external = vi.spyOn(billingService, 'openExternalUrl').mockImplementation(() => {});
    const signedIn = vi.fn();
    const dismissed = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);
    window.addEventListener('auth:dialog-dismissed', dismissed);
    try {
      renderModal();
      open({ mode: 'login', pendingUpgrade: { planCode: 'pro' } });
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      await waitFor(() => expect(finish).toBeDefined());
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      open({ mode: 'register' });
      expect(dismissed).not.toHaveBeenCalled();
      expect(checkout).not.toHaveBeenCalled();
      await act(async () => finish());
      if (outcome === 'retry') {
        fireEvent.click(await screen.findByRole('button', { name: 'Retry WhatsApp connection' }));
        await waitFor(() => expect(bind).toHaveBeenCalledTimes(2));
        expect(login).toHaveBeenCalledTimes(1);
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(dismissed).toHaveBeenCalledTimes(outcome === 'seat refusal' ? 1 : 0);
      expect(signedIn).toHaveBeenCalledTimes(outcome === 'seat refusal' ? 0 : 1);
      expect(external).toHaveBeenCalledTimes(outcome === 'seat refusal' ? 0 : 1);
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
      window.removeEventListener('auth:dialog-dismissed', dismissed);
    }
  });

  it.each(['Close', 'Escape', 'reopen'])('allows %s while the post-bind subscription request stalls', async (action) => {
    vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    vi.mocked(whatsappService.getCurrentUser).mockResolvedValue({ id: '1@c.us' });
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
    let resolvePlan;
    vi.mocked(billingService.getSubscription).mockImplementationOnce(
      () => new Promise(resolve => { resolvePlan = resolve; }),
    );
    const checkout = vi.spyOn(billingService, 'createCheckoutSession').mockResolvedValue('https://example.test/checkout');
    const signedIn = vi.fn();
    window.addEventListener('auth:dialog-signed-in', signedIn);
    try {
      renderModal();
      open({ mode: 'login', pendingUpgrade: { planCode: 'pro' } });
      fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
      await waitFor(() => expect(resolvePlan).toBeDefined());
      expect(bind).toHaveBeenCalledTimes(1);
      const close = screen.getByRole('button', { name: 'Close' });
      expect(close).toBeEnabled();
      if (action === 'Close') fireEvent.click(close);
      if (action === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
      if (action !== 'reopen') expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      open({ mode: 'register' });
      expect(await screen.findByRole('radiogroup', { name: 'Plan' })).toBeInTheDocument();
      await act(async () => resolvePlan(null));
      expect(screen.getByRole('radiogroup', { name: 'Plan' })).toBeInTheDocument();
      expect(checkout).not.toHaveBeenCalled();
      expect(signedIn).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:dialog-signed-in', signedIn);
    }
  });

  it('focuses a missing password without starting sign-in', async () => {
    const login = vi.spyOn(authService, 'login').mockResolvedValue({});
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(login).not.toHaveBeenCalled();
  });

  it('clears the code when the email changes and the password on close', async () => {
    renderModal();
    open({ mode: 'login' });
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'longpassword' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bob@example.com' } });
    expect(screen.getByLabelText('Verification code')).toHaveValue('');
    fireEvent.keyDown(window, { key: 'Escape' });
    open({ mode: 'register' });
    expect(await screen.findByLabelText('Password')).toHaveValue('');
  });

  it('desktop: asks for the email, then requires the new Google account to match it', async () => {
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    const request = vi.spyOn(googleSignIn, 'requestGoogleCredential')
      .mockResolvedValueOnce({ kind: 'desktopCode', code: 'c1', codeVerifier: 'v1', redirectUri: 'http://127.0.0.1:5000/oauth2/callback' })
      .mockResolvedValueOnce({ kind: 'desktopCode', code: 'c2', codeVerifier: 'v2', redirectUri: 'http://127.0.0.1:5001/oauth2/callback' });
    // WhatsApp is connected, so the seat is bound and sync may start.
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '1@c.us', name: 'Ana', phone: '1' });
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    const exchange = vi.spyOn(authService, 'googleExchange')
      .mockRejectedValueOnce(new APIError('code', 409, 'GOOGLE_EMAIL_CODE_REQUIRED', null, false))
      .mockResolvedValueOnce({});
    const completed = vi.fn();
    window.addEventListener('auth:dialog-signed-in', completed);
    renderModal();
    open({ mode: 'login' });
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    const emailInput = await screen.findByLabelText('Google account email');
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '111222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and continue with Google' }));
    // No email yet: nothing is opened.
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);

    fireEvent.change(emailInput, { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '111222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and continue with Google' }));
    await waitFor(() => expect(exchange).toHaveBeenCalledTimes(2));
    expect(request).toHaveBeenLastCalledWith({ loginHint: 'ana@example.com' });
    expect(exchange).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'c2', codeVerifier: 'v2', emailCode: '111222' }),
      expect.objectContaining({ expectEmail: 'ana@example.com' }),
    );
    await waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
    expect(bind).toHaveBeenCalledTimes(1);
    window.removeEventListener('auth:dialog-signed-in', completed);
  });

  it('announces the finished sign-in once the dialog has closed, even without WhatsApp', async () => {
    vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    const completed = vi.fn();
    window.addEventListener('auth:dialog-signed-in', completed);
    renderModal();
    open({ mode: 'login' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), { timeout: 4000 });
    await waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
    window.removeEventListener('auth:dialog-signed-in', completed);
  });

  it('shows a translated sign-in notice passed by the opener (BulkMessage limit)', async () => {
    renderModal();
    open({ mode: 'register', noticeKey: 'guestBulkLimitDaily', noticeParams: { limit: 3 } });
    expect(await screen.findByText(/you can do 3 bulk sends per day/)).toBeInTheDocument();
  });

  it('shows a plain notice passed by the opener', async () => {
    renderModal();
    open({ mode: 'register', notice: 'Limit reached' });
    expect(await screen.findByText('Limit reached')).toBeInTheDocument();
  });
});
