import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GuestQuotaPause from '../../../src/pages/BulkMessage/components/GuestQuotaPause';
import { authService } from '../../../src/services/authService';
import { guestBulkLimit, localDayKey } from '../../../src/services/guestBulkLimit';
import { cacheSubscriptionSnapshot } from '../../../src/services/billingService';
import { openBulkLimitPrompt } from '../../../src/services/guestBulkGate';
import en from '../../../src/i18n/locales/en/billing';
import es from '../../../src/i18n/locales/es/billing';
import pt from '../../../src/i18n/locales/pt/billing';
import zh from '../../../src/i18n/locales/zh/billing';

const translate = (strings) => (key, params = {}) =>
  strings[key]?.replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
const campaign = (count) => ({ contactIds: Array.from({ length: count }, (_, i) => `synthetic-${i}`) });
const useDailyAllowance = () => {
  for (let i = 0; i < 3; i += 1) guestBulkLimit.record();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 21, 23, 59, 59));
  localStorage.clear();
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

it.each([['en', en], ['es', es], ['pt', pt], ['zh', zh]])(
  'shows the recipient cap and a specific sign-in prompt in %s',
  (_, strings) => {
    useDailyAllowance();
    const prompt = vi.fn();
    window.addEventListener('billing:open-auth', prompt);
    try {
      render(<GuestQuotaPause campaign={campaign(11)} t={translate(strings)} />);
      expect(screen.getByRole('status')).toHaveTextContent(translate(strings)('guestBulkPausedRecipients', { count: 11, limit: 10, freeLimit: 20 }));
      expect(screen.getByRole('status').textContent).toMatch(/11.*10/);
      fireEvent.click(screen.getByRole('button'));
      expect(prompt.mock.calls[0][0].detail).toMatchObject({
        noticeKey: 'guestBulkLimitRecipients', noticeParams: { count: 11, limit: 10 },
      });
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByRole('button')).toBeInTheDocument();
    } finally {
      window.removeEventListener('billing:open-auth', prompt);
    }
  },
);

it('refreshes the daily quota at midnight without consuming a slot or reopening sign-in', () => {
  useDailyAllowance();
  const record = vi.spyOn(guestBulkLimit, 'record');
  render(<GuestQuotaPause campaign={campaign(10)} t={translate(en)} />);
  expect(screen.getByRole('status')).toHaveTextContent('You used all 3 guest bulk sends today.');
  expect(screen.getByRole('button')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByRole('status')).toHaveTextContent(en.guestBulkPausedResume);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(record).not.toHaveBeenCalled();
  expect(guestBulkLimit.check(10).sendsRemaining).toBe(3);
});

it('refreshes on same-panel admission and sign-in, and honors a same-day charge', () => {
  const { rerender } = render(<GuestQuotaPause campaign={campaign(10)} t={translate(en)} />);
  act(useDailyAllowance);
  expect(screen.getByRole('button')).toBeInTheDocument();
  rerender(<GuestQuotaPause campaign={{ ...campaign(10), guestChargedOn: localDayKey() }} t={translate(en)} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(<GuestQuotaPause campaign={campaign(11)} t={translate(en)} />);
  expect(screen.getByRole('button')).toBeInTheDocument();
  act(() => {
    vi.mocked(authService.isAuthenticated).mockReturnValue(true);
    vi.spyOn(authService, 'getState').mockReturnValue({ userAuth: { tenant: { id: 7 } } });
    localStorage.setItem('wapro-subscription-snapshot', JSON.stringify({ tenantId: 7, features: { bulk_campaigns: true } }));
    window.dispatchEvent(new Event('auth:session-changed'));
  });
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(en.guestBulkPausedResume);
});

it.each([['en', en], ['es', es], ['pt', pt], ['zh', zh]])('offers the plans to a signed-in Free workspace in %s', (_, strings) => {
  vi.mocked(authService.isAuthenticated).mockReturnValue(true);
  const plans = vi.fn();
  window.addEventListener('billing:open-upgrade', plans);
  try {
    const { rerender } = render(<GuestQuotaPause campaign={campaign(20)} t={translate(strings)} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<GuestQuotaPause campaign={campaign(21)} t={translate(strings)} />);
    expect(screen.getByRole('status').textContent).toMatch(/21.*20/);
    fireEvent.click(screen.getByRole('button', { name: strings.accessCompare }));
    expect(plans.mock.calls[0][0].detail).toMatchObject({ noticeKey: 'freeBulkLimitRecipients', noticeParams: { count: 21, limit: 20 } });
    for (const key of ['freeBulkLimitRecipients', 'freeBulkLimitDaily', 'freeBulkPausedDaily']) expect(strings[key]).toContain('{limit}');
  } finally {
    window.removeEventListener('billing:open-upgrade', plans);
  }
});

it.each([['en', en], ['es', es], ['pt', pt], ['zh', zh]])(
  'names the limit of a seat over the plan and offers no plan in %s',
  (_, strings) => {
    authService.isAuthenticated.mockReturnValue(true);
    cacheSubscriptionSnapshot({ tenantId: 1, planCode: 'business', effectivePlanCode: 'free', features: {}, pages: {}, seatOverLimit: true });
    render(<GuestQuotaPause campaign={campaign(21)} t={translate(strings)} />);
    expect(screen.getByRole('status')).toHaveTextContent(translate(strings)('seatBulkPausedRecipients', { count: 21, limit: 20 }));
    expect(screen.queryByRole('button')).toBeNull();
    const prompt = vi.fn();
    window.addEventListener('billing:open-upgrade', prompt, { once: true });
    openBulkLimitPrompt('free', 'recipients', 21);
    expect(prompt.mock.calls[0][0].detail).toMatchObject({ noticeKey: 'seatBulkLimitRecipients', noticeParams: { count: 21, limit: 20 } });
    for (const key of ['seatBulkLimitRecipients', 'seatBulkLimitDaily', 'seatBulkPausedRecipients', 'seatBulkPausedDaily']) {
      expect(strings[key], key).toBeTruthy();
      expect(strings[key], key).not.toMatch(/Pro\b|upgrade|mejora|升级/i);
    }
  },
);
