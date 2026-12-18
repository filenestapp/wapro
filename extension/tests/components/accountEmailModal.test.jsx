import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import AccountEmailModal from '../../src/components/billing/AccountEmailModal';
import { authService } from '../../src/services/authService';
import { billingService } from '../../src/services/billingService';
import { APIError } from '../../src/services/apiClient';

const renderModal = () => render(
  <TranslationProvider>
    <AccountEmailModal />
  </TranslationProvider>,
);

const fire = (type) => act(() => {
  window.dispatchEvent(new CustomEvent(type));
});

describe('AccountEmailModal (contract §4.1 item 10)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
    vi.spyOn(authService, 'getPermissions').mockResolvedValue({});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('verifies the existing account email with a code', async () => {
    vi.spyOn(authService, 'getAccountEmailStatus').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: false, verificationRequired: true });
    const send = vi.spyOn(authService, 'sendAccountVerificationCode').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: false, verificationRequired: true });
    const confirm = vi.spyOn(authService, 'confirmAccountVerification').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: true, verificationRequired: true });
    renderModal();
    fire('billing:open-account-email');

    expect(await screen.findByText(/a\*\*\*@example\.com/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify email' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('en'));
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('123456'));
    expect(await screen.findByRole('status')).toHaveTextContent('is verified');
    expect(billingService.getSubscription).toHaveBeenCalled();
  });

  it('binds an email when the workspace has none', async () => {
    vi.spyOn(authService, 'getAccountEmailStatus').mockRejectedValue(new APIError('none', 409, 'NO_ACCOUNT_EMAIL', null, false));
    const send = vi.spyOn(authService, 'sendAttachEmailCode').mockResolvedValue(undefined);
    const confirm = vi.spyOn(authService, 'confirmAttachEmail').mockResolvedValue({ emailHint: 'b***@example.com', emailVerified: true, verificationRequired: false });
    renderModal();
    fire('billing:open-account-email');

    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: ' Boss@Example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('Boss@Example.com', 'en'));
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '654321' } });

    // Changing the address after the code was sent needs a new code.
    fireEvent.change(screen.getByLabelText('Work Email'), { target: { value: 'other@example.com' } });
    expect(screen.getByRole('button', { name: 'Add and verify email' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Work Email'), { target: { value: 'boss@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add and verify email' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('boss@example.com', '654321'));
    expect(await screen.findByRole('status')).toHaveTextContent('b***@example.com');
  });

  it('explains refusals without showing server text', async () => {
    vi.spyOn(authService, 'getAccountEmailStatus').mockRejectedValue(new APIError('none', 409, 'NO_ACCOUNT_EMAIL', null, false));
    vi.spyOn(authService, 'sendAttachEmailCode').mockRejectedValue(new APIError('server text', 403, 'ATTACH_REQUIRES_ADMIN', null, false));
    renderModal();
    fire('billing:open-account-email');
    fireEvent.change(await screen.findByLabelText('Work Email'), { target: { value: 'boss@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ask your workspace admin');
  });

  it('opens on a refusal and keeps the user\'s progress when more refusals arrive', async () => {
    vi.spyOn(authService, 'getAccountEmailStatus').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: false, verificationRequired: true });
    const confirm = vi.spyOn(authService, 'confirmAccountVerification').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: true, verificationRequired: true });
    renderModal();
    fire('billing:email-verification-required');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await screen.findByText(/a\*\*\*@example\.com/);
    // A code sent earlier still works: confirming does not need a send in this dialog.
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '112233' } });
    fire('billing:email-verification-required');
    expect(screen.getByLabelText('Verification code')).toHaveValue('112233');
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('112233'));
    expect(await screen.findByRole('status')).toHaveTextContent('is verified');
  });

  it('closes when the session changes', async () => {
    vi.spyOn(authService, 'getAccountEmailStatus').mockResolvedValue({ emailHint: 'a***@example.com', emailVerified: false, verificationRequired: true });
    renderModal();
    fire('billing:open-account-email');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fire('auth:session-changed');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('stays closed for signed-out users', async () => {
    authService.isAuthenticated.mockReturnValue(false);
    const status = vi.spyOn(authService, 'getAccountEmailStatus');
    renderModal();
    fire('billing:open-account-email');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(status).not.toHaveBeenCalled();
  });
});
