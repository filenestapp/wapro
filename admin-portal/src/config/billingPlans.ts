import type { BillingInterval, PaidPlanCode, PlanCode } from '../services/api';

// Plan catalog mirrored from docs/COMMERCIAL_CONTRACT.md §2 (read-only source of truth).
export interface PlanCatalogEntry {
  code: PlanCode;
  name: string;
  tagline: string;
  priceMonthly: number;
  priceYearly: number;
  seatsLabel: string;
  aiCreditsMonthly: number;
  storageLabel: string;
  highlights: string[];
}

export const BUSINESS_SEATS = 3;
export const MAX_BUSINESS_SEATS = 100;
export const EXTRA_SEAT_PRICE: Record<BillingInterval, number> = { month: 20, year: 192 };

export const planCatalog: PlanCatalogEntry[] = [
  {
    code: 'free',
    name: 'Free',
    tagline: 'Local productivity for one WhatsApp account.',
    priceMonthly: 0,
    priceYearly: 0,
    seatsLabel: '1 WhatsApp seat',
    aiCreditsMonthly: 50,
    storageLabel: '100 MB storage',
    highlights: ['Dashboard, contacts and message templates', 'Basic AI assistance'],
  },
  {
    code: 'pro',
    name: 'Pro',
    tagline: 'Cloud sync and campaigns for one person.',
    priceMonthly: 19,
    priceYearly: 182,
    seatsLabel: '1 WhatsApp seat',
    aiCreditsMonthly: 2000,
    storageLabel: '2 GB storage',
    highlights: ['Cloud sync and cloud media', 'Bulk campaigns', '14-day trial on new workspaces'],
  },
  {
    code: 'business',
    name: 'Business',
    tagline: 'Every feature, plus integrations and extra seats.',
    priceMonthly: 49,
    priceYearly: 470,
    seatsLabel: `${BUSINESS_SEATS} WhatsApp seats, each extra seat $${EXTRA_SEAT_PRICE.month}/mo or $${EXTRA_SEAT_PRICE.year}/yr`,
    aiCreditsMonthly: 10000,
    storageLabel: '10 GB storage',
    highlights: ['Every Pro feature', 'Team portal', 'Plugins, webhooks and workflows', 'Credentials and message forwarding', 'No trial, paid from the start'],
  },
];

export const isPaidPlanCode = (value: string | null | undefined): value is PaidPlanCode =>
  value === 'pro' || value === 'business';

export const parseBillingInterval = (value: string | null | undefined): BillingInterval =>
  value === 'year' ? 'year' : 'month';

export const findPlan = (code: string | null | undefined) =>
  planCatalog.find(plan => plan.code === code);

export const formatPlanPrice = (plan: PlanCatalogEntry, interval: BillingInterval) => {
  const amount = interval === 'year' ? plan.priceYearly : plan.priceMonthly;
  return { amount: `$${amount}`, suffix: interval === 'year' ? '/yr' : '/mo' };
};

export const formatBusinessPrice = (seats: number, interval: BillingInterval) => {
  const business = findPlan('business')!;
  const base = interval === 'year' ? business.priceYearly : business.priceMonthly;
  const total = base + Math.max(0, seats - BUSINESS_SEATS) * EXTRA_SEAT_PRICE[interval];
  return `$${total.toLocaleString('en-US')}${interval === 'year' ? '/yr' : '/mo'}`;
};

/**
 * How the workspace changes its plan. `portal`: a Stripe subscription exists, so Stripe changes it.
 * `upgrade`: that subscription is a Pro plan that can move to Business now.
 */
export const planChange = (subscription?: { planCode: string; status: string; hasStripeSubscription: boolean } | null) => {
  const portal = !!subscription?.hasStripeSubscription;
  return { portal, upgrade: portal && subscription!.planCode === 'pro' && ['active', 'trialing'].includes(subscription!.status) };
};
