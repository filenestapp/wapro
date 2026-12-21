import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import AuthModal from '../../src/components/billing/AuthModal';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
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

  it('registers with a code sent to the email', async () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({ sent: true, expiresInSeconds: 600, resendAfterSeconds: 60 });
    const register = vi.spyOn(authService, 'register').mockResolvedValue({});
    renderModal();
    open({ mode: 'register' });

    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: ' ana@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ email: 'ana@example.com', purpose: 'register', locale: 'en' }));
    expect(await screen.findByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123 456' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace & Start Trial' }));
    await waitFor(() => expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ana@example.com', code: '123456', locale: 'en' }),
      expect.objectContaining({ isCurrent: expect.any(Function) }),
    ));
  });

  it('shows a wrong code on the code field', async () => {
    vi.spyOn(authService, 'register').mockRejectedValue(new APIError('bad', 400, 'INVALID_CODE', null, false));
    renderModal();
    open({ mode: 'register' });
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '000000' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace & Start Trial' }));
    const input = screen.getByLabelText('Verification code');
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toBe('The verification code is incorrect.');
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '111222' } });
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('focuses the email field when sending a code requires an address', () => {
    const send = vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({});
    renderModal();
    open({ mode: 'register' });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    const email = screen.getByLabelText('Work Email');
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
    fireEvent.change(screen.getByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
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
    expect(await screen.findByRole('status')).toHaveTextContent('Your password was reset.');
    expect(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' })).toBeInTheDocument();
  });

  it.each([
    ['register', 'googleExchange', { kind: 'desktopCode', code: 'c', codeVerifier: 'v', redirectUri: 'http://localhost:12345/callback' }],
    ['login', 'googleSignIn', { kind: 'idToken', idToken: 'test-token' }],
  ])('shows a Google-specific error after a server failure in %s mode', async (mode, method, credential) => {
    vi.spyOn(googleSignIn, 'isGoogleSignInAvailable').mockReturnValue(true);
    vi.spyOn(googleSignIn, 'requestGoogleCredential').mockResolvedValue(credential);
    const request = vi.spyOn(authService, method).mockRejectedValue(new APIError('private diagnostic', 500, 500, null, false));
    renderModal();
    open({ mode });
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText('Google sign-in failed. Please try again.')).toBeInTheDocument();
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
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    await waitFor(() => expect(options).toBeDefined());
    expect(options.isCurrent()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(options.isCurrent()).toBe(false);
    await act(async () => finish({}));
    expect(bind).not.toHaveBeenCalled();
  });

  it.each(['success', 'seat refusal', 'retry'])('protects an installed session through seat binding (%s)', async (outcome) => {
    const login = vi.spyOn(authService, 'login').mockResolvedValue({});
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: '1@c.us' });
    let finish;
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockImplementationOnce(
      (_user, _locale, options) => new Promise((resolve, reject) => {
        finish = () => {
          if (outcome === 'seat refusal') reject({ code: 'SEAT_LIMIT_REACHED' });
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
      fireEvent.change(screen.getByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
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
      fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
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
      expect(await screen.findByLabelText('Verification code')).toBeInTheDocument();
      await act(async () => resolvePlan(null));
      expect(screen.getByLabelText('Verification code')).toBeInTheDocument();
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
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }));
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(login).not.toHaveBeenCalled();
  });

  it('clears the code when the email changes and the password on close', async () => {
    renderModal();
    open({ mode: 'register' });
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longpassword' } });
    fireEvent.change(screen.getByLabelText('Work Email'), { target: { value: 'bob@example.com' } });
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
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'ana@example.com' } });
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
