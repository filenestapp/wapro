import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUEST_BULK_STORAGE_KEY,
  GUEST_MAX_RECIPIENTS,
  GUEST_MAX_SENDS_PER_DAY,
  guestBulkLimit,
  localDayKey,
  withGuestBulkAllowance,
} from '../../src/services/guestBulkLimit';
import { admitGuestDispatch, allowGuestRecipients } from '../../src/services/guestBulkGate';

const at = (iso: string) => new Date(iso);

describe('guestBulkLimit', () => {
  beforeEach(() => localStorage.clear());

  it('allows up to 10 recipients and blocks 11', () => {
    expect(GUEST_MAX_RECIPIENTS).toBe(10);
    expect(guestBulkLimit.check(10).allowed).toBe(true);
    expect(guestBulkLimit.check(11)).toMatchObject({ allowed: false, reason: 'recipients' });
  });

  it('allows 3 sends per local day and blocks the 4th', () => {
    expect(GUEST_MAX_SENDS_PER_DAY).toBe(3);
    const day = new Date(2026, 11, 18, 9, 0, 0);
    for (let i = 0; i < 3; i += 1) {
      expect(guestBulkLimit.check(1, day).allowed).toBe(true);
      guestBulkLimit.record(day);
    }
    expect(guestBulkLimit.check(1, day)).toMatchObject({ allowed: false, reason: 'daily-sends', sendsToday: 3, sendsRemaining: 0 });
  });

  it('resets at local midnight, not UTC midnight', () => {
    const lateEvening = new Date(2026, 11, 18, 23, 59, 0);
    const nextMorning = new Date(2026, 11, 19, 0, 1, 0);
    for (let i = 0; i < 3; i += 1) guestBulkLimit.record(lateEvening);
    expect(guestBulkLimit.check(1, lateEvening).allowed).toBe(false);
    expect(guestBulkLimit.check(1, nextMorning)).toMatchObject({ allowed: true, sendsToday: 0, sendsRemaining: 3 });
    expect(localDayKey(lateEvening)).toBe('2026-12-18');
    expect(localDayKey(nextMorning)).toBe('2026-12-19');
  });

  it('counts the recipient limit before the daily limit', () => {
    const day = new Date(2026, 11, 18, 12);
    for (let i = 0; i < 3; i += 1) guestBulkLimit.record(day);
    expect(guestBulkLimit.check(20, day).reason).toBe('recipients');
  });

  it('treats corrupt or foreign storage as no sends today', () => {
    localStorage.setItem(GUEST_BULK_STORAGE_KEY, '{not json');
    expect(guestBulkLimit.check(1).sendsToday).toBe(0);
    localStorage.setItem(GUEST_BULK_STORAGE_KEY, JSON.stringify({ day: localDayKey(), count: -4 }));
    expect(guestBulkLimit.check(1).sendsToday).toBe(0);
  });

  it('reset clears the count (sign-in)', () => {
    guestBulkLimit.record();
    guestBulkLimit.reset();
    expect(localStorage.getItem(GUEST_BULK_STORAGE_KEY)).toBeNull();
  });
});

describe('guest send gate', () => {
  let opened: CustomEvent[] = [];
  const onOpen = (event: Event) => opened.push(event as CustomEvent);

  beforeEach(() => {
    localStorage.clear();
    opened = [];
    window.addEventListener('billing:open-auth', onOpen);
  });
  afterEach(() => {
    window.removeEventListener('billing:open-auth', onOpen);
    vi.restoreAllMocks();
  });

  it('never limits a signed-in user and never counts their sends', () => {
    expect(admitGuestDispatch({ isAuthenticated: true, recipientCount: 500 })).toEqual({ allowed: true, charged: false });
    expect(allowGuestRecipients({ isAuthenticated: true, recipientCount: 500 })).toBe(true);
    expect(localStorage.getItem(GUEST_BULK_STORAGE_KEY)).toBeNull();
    expect(opened).toHaveLength(0);
  });

  it('opens the sign-in prompt with the recipient reason', () => {
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 11 }).allowed).toBe(false);
    expect(allowGuestRecipients({ isAuthenticated: false, recipientCount: 11 })).toBe(false);
    expect(opened).toHaveLength(2);
    expect(opened[0].detail).toEqual({ mode: 'register', noticeKey: 'guestBulkLimitRecipients', noticeParams: { limit: 10, count: 11 } });
    expect(localStorage.getItem(GUEST_BULK_STORAGE_KEY)).toBeNull();
  });

  it('charges each admitted dispatch and refuses the fourth today', () => {
    const now = at('2026-12-18T10:00:00');
    for (let i = 0; i < 3; i += 1) {
      expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 5, now })).toEqual({ allowed: true, charged: true, chargedOn: '2026-12-18' });
    }
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 5, now }).allowed).toBe(false);
    expect(opened[0].detail.noticeKey).toBe('guestBulkLimitDaily');
  });

  it('resumes an already charged guest campaign without charging again', () => {
    const now = at('2026-12-18T10:00:00');
    for (let i = 0; i < 3; i += 1) admitGuestDispatch({ isAuthenticated: false, recipientCount: 5, now });
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 5, chargedOn: '2026-12-18', now })).toEqual({ allowed: true, charged: false });
    // A resumed campaign still cannot exceed the recipient limit.
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 50, chargedOn: '2026-12-18', now }).allowed).toBe(false);
    // Charged yesterday: resuming today counts against today's allowance (already used up here).
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 5, chargedOn: '2026-12-17', now }).allowed).toBe(false);
  });

  it('refuses (fails closed) when the count cannot be saved', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(admitGuestDispatch({ isAuthenticated: false, recipientCount: 5 }).allowed).toBe(false);
  });

  it('gives guests the BulkMessage page and send permission', () => {
    const perms = withGuestBulkAllowance({ pages: { 'bulk-message': false, workflow: false }, operations: { 'bulk-message:send': false } });
    expect(perms.pages['bulk-message']).toBe(true);
    expect(perms.pages.workflow).toBe(false);
    expect(perms.operations['bulk-message:send']).toBe(true);
  });
});
