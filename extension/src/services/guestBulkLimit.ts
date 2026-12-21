// Option A (contract §4.1.2): without a signed-in account, BulkMessage allows at most
// GUEST_MAX_RECIPIENTS recipients per send and GUEST_MAX_SENDS_PER_DAY sends per local calendar
// day. Enforced on the client; the count is kept in localStorage and cleared on sign-in.

export const GUEST_MAX_RECIPIENTS = 10;
export const GUEST_MAX_SENDS_PER_DAY = 3;
export const GUEST_BULK_STORAGE_KEY = 'wapro-guest-bulk-sends';
export const GUEST_BULK_USAGE_CHANGED = 'bulk:guest-usage-changed';
export const GUEST_BULK_CAMPAIGN_PAUSED = 'bulk:guest-campaign-paused';

// Guests may use BulkMessage within the limits above, even though the server's Free permissions
// for an anonymous session turn it off. Applied only to guest (signed-out) permission sets.
export const withGuestBulkAllowance = <T extends { pages: Record<string, boolean>; operations: Record<string, boolean> }>(permissions: T): T => ({
  ...permissions,
  pages: { ...permissions.pages, 'bulk-message': true },
  operations: { ...permissions.operations, 'bulk-message:send': true, 'bulk-message:create': true },
});

export type GuestBulkBlockReason = 'recipients' | 'daily-sends';

export interface GuestBulkCheck {
  allowed: boolean;
  reason?: GuestBulkBlockReason;
  sendsToday: number;
  sendsRemaining: number;
}

interface StoredUsage {
  day: string;
  count: number;
}

// The local calendar day, e.g. "2026-12-18" (not UTC: the limit resets at local midnight).
export const localDayKey = (now: Date = new Date()): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const readUsage = (now: Date): number => {
  try {
    const raw = localStorage.getItem(GUEST_BULK_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<StoredUsage>;
    if (parsed?.day !== localDayKey(now)) return 0;
    const count = Number(parsed.count);
    return Number.isInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
};

export const guestBulkLimit = {
  check(recipientCount: number, now: Date = new Date(), chargedOn?: string): GuestBulkCheck {
    const sendsToday = readUsage(now);
    const sendsRemaining = Math.max(0, GUEST_MAX_SENDS_PER_DAY - sendsToday);
    if (recipientCount > GUEST_MAX_RECIPIENTS) {
      return { allowed: false, reason: 'recipients', sendsToday, sendsRemaining };
    }
    if (sendsRemaining <= 0 && chargedOn !== localDayKey(now)) {
      return { allowed: false, reason: 'daily-sends', sendsToday, sendsRemaining };
    }
    return { allowed: true, sendsToday, sendsRemaining };
  },

  // Counts one send for today. Returns false when the count could not be saved: the caller then
  // refuses the send (fail closed), since an unsaved count would not limit anything.
  record(now: Date = new Date()): boolean {
    const usage: StoredUsage = { day: localDayKey(now), count: readUsage(now) + 1 };
    try {
      localStorage.setItem(GUEST_BULK_STORAGE_KEY, JSON.stringify(usage));
      if (readUsage(now) !== usage.count) return false;
    } catch {
      return false;
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(GUEST_BULK_USAGE_CHANGED));
    return true;
  },

  reset(): void {
    try {
      localStorage.removeItem(GUEST_BULK_STORAGE_KEY);
    } catch {
      // ignore
    }
  },
};
