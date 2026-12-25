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
const paid = { ...trial, status: 'active', trialEndsAt: null };
const business = {
  ...paid, effectivePlanCode: 'business',
  pages: { ...paid.pages, credentials: true, plugins: true },
  features: { plugins_webhooks: true },
};
const state = { userAuth: { tenant: { id: 1 } }, isOnline: true };

describe('navigation lock explanations', () => {
  it('uses the plan only when the snapshot and known minimum agree', () => {
    for (const group of ALL_NAV_GROUPS) {
      for (const { id } of group.pages) {
        const reason = accessReason(id, free, true, state, true);
        if (['plugins', 'credentials'].includes(id)) expect(reason).toBe('business');
        else if (['dashboard', 'contacts', 'groups', 'settings', 'message-templates'].includes(id)) expect(reason).toBe('permissions');
        else if (['workflow', 'message-forwarding'].includes(id)) expect(reason).toBe('compare');
        else expect(reason).toBe('pro');
      }
    }
    expect(accessReason('plugins', trial, true, state, true)).toBe('business');
    expect(accessReason('workflow', trial, true, state, true)).toBe('permissions');
    expect(accessReason('workflow', { ...trial, pages: free.pages }, true, state, true)).toBe('retry');
    expect(accessReason('workflow', { ...free, status: 'expired' }, true, state, true)).toBe('compare');
  });

  it('sends a seat over the plan to the owner, not to the plans', () => {
    const over = { ...free, planCode: 'business', seatOverLimit: true };
    for (const id of ['plugins', 'workflow', 'bulk-message']) {
      expect(accessReason(id, { ...over, pages: { ...free.pages, 'bulk-message': false } }, true, state, true)).toBe('seat');
    }
    expect(accessReason('settings', over, true, state, true)).toBe('permissions');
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

const upgrade = feature => act(async () => {
  window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail: { code: 'UPGRADE_REQUIRED', feature, pageOnly: true } }));
});
const place = name => screen.queryByRole('button', { name });

it('shows only Business for integrations, including on an active Pro trial', async () => {
  await setup(trial);
  await upgrade('plugins');
  await waitFor(() => expect(screen.getByText('accessBusiness')).toBeTruthy());
  expect(screen.getByText('upgradePay')).toBeTruthy();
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

it('rereads the plan and the permissions of a seat over the plan, without a checkout', async () => {
  await setup({ ...free, planCode: 'business', seatOverLimit: true }, 'auto-reply');
  tab('tabFlows');
  expect(within(screen.getByRole('dialog')).getByText('accessSeatOverLimit')).toBeTruthy();
  const plan = vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
  const permissions = vi.spyOn(authService, 'getPermissions').mockResolvedValue({});
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByText('accessRefresh')); });
  expect(plan).toHaveBeenCalledOnce();
  expect(permissions).toHaveBeenCalledOnce();
  expect(billingService.listPlans).not.toHaveBeenCalled();
});

it.each([
  [{ code: 'UPGRADE_REQUIRED', feature: 'cloud_sync' }, 'billingModalTitleSeatLimit', 'accessSeatOverLimit'],
  [{ code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50 }, 'billingCreditsLabel', 'billingSharedCreditsLow'],
  [{ noticeKey: 'seatBulkLimitDaily' }, 'billingModalTitleSeatLimit', 'seatBulkLimitDaily'],
  [{ planCode: 'business' }, 'billingModalTitleSeatLimit', 'accessSeatOverLimit'],
])('offers no plan to a seat over the plan (%o)', async (detail, title, text) => {
  await setup({ ...free, planCode: 'business', seatOverLimit: true });
  expect(place('billingUpgradeCta')).toBeNull();
  expect(place('billingManageCta')).toBeNull();
  await act(async () => { window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail })); });
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(title)).toBeTruthy();
  expect(dialog.getByText(text)).toBeTruthy();
  expect(dialog.queryByText(/billingSelect|upgrade|accessCompare/i)).toBeNull();
  if (detail.code === 'AI_QUOTA_EXCEEDED') {
    expect(dialog.queryByText(/accessSeatOverLimit|accessRefresh/)).toBeNull();
    for (const lang of ['en', 'zh', 'es', 'pt']) expect(translations[lang].billingSharedCreditsLow, lang).toBeTruthy();
  }
  expect(billingService.listPlans).not.toHaveBeenCalled();
  // The owner added a seat: nothing is left to explain, and no plans take its place.
  await act(async () => {
    window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail: { ...business, planCode: 'business' } }));
  });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([
  [null, false, 'billingAuthSignInTab', 'billing:open-auth'],
  [{ ...free, emailVerificationRequired: true }, true, 'accountEmailVerifyCta', 'billing:open-account-email'],
])('routes a blocked tab to the existing account action', async (snapshot, signedIn, action, type) => {
  await setup(snapshot, 'auto-reply', free.pages, signedIn);
  const listener = vi.fn();
  window.addEventListener(type, listener, { once: true });
  tab('tabFlows');
  fireEvent.click(within(screen.getByRole('dialog')).getByText(action));
  expect(listener).toHaveBeenCalledOnce();
  expect(billingService.listPlans).not.toHaveBeenCalled();
});

it('does not mount a denied page reached from a shortcut and keeps quota messages separate', async () => {
  const { change } = await setup(trial, 'plugins');
  expect(change).toHaveBeenCalledWith('dashboard');
  expect(screen.queryByText('Protected action')).toBeNull();
  expect(screen.getByText('accessBusiness')).toBeTruthy();
  for (const [code, title] of [['SEAT_LIMIT_REACHED', 'billingModalTitleSeatLimit'], ['AI_QUOTA_EXCEEDED', 'billingModalTitleQuotaExceeded']]) {
    await act(async () => { window.dispatchEvent(new CustomEvent('billing:paywall-required', { detail: { code, feature: 'plugins' } })); });
    expect(screen.getByText(title)).toBeTruthy();
  }
});

it('does not advertise a new trial or promise a tier for an expired automation subscription', async () => {
  await setup({ ...free, planCode: 'pro', status: 'trialing', trialEndsAt: '2020-01-01' }, 'auto-reply');
  tab('tabFlows');
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('accessAutomation')).toBeTruthy();
  expect(dialog.getByText(/accountCenterExpired/)).toBeTruthy();
  expect(dialog.queryByText(/billingTrialOffer|billingTrialBadge|accessPro/)).toBeNull();
  expect(dialog.getByText('billingProSummary')).toBeTruthy();
  await act(async () => {});
});

it('offers only Business for a paid Pro member without integrations', async () => {
  await setup(paid);
  await upgrade('credentials');
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('accessBusiness')).toBeTruthy();
  expect(dialog.getByText('upgradePay')).toBeTruthy();
  expect(dialog.queryByText('billingSelectPro')).toBeNull();
  expect(dialog.queryByText(/billingTrialBadge/)).toBeNull();
  await act(async () => {});
});

it('distinguishes missing Business data from a restricted Business role', async () => {
  expect(accessReason('plugins', { ...business, pages: free.pages }, true, state, true)).toBe('retry');
  expect(accessReason('plugins_webhooks', business, true, state, true)).toBe('permissions');
  const { update, change } = await setup(business, 'credentials', { ...business.pages, plugins: false });
  tab('tabPlugins');
  expect(screen.getByText('accessPermissions')).toBeTruthy();
  expect(billingService.listPlans).not.toHaveBeenCalled();
  update(business.pages);
  tab('tabPlugins');
  expect(change).toHaveBeenCalledWith('plugins');
});

it('uses distinct group and page titles for contacts', async () => {
  const [id, group, tabKey, sibling] = ['contacts', 'navContacts', 'tabPeople', 'call-logs'];
  const denied = { ...free.pages, [id]: false, [sibling]: false };
  const { update } = await setup(free, id, denied);
  fireEvent.click(screen.getByRole('button', { name: group }));
  expect(screen.getByRole('dialog', { name: group })).toBeTruthy();
  update({ ...denied, [sibling]: true });
  expect(screen.queryByRole('dialog')).toBeNull();
  tab(tabKey);
  expect(screen.getByRole('dialog', { name: tabKey })).toBeTruthy();
});

it('announces only the outcome of a failed retry, not the entire lock section', async () => {
  await setup(business, 'plugins', { ...business.pages, plugins: false });
  expect(screen.queryByRole('status')).toBeNull();
  vi.spyOn(authService, 'getPermissions').mockRejectedValue(new Error('offline'));
  await act(async () => { fireEvent.click(screen.getByText('accessRefresh')); });
  expect(screen.getByRole('status').textContent).toBe('accessStillLocked');
  expect(screen.getByRole('status').querySelector('button')).toBeNull();
});

describe('the Workspace menu', () => {
  it('holds connections and plugins on Business, after the other places', async () => {
    const { change } = await setup(business);
    expect(screen.queryByRole('tab')).toBeNull();
    const items = within(screen.getByRole('list')).getAllByRole('button');
    expect(items.at(-1)).toBe(place('navWorkspace'));
    fireEvent.click(place('navWorkspace'));
    expect(change).toHaveBeenCalledWith('credentials');
  });

  it('shows both tabs, and stays open for a role that allows neither', async () => {
    const { change } = await setup(business, 'plugins', { ...business.pages, credentials: false, plugins: false });
    expect(screen.getAllByRole('tab').map(item => item.textContent)).toEqual(['spConnections', 'tabPlugins']);
    expect(place('navWorkspace').getAttribute('aria-description')).toBe('accessPermissions');
    expect(screen.queryByText('Protected action')).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it.each([
    ['free', free, true],
    ['trial', trial, true],
    ['paid Pro', paid, true],
    ['unverified Business', { ...business, emailVerificationRequired: true }, true],
    ['signed-out', null, false],
  ])('is not there for a %s account, and an open page goes to Today', async (_, snapshot, signedIn) => {
    const { change } = await setup(snapshot, 'plugins', free.pages, signedIn);
    expect(place('navWorkspace')).toBeNull();
    expect(change.mock.calls).toEqual([['dashboard']]);
  });

  it('appears after an upgrade and goes away with the plan', async () => {
    const { change } = await setup(paid, 'credentials', business.pages);
    change.mockClear();
    const plan = detail => act(async () => {
      window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail }));
    });
    await plan(business);
    expect(place('navWorkspace')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    await plan(paid);
    expect(place('navWorkspace')).toBeNull();
    expect(change).toHaveBeenCalledWith('dashboard');
  });

  it('keeps an open page while the plan is unknown', async () => {
    const { change } = await setup(business, 'credentials');
    await act(async () => { window.dispatchEvent(new CustomEvent('billing:subscription-updated')); });
    expect(screen.getByText('Protected action')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
  });

  it('keeps an open page offline after the offline access has run out', async () => {
    const { change } = await setup(business, 'credentials');
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    expect(place('navWorkspace')).toBeNull();
    expect(screen.getByText('Protected action')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
  });

  it.each([
    ['in the page', () => screen.getByText('Protected action'), 'navToday'],
    ['on a tab', () => screen.getByRole('tab', { name: 'tabPlugins' }), 'navToday'],
    ['elsewhere', () => place('navSettings'), 'navSettings'],
  ])('leaves with the focus %s', async (_, from, to) => {
    const { change } = await setup(business, 'credentials');
    from().focus();
    await act(async () => {
      window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail: paid }));
    });
    expect(change).toHaveBeenCalledWith('dashboard');
    expect(document.activeElement).toBe(place(to));
  });

  it.each([
    [true, 'goes to Today'],
    [false, 'is not taken from WhatsApp Web'],
  ])('with the panel focused: %s, the focus %s when the page is gone with the plan', async (panelFocused, _) => {
    const { change, update } = await setup(business, 'credentials');
    screen.getByText('Protected action').focus();
    vi.spyOn(document, 'hasFocus').mockReturnValue(panelFocused);
    act(() => {
      window.dispatchEvent(new CustomEvent('billing:subscription-updated', { detail: paid }));
      update(paid.pages);
    });
    expect(screen.queryByText('Protected action')).toBeNull();
    expect(change).toHaveBeenCalledWith('dashboard');
    expect(document.activeElement).toBe(panelFocused ? place('navToday') : document.body);
  });

  it('has a name in every panel language', () => {
    expect(['en', 'zh', 'es', 'pt'].map(lang => translations[lang].navWorkspace))
      .toEqual(['Workspace', '工作空间', 'Espacio de trabajo', 'Espaço de trabalho']);
    expect(JSON.stringify(translations.zh)).not.toContain('工作区');
  });
});
