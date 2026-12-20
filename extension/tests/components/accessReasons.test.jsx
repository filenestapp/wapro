import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Layout from '../../src/components/Layout';
import { accessReason, reasonCopy } from '../../src/components/billing/accessReason';
import { ALL_NAV_GROUPS } from '../../src/components/navGroups';
import { authService } from '../../src/services/authService';
import { billingService, SUBSCRIPTION_STORAGE_KEY } from '../../src/services/billingService';
import { translations } from '../../src/i18n/translations';
import { defaultExtensionPages } from '../../src/config/extensionPermissions';

vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: key => key }) }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('../../src/utils/functions', () => ({ GetTodoBadgeCount: async () => ({}) }));
vi.mock('../../src/utils/common', () => ({ loadVersionInfo: async () => ({}) }));
vi.mock('../../src/components/ui/LanguageSelector', () => ({ InterfaceLanguageSelector: () => null }));
vi.mock('../../src/components/ui/ApiErrorToast', () => ({ default: () => null }));
vi.mock('../../src/components/billing/AuthModal', () => ({ default: () => null }));
vi.mock('../../src/components/billing/AccountEmailModal', () => ({ default: () => null }));

const free = { tenantId: 1, effectivePlanCode: 'free', status: 'active', pages: defaultExtensionPages };
const trial = {
  ...free, effectivePlanCode: 'pro', status: 'trialing',
  trialEndsAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  pages: { ...free.pages, workflow: true, 'message-forwarding': true },
};
const state = { userAuth: { tenant: { id: 1 } }, isOnline: true };

describe('navigation lock explanations', () => {
  it('uses the plan only when the snapshot and known minimum agree', () => {
    for (const group of ALL_NAV_GROUPS) {
      for (const { id } of group.pages) {
        const reason = accessReason(id, free, true, state, true);
        if (['plugins', 'credentials'].includes(id)) expect(reason).toBe('business');
        else if (['dashboard', 'contacts', 'settings', 'message-templates'].includes(id)) expect(reason).toBe('permissions');
        else expect(reason).toBe('pro');
      }
    }
    expect(accessReason('plugins', trial, true, state, true)).toBe('business');
    expect(accessReason('workflow', trial, true, state, true)).toBe('permissions');
    expect(accessReason('workflow', { ...trial, pages: free.pages }, true, state, true)).toBe('retry');
    expect(accessReason('workflow', { ...free, status: 'expired' }, true, state, true)).toBe('pro');
  });

  it('does not sell access on unknown, stale, cross-workspace or offline data', () => {
    for (const snapshot of [null, {}, { ...free, tenantId: 2 }, { ...free, pages: {} },
      { ...free, entitlementExpiresAt: 1 }, { ...trial, trialEndsAt: '2000-01-01' }]) {
      expect(accessReason('plugins', snapshot, true, state, true)).toBe('retry');
    }
    expect(accessReason('plugins', trial, true, state, false)).toBe('retry');
    expect(accessReason('workflow', trial, false, state, true)).toBe('signIn');
    expect(accessReason('workflow', { emailVerificationRequired: true }, true, state, false)).toBe('verify');
  });

  it('localizes explanations and actions for every panel language', () => {
    for (const lang of ['en', 'zh', 'es', 'pt']) {
      for (const key of [...Object.values(reasonCopy).flat(), 'accessStillLocked', 'accessIntegrations']) {
        expect(translations[lang][key], lang + '/' + key).toBeTruthy();
      }
    }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function setup(snapshot, current = 'settings', permissions = snapshot?.pages || free.pages, signedIn = true) {
  if (snapshot) localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(snapshot));
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(signedIn);
  vi.spyOn(authService, 'getSessionGeneration').mockReturnValue(0);
  vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userAuth: { ...state.userAuth, subscription: snapshot } });
  vi.spyOn(billingService, 'listPlans').mockResolvedValue([]);
  const change = vi.fn();
  const view = pages => <Layout currentPage={current} pagePermissions={pages} onPageChange={change}>
    <button>Protected action</button>
  </Layout>;
  const result = render(view(permissions));
  await act(async () => {});
  return { change, update: pages => result.rerender(view(pages)) };
}

const tab = name => fireEvent.click(screen.getByRole('tab', { name }));

it('shows only Business for integrations, including on an active Pro trial', async () => {
  await setup(trial);
  tab('tabPlugins');
  await waitFor(() => expect(screen.getByText('accessBusiness')).toBeTruthy());
  expect(screen.getByText('billingSelectBusiness')).toBeTruthy();
  expect(screen.queryByText('billingSelectPro')).toBeNull();
  expect(within(screen.getByRole('dialog')).getByText(/billingTrialBadge/)).toBeTruthy();
});

it('opens allowed automation pages and refreshes denied access without checkout', async () => {
  const { change, update } = await setup(trial, 'auto-reply', { ...trial.pages, 'knowledge-base': true, workflow: false });
  tab('tabForwarding');
  expect(change).toHaveBeenCalledWith('message-forwarding');
  tab('tabFlows');
  expect(screen.getByText('accessPermissions')).toBeTruthy();
  expect(billingService.listPlans).not.toHaveBeenCalled();
  const refresh = vi.spyOn(authService, 'getPermissions').mockResolvedValue({});
  await act(async () => { fireEvent.click(screen.getByText('accessRefresh')); });
  expect(refresh).toHaveBeenCalledTimes(1);
  update(trial.pages);
  expect(screen.queryByRole('dialog')).toBeNull();
  tab('tabFlows');
  expect(change).toHaveBeenCalledWith('workflow');
});

it.each([
  [null, false, 'billingAuthSignInTab', 'billing:open-auth'],
  [{ ...free, emailVerificationRequired: true }, true, 'accountEmailVerifyCta', 'billing:open-account-email'],
])('routes a blocked tab to the existing account action', async (snapshot, signedIn, action, type) => {
  await setup(snapshot, 'settings', free.pages, signedIn);
  const listener = vi.fn();
  window.addEventListener(type, listener, { once: true });
  tab('spConnections');
  fireEvent.click(within(screen.getByRole('dialog')).getByText(action));
  expect(listener).toHaveBeenCalledOnce();
  expect(billingService.listPlans).not.toHaveBeenCalled();
});

it('does not mount a denied page reached from a shortcut and keeps quota messages separate', async () => {
  await setup(trial, 'plugins');
  expect(screen.queryByText('Protected action')).toBeNull();
  expect(screen.getByText('accessBusiness')).toBeTruthy();
  for (const [code, title] of [['SEAT_LIMIT_REACHED', 'billingModalTitleSeatLimit'], ['AI_QUOTA_EXCEEDED', 'billingModalTitleQuotaExceeded']]) {
    await act(async () => { window.dispatchEvent(new CustomEvent('billing:paywall-required', { detail: { code, feature: 'plugins' } })); });
    expect(screen.getByText(title)).toBeTruthy();
  }
});
