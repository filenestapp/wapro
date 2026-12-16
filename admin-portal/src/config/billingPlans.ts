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
    tagline: 'Cloud sync and campaigns for growing teams.',
    priceMonthly: 19,
    priceYearly: 182,
    seatsLabel: '1 WhatsApp seat',
    aiCreditsMonthly: 2000,
    storageLabel: '2 GB storage',
    highlights: ['Cloud sync and cloud media', 'Bulk campaigns', 'Team portal', '14-day trial on new workspaces'],
  },
  {
    code: 'business',
    name: 'Business',
    tagline: 'Every feature, plus integrations and extra seats.',
    priceMonthly: 49,
    priceYearly: 470,
    seatsLabel: '3 WhatsApp seats (add more anytime)',
    aiCreditsMonthly: 10000,
    storageLabel: '10 GB storage',
    highlights: ['Everything in Pro', 'Plugins, webhooks and workflows', 'Credentials and message forwarding'],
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
