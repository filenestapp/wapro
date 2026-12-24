import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FREE_BULK_STORAGE_KEY,
  FREE_MAX_RECIPIENTS,
  FREE_MAX_SENDS_PER_DAY,
  freeBulkLimit,
  GUEST_BULK_STORAGE_KEY,
  GUEST_MAX_RECIPIENTS,
  GUEST_MAX_SENDS_PER_DAY,
  guestBulkLimit,
  localDayKey,
  withGuestBulkAllowance,
} from '../../src/services/guestBulkLimit';
import { admitBulkDispatch, allowBulkRecipients } from '../../src/services/guestBulkGate';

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

  it('never limits a plan with bulk campaigns and never counts its sends', () => {
    expect(admitBulkDispatch({ tier: null, recipientCount: 500 })).toEqual({ allowed: true, charged: false });
    expect(allowBulkRecipients({ tier: null, recipientCount: 500 })).toBe(true);
    expect(localStorage.getItem(GUEST_BULK_STORAGE_KEY)).toBeNull();
    expect(opened).toHaveLength(0);
  });

  it('opens the sign-in prompt with the recipient reason', () => {
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 11 }).allowed).toBe(false);
    expect(allowBulkRecipients({ tier: 'guest', recipientCount: 11 })).toBe(false);
    expect(opened).toHaveLength(2);
    expect(opened[0].detail).toEqual({ mode: 'register', noticeKey: 'guestBulkLimitRecipients', noticeParams: { limit: 10, count: 11, freeLimit: 20 } });
    expect(localStorage.getItem(GUEST_BULK_STORAGE_KEY)).toBeNull();
  });

  it('charges each admitted dispatch and refuses the fourth today', () => {
    const now = at('2026-12-18T10:00:00');
    for (let i = 0; i < 3; i += 1) {
      expect(admitBulkDispatch({ tier: 'guest', recipientCount: 5, now })).toEqual({ allowed: true, charged: true, chargedOn: '2026-12-18' });
    }
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 5, now }).allowed).toBe(false);
    expect(opened[0].detail.noticeKey).toBe('guestBulkLimitDaily');
  });

  it('resumes an already charged guest campaign without charging again', () => {
    const now = at('2026-12-18T10:00:00');
    for (let i = 0; i < 3; i += 1) admitBulkDispatch({ tier: 'guest', recipientCount: 5, now });
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 5, chargedOn: '2026-12-18', now })).toEqual({ allowed: true, charged: false });
    // A resumed campaign still cannot exceed the recipient limit.
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 50, chargedOn: '2026-12-18', now }).allowed).toBe(false);
    // Charged yesterday: resuming today counts against today's allowance (already used up here).
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 5, chargedOn: '2026-12-17', now }).allowed).toBe(false);
  });

  it('refuses (fails closed) when the count cannot be saved', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(admitBulkDispatch({ tier: 'guest', recipientCount: 5 }).allowed).toBe(false);
  });

  it('gives guests the BulkMessage page and send permission', () => {
    const perms = withGuestBulkAllowance({ pages: { 'bulk-message': false, workflow: false }, operations: { 'bulk-message:send': false } });
    expect(perms.pages['bulk-message']).toBe(true);
    expect(perms.pages.workflow).toBe(false);
    expect(perms.operations['bulk-message:send']).toBe(true);
  });
});

describe('signed-in Free send gate', () => {
  let upgrades: CustomEvent[] = [];
  let signIns = 0;
  const onUpgrade = (event: Event) => upgrades.push(event as CustomEvent);
  const onSignIn = () => { signIns += 1; };
  const now = new Date(2026, 11, 24, 10);
  const admitFree = (recipientCount: number, extra = {}) => admitBulkDispatch({ tier: 'free', recipientCount, now, ...extra });

  beforeEach(() => {
    localStorage.clear();
    upgrades = [];
    signIns = 0;
    window.addEventListener('billing:open-upgrade', onUpgrade);
    window.addEventListener('billing:open-auth', onSignIn);
  });
  afterEach(() => {
    window.removeEventListener('billing:open-upgrade', onUpgrade);
    window.removeEventListener('billing:open-auth', onSignIn);
  });

  it('allows 20 recipients and 3 sends a day, then offers the upgrade', () => {
    expect([FREE_MAX_RECIPIENTS, FREE_MAX_SENDS_PER_DAY]).toEqual([20, 3]);
    expect(allowBulkRecipients({ tier: 'free', recipientCount: 20 })).toBe(true);
    expect(admitFree(21)).toEqual({ allowed: false, charged: false, reason: 'upgrade' });
    expect(upgrades[0].detail).toEqual({ noticeKey: 'freeBulkLimitRecipients', noticeParams: { limit: 20, count: 21, freeLimit: 20 } });
    for (let i = 0; i < 3; i += 1) expect(admitFree(20)).toEqual({ allowed: true, charged: true, chargedOn: '2026-12-24' });
    expect(admitFree(1).allowed).toBe(false);
    expect(upgrades[1].detail.noticeKey).toBe('freeBulkLimitDaily');
    expect(admitFree(20, { chargedOn: '2026-12-24' })).toEqual({ allowed: true, charged: false });
    expect(signIns).toBe(0);
  });

  it('is counted apart from the guest sends', () => {
    for (let i = 0; i < 3; i += 1) guestBulkLimit.record(now);
    expect(freeBulkLimit.check(5, now).sendsRemaining).toBe(3);
    expect(admitFree(5).allowed).toBe(true);
    expect(guestBulkLimit.check(5, now).sendsRemaining).toBe(0);
    expect(JSON.parse(localStorage.getItem(FREE_BULK_STORAGE_KEY)!)).toEqual({ day: '2026-12-24', count: 1 });
  });
});
