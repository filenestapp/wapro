import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import Layout from '../../src/components/Layout';
import { EMAIL_VERIFICATION_REQUIRED_EVENT, apiClient } from '../../src/services/apiClient';
import { markEmailVerified } from '../../src/services/billingService';

vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: key => key }) }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('../../src/contexts/ExtensionPermissionContext', () => ({
  useExtensionPermissions: () => ({ hasOperation: () => false }),
}));
vi.mock('../../src/services/authService', () => ({ authService: { isAuthenticated: () => true } }));
vi.mock('../../src/services/apiClient', () => ({
  apiClient: { request: vi.fn(), setNumberText: vi.fn() }, EMAIL_VERIFICATION_REQUIRED_EVENT: 'billing:email-verification-required',
}));
vi.mock('../../src/utils/functions', () => ({ GetTodoBadgeCount: async () => ({}) }));
vi.mock('../../src/utils/common', () => ({ loadVersionInfo: async () => ({}) }));
vi.mock('../../src/components/ui/LanguageSelector', () => ({ InterfaceLanguageSelector: () => null }));
vi.mock('../../src/components/ui/ApiErrorToast', () => ({ default: () => null }));
vi.mock('../../src/components/billing/AuthModal', () => ({ default: () => null }));
vi.mock('../../src/components/billing/UpgradeModal', () => ({ default: () => null }));
vi.mock('../../src/components/billing/AccountEmailModal', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  window.dispatchEvent(new CustomEvent('auth:session-changed'));
  localStorage.clear();
  vi.clearAllMocks();
});

it('offers verification in both sidebar modes after a cold refusal and a failed reload', async () => {
  localStorage.clear();
  apiClient.request.mockRejectedValue(new Error('offline'));
  const first = render(<Layout currentPage="settings" />);
  const retry = () => screen.queryByRole('button', { name: 'accountEmailVerifyCta' });
  expect(retry()).toBeNull();
  await act(async () => {
    window.dispatchEvent(new CustomEvent(EMAIL_VERIFICATION_REQUIRED_EVENT));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(apiClient.request).toHaveBeenCalledTimes(1);
  expect(retry()).not.toBeNull();
  first.unmount();
  await act(async () => {
    render(<Layout currentPage="settings" />);
  });
  fireEvent.click(screen.getByRole('button', { name: 'collapse' }));
  const open = vi.fn();
  window.addEventListener('billing:open-account-email', open, { once: true });
  fireEvent.click(retry());
  expect(open).toHaveBeenCalledTimes(1);
  act(() => markEmailVerified());
  expect(retry()).toBeNull();
});
