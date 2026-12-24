// Contract §4.1.2: BulkMessage is limited per send and per local calendar day without an account,
// and a little less strictly for a signed-in workspace without `bulk_campaigns`. Enforced on the
// client. The two counts are kept apart in localStorage. Signing in or out clears neither, else
// doing so again and again would lift the limit.

export const GUEST_MAX_RECIPIENTS = 10;
export const GUEST_MAX_SENDS_PER_DAY = 3;
export const GUEST_BULK_STORAGE_KEY = 'wapro-guest-bulk-sends';
export const FREE_MAX_RECIPIENTS = 20;
export const FREE_MAX_SENDS_PER_DAY = 3;
export const FREE_BULK_STORAGE_KEY = 'wapro-free-bulk-sends';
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

const readUsage = (storageKey: string, now: Date): number => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<StoredUsage>;
    if (parsed?.day !== localDayKey(now)) return 0;
    const count = Number(parsed.count);
    return Number.isInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
};

const createBulkLimit = (maxRecipients: number, maxSendsPerDay: number, storageKey: string) => ({
  maxRecipients,
  maxSendsPerDay,

  check(recipientCount: number, now: Date = new Date(), chargedOn?: string): GuestBulkCheck {
    const sendsToday = readUsage(storageKey, now);
    const sendsRemaining = Math.max(0, maxSendsPerDay - sendsToday);
    if (recipientCount > maxRecipients) {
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
    const usage: StoredUsage = { day: localDayKey(now), count: readUsage(storageKey, now) + 1 };
    try {
      localStorage.setItem(storageKey, JSON.stringify(usage));
      if (readUsage(storageKey, now) !== usage.count) return false;
    } catch {
      return false;
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(GUEST_BULK_USAGE_CHANGED));
    return true;
  },
});

export const guestBulkLimit = createBulkLimit(GUEST_MAX_RECIPIENTS, GUEST_MAX_SENDS_PER_DAY, GUEST_BULK_STORAGE_KEY);
export const freeBulkLimit = createBulkLimit(FREE_MAX_RECIPIENTS, FREE_MAX_SENDS_PER_DAY, FREE_BULK_STORAGE_KEY);
