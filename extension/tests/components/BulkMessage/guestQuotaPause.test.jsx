import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GuestQuotaPause from '../../../src/pages/BulkMessage/components/GuestQuotaPause';
import { authService } from '../../../src/services/authService';
import { guestBulkLimit, localDayKey } from '../../../src/services/guestBulkLimit';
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
      expect(screen.getByRole('status')).toHaveTextContent(translate(strings)('guestBulkPausedRecipients', { count: 11, limit: 10 }));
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
    window.dispatchEvent(new Event('auth:session-changed'));
  });
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(en.guestBulkPausedResume);
});
