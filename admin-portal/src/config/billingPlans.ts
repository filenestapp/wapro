import type { BillingInterval, PaidPlanCode, PlanCode } from '../services/api';

// Plan catalog mirrored from docs/COMMERCIAL_CONTRACT.md §2 (read-only source of truth).
export interface PlanCatalogEntry {
  code: PlanCode;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  seats: number;
  aiCreditsMonthly: number;
  storageMb: number;
  /** Message IDs. The one-line summary is `billing.plan.<code>`. */
  highlights: string[];
}

export const BUSINESS_SEATS = 3;
export const MAX_BUSINESS_SEATS = 100;
export const EXTRA_SEAT_PRICE: Record<BillingInterval, number> = { month: 20, year: 192 };
/** What each extra seat adds to the shared amounts of the workspace. */
export const EXTRA_SEAT_AMOUNTS = { aiCreditsMonthly: 2000, storageMb: 2048 };

export const planCatalog: PlanCatalogEntry[] = [
  {
    code: 'free',
    name: 'Free',
    priceMonthly: 0,
    priceYearly: 0,
    seats: 1,
    aiCreditsMonthly: 50,
    storageMb: 100,
    highlights: ['billing.feature.basics', 'billing.feature.basicAi'],
  },
  {
    code: 'pro',
    name: 'Pro',
    priceMonthly: 19,
    priceYearly: 182,
    seats: 1,
    aiCreditsMonthly: 2000,
    storageMb: 2048,
    highlights: ['billing.feature.cloud', 'billing.feature.campaigns', 'billing.feature.trial'],
  },
  {
    code: 'business',
    name: 'Business',
    priceMonthly: 49,
    priceYearly: 470,
    seats: BUSINESS_SEATS,
    aiCreditsMonthly: 10000,
    storageMb: 10240,
    highlights: ['billing.feature.allPro', 'billing.feature.portal', 'billing.feature.plugins', 'billing.feature.credentials', 'billing.feature.noTrial'],
  },
];

export const isPaidPlanCode = (value: string | null | undefined): value is PaidPlanCode =>
  value === 'pro' || value === 'business';

export const parseBillingInterval = (value: string | null | undefined): BillingInterval =>
  value === 'year' ? 'year' : 'month';

export const findPlan = (code: string | null | undefined) =>
  planCatalog.find(plan => plan.code === code);

/** Price in US dollars of a plan for one month or year. */
export const planPrice = (plan: PlanCatalogEntry, interval: BillingInterval) =>
  (interval === 'year' ? plan.priceYearly : plan.priceMonthly);

/** Price in US dollars of Business with this total number of seats. */
export const businessPrice = (seats: number, interval: BillingInterval) =>
  planPrice(findPlan('business')!, interval) + Math.max(0, seats - BUSINESS_SEATS) * EXTRA_SEAT_PRICE[interval];

/**
 * The seats for the price next to an input. It is empty (null) while the customer types another
 * number, and nothing can be bought until then.
 */
export const seatsToBuy = (input: number | null) => input ?? BUSINESS_SEATS;

export const canCheckout = (planCode: PlanCode, seatInput: number | null) => planCode !== 'business' || seatInput !== null;

/** Why the number of seats of this workspace cannot change now, as the ID of a text. Null: it can. */
export const seatsBlocked = (plan: PlanState & { hasStripeSubscription: boolean }): string | null => {
  const missing = missingPayment(plan);
  if ((plan.effectivePlanCode || plan.planCode) !== 'business') {
    // After a failed renewal the subscription is still there and a payment brings Business back.
    return missing ? 'billing.error.paymentDue' : 'billing.error.planEnded';
  }
  // Stripe ended the subscription before the paid period was over.
  if (!plan.hasStripeSubscription) return 'billing.error.subscriptionEnded';
  if (missing) return 'billing.error.paymentDue';
  // Stripe would resume the renewal with the change.
  return plan.cancelAtPeriodEnd ? 'billing.error.renewalCanceled' : null;
};

/**
 * A new total of seats and what it costs. Input undefined: the customer has not touched it. Null: it
 * is empty. `today` is about what Stripe charges for the rest of the paid period, in whole dollars. It
 * is null when nothing is charged or the period is not known. Stripe has the exact amount.
 */
export const seatChange = (plan: SeatPlan, input: number | null | undefined, now = Date.now()) => {
  const shown = input === undefined ? plan.seatLimit : input;
  const valid = shown !== null && Number.isInteger(shown) && shown >= BUSINESS_SEATS && shown <= MAX_BUSINESS_SEATS;
  const seats = valid ? shown : plan.seatLimit;
  const interval = parseBillingInterval(plan.billingInterval);
  const price = businessPrice(plan.seatLimit, interval);
  const newPrice = businessPrice(seats, interval);
  const until = paidUntil(plan, now);
  const start = Date.parse(plan.currentPeriodStart || '');
  let today: number | null = null;
  if (seats > plan.seatLimit && until && start < Date.parse(until)) {
    const end = Date.parse(until);
    today = Math.ceil((newPrice - price) * Math.min(1, (end - now) / (end - start)));
  }
  return { shown, valid, seats, added: seats - plan.seatLimit, interval, price, newPrice, today, until };
};

/** What the customer saw when choosing the new total. The server compares it with Stripe. */
export const seenSubscription = (plan: SeatPlan, until: string | null) => ({
  seats: plan.seatLimit,
  interval: parseBillingInterval(plan.billingInterval),
  periodEnd: until,
  cancelAtPeriodEnd: plan.cancelAtPeriodEnd,
});

export type SeenSubscription = ReturnType<typeof seenSubscription>;

/** The text after the server found another subscription in Stripe and the page has read the plan again. */
const changedText = (seen: SeenSubscription, latest: SeatPlan, now: number) => {
  const current = seenSubscription(latest, paidUntil(latest, now));
  const same = (Object.keys(seen) as (keyof SeenSubscription)[]).every(key => seen[key] === current[key]);
  return same ? 'billing.error.stillChanging' : 'billing.error.subscriptionChanged';
};

/** A size in MB as the pages show it. `format` writes a number in the current language. */
export const storageSize = (mb: number, format: (value: number) => string, round = Math.round) => {
  if (mb > 0 && mb < 1) return `< ${format(1)} MB`;
  return mb >= 1024 ? `${format(round((mb / 1024) * 10) / 10)} GB` : `${format(round(mb))} MB`;
};

/**
 * The files of the workspace against its limit. Without `storageUsedBytes` only the limit is known.
 * Rounding never makes the storage look full before it is.
 */
export const storageUsage = (
  { storageUsedBytes, storageLimitMb }: { storageUsedBytes?: number; storageLimitMb: number },
  format: (value: number) => string,
) => {
  const used = (storageUsedBytes ?? 0) / (1024 * 1024);
  const limit = storageSize(storageLimitMb, format);
  const full = storageLimitMb > 0 && used >= storageLimitMb;
  return {
    text: storageUsedBytes === undefined ? limit : `${storageSize(used, format, full ? Math.ceil : Math.floor)} / ${limit}`,
    percent: storageLimitMb > 0 ? Math.min(100, Math.floor((used / storageLimitMb) * 100)) : 0,
    full,
  };
};

/**
 * How the workspace changes its plan. `portal`: a Stripe subscription exists, so Stripe changes it.
 * `upgrade`: that subscription is a Pro plan that can move to Business now.
 */
export const planChange = (subscription?: { planCode: string; status: string; hasStripeSubscription: boolean } | null) => {
  const portal = !!subscription?.hasStripeSubscription;
  return { portal, upgrade: portal && subscription!.planCode === 'pro' && ['active', 'trialing'].includes(subscription!.status) };
};

/** A Business plan without renewal is over at its end date, also before the server has heard from Stripe. */
export const withoutEndedBusiness = <T extends PlanState>(plan: T, now = Date.now()): T =>
  (plan.planCode === 'business' && plan.status === 'active' && plan.cancelAtPeriodEnd && Date.parse(plan.currentPeriodEnd || '') <= now
    ? { ...plan, status: 'canceled', effectivePlanCode: 'free', hasStripeSubscription: false }
    : plan);

/**
 * Why Pro cannot be chosen: a running Business plan cannot change to Pro (contract §4.2 item 3). The
 * customer lets it end first and then chooses again. Empty when Pro can be chosen.
 */
export const proBlocked = (plan: PlanState, now = Date.now()): BillingText[] => {
  if ((plan.effectivePlanCode || plan.planCode) !== 'business') return [];
  const until = paidUntil(plan, now);
  const ends = plan.cancelAtPeriodEnd || plan.status === 'canceled';
  return [
    ...(until ? [{ id: 'billing.proLater.until', date: until }] : []),
    { id: ends ? 'billing.proLater.ends' : 'billing.proLater' },
  ];
};

interface PaymentState {
  status: string;
  hasOpenInvoice: boolean;
  currentPeriodEnd?: string | null;
}

interface PlanState extends PaymentState {
  planCode: string;
  effectivePlanCode?: string;
  billingInterval?: string;
  trialEndsAt?: string | null;
  cancelAtPeriodEnd: boolean;
}

interface SeatPlan extends PlanState {
  seatLimit: number;
  hasStripeSubscription: boolean;
  currentPeriodStart?: string | null;
}

/** A text of the page. The page writes `date` in the current language. */
export interface BillingText {
  id: string;
  date?: string;
  days?: number;
}

const statusTones = {
  active: 'success',
  trialing: 'info',
  past_due: 'warning',
  unpaid: 'danger',
  canceled: 'default',
  incomplete: 'warning',
  incomplete_expired: 'default',
  paused: 'warning',
} as const;

/** The badge next to the plan. Free has none. A status without an `id` is shown as it is. */
export const statusBadge = (status: string) => {
  if (status === 'free') return null;
  return status in statusTones
    ? { id: `billing.status.${status}`, tone: statusTones[status as keyof typeof statusTones] }
    : { id: null, tone: 'default' as const };
};

/** The end of the paid period, unless that is over. */
export const paidUntil = ({ currentPeriodEnd }: Pick<PaymentState, 'currentPeriodEnd'>, now = Date.now()) =>
  (Date.parse(currentPeriodEnd || '') > now ? currentPeriodEnd! : null);

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the customer should know about the time of the plan. */
export const planFacts = (plan: PlanState, now = Date.now()): BillingText[] => {
  const facts: BillingText[] = [];
  const trialEnd = plan.status === 'trialing' ? Date.parse(plan.trialEndsAt || '') : NaN;
  if (!Number.isNaN(trialEnd)) {
    const days = Math.max(0, Math.ceil((trialEnd - now) / DAY_MS));
    facts.push({ id: days === 0 ? 'billing.trial.today' : 'billing.trial.left', days, date: plan.trialEndsAt! });
  }
  if (plan.billingInterval && plan.planCode !== 'free') {
    facts.push({ id: plan.billingInterval === 'year' ? 'billing.billedYearly' : 'billing.billedMonthly' });
  }
  const isOwing = ['past_due', 'unpaid'].includes(plan.status);
  const periodEnd = paidUntil(plan, now);
  if (periodEnd) {
    const id = isOwing || plan.status === 'canceled' ? 'billing.paidUntil'
      : plan.cancelAtPeriodEnd ? 'billing.endsOn' : 'billing.renewsOn';
    facts.push({ id, date: periodEnd });
  }
  if (isOwing && plan.cancelAtPeriodEnd) facts.push({ id: 'billing.cancelsAtEnd' });
  return facts;
};

/** What the customer should know about a payment that is missing. */
export const missingPayment = ({ status, hasOpenInvoice }: PaymentState): 'pastDue' | 'unpaid' | 'openInvoice' | null => {
  if (status === 'unpaid' && !hasOpenInvoice) return 'unpaid';
  if (status === 'past_due' || status === 'unpaid') return 'pastDue';
  return hasOpenInvoice ? 'openInvoice' : null;
};

/** The notice about a missing payment. Only those who can pay are told what to do. */
export const paymentNotice = (plan: PlanState, canPay: boolean, now = Date.now()) => {
  const missing = missingPayment(plan);
  if (!missing) return null;
  const title: BillingText = { id: `billing.${missing}` };
  if (missing === 'openInvoice') return { title, details: [], action: canPay ? 'billing.openInvoice.pay' : null };

  const details: BillingText[] = [];
  const paidDate = paidUntil(plan, now);
  if (paidDate) details.push({ id: 'billing.pastDue.until', date: paidDate });
  else if ((plan.effectivePlanCode || plan.planCode) === 'free') details.push({ id: `billing.${missing}.over` });

  if (missing === 'pastDue') {
    if (canPay) details.unshift({ id: 'billing.pastDue.help' });
    return { title, details, action: canPay ? 'billing.openInvoice.pay' : null };
  }
  // The subscription ends by itself, so there is nothing to do in Stripe.
  const waits = plan.cancelAtPeriodEnd;
  if (canPay) details.push({ id: waits ? 'billing.unpaid.ending' : 'billing.unpaid.help' });
  return { title, details, action: canPay && !waits ? 'billing.unpaid.open' : null };
};

// Refusals that name what the customer has to do first (contract §3.2).
const refusals: Record<string, string> = {
  SEAT_CHANGE_SCHEDULED: 'billing.error.changeScheduled',
  SUBSCRIPTION_PAYMENT_DUE: 'billing.error.paymentDue',
  BUSINESS_PLAN_ACTIVE: 'billing.proLater',
  SUBSCRIPTION_CHANGED: 'billing.error.subscriptionChanged',
  RENEWAL_CANCELED: 'billing.error.renewalCanceled',
};

/** The text for a refused payment step, if the page has its own. */
export const refusalText = (cause: unknown): string | undefined =>
  refusals[String((cause as { code?: unknown } | null | undefined)?.code)];

/** The renewal is due, but Stripe has not charged it yet, so the customer owes nothing. */
const isRenewing = (plan: SeatPlan, now: number) =>
  plan.status === 'active' && !plan.cancelAtPeriodEnd && !missingPayment(plan) && !paidUntil(plan, now);

/**
 * Asks for the Stripe page of a new total of seats. A refusal because of the subscription reads the plan
 * again and says what is new. `startOver`: the total was chosen for other numbers, so the customer
 * chooses again. A total that was more seats can be fewer now. `ended`: the seats
 * cannot change now, and the billing page says how to go on.
 */
export const openSeatChange = async (
  seen: SeenSubscription,
  open: () => Promise<{ portalUrl: string }>,
  reread: () => Promise<SeatPlan | null>,
  now?: number,
): Promise<{ url: string } | { cause: unknown; text?: string; startOver: boolean; ended: boolean }> => {
  try {
    return { url: (await open()).portalUrl };
  } catch (cause) {
    const code = (cause as { code?: unknown } | null | undefined)?.code;
    const changed = code === 'SUBSCRIPTION_CHANGED';
    const text = refusalText(cause);
    const about = ['SUBSCRIPTION_CHANGED', 'SUBSCRIPTION_PAYMENT_DUE', 'UPGRADE_REQUIRED', 'RENEWAL_CANCELED'].includes(String(code));
    const latest = about ? await reread().catch(() => null) : null;
    if (!latest) return { cause, text, startOver: changed, ended: false };
    const blocked = seatsBlocked(latest);
    if (blocked) return { cause, text: blocked, startOver: true, ended: true };
    const at = now ?? Date.now();
    return {
      cause,
      text: changed ? changedText(seen, latest, at) : code === 'SUBSCRIPTION_PAYMENT_DUE' && isRenewing(latest, at) ? 'billing.error.renewing' : text,
      startOver: changed || latest.seatLimit !== seen.seats,
      ended: false,
    };
  }
};
