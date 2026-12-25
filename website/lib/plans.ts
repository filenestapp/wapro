// Plan catalog shown on the pricing page. Values mirror docs/COMMERCIAL_CONTRACT.md §2;
// prices live here rather than in the translations so every locale shows the same USD amounts.

export const ADMIN_PORTAL_ORIGIN = 'https://admin-portal.wapro.ai';
export const ADMIN_PORTAL_LOGIN_URL = `${ADMIN_PORTAL_ORIGIN}/login`;

export type BillingInterval = 'month' | 'year';
export type PlanCode = 'free' | 'pro' | 'business';

export type Plan = {
  code: PlanCode;
  priceMonthly: number;
  priceYearly: number;
  seats: number;
  extraSeat: {priceMonthly: number; priceYearly: number; aiCreditsMonthly: number; storage: string} | null;
  aiCreditsMonthly: number;
  /** Cloud storage; null where the plan has no cloud files. */
  storage: string | null;
  trialDays: number;
  featured: boolean;
};

export const PLANS: readonly Plan[] = [
  {code: 'free', priceMonthly: 0, priceYearly: 0, seats: 1, extraSeat: null, aiCreditsMonthly: 50, storage: null, trialDays: 0, featured: false},
  {code: 'pro', priceMonthly: 19, priceYearly: 182, seats: 1, extraSeat: null, aiCreditsMonthly: 2000, storage: '2 GB', trialDays: 14, featured: true},
  {code: 'business', priceMonthly: 49, priceYearly: 470, seats: 3, extraSeat: {priceMonthly: 20, priceYearly: 192, aiCreditsMonthly: 2000, storage: '2 GB'}, aiCreditsMonthly: 10000, storage: '10 GB', trialDays: 0, featured: false},
];

const extraSeat = PLANS.find((plan) => plan.code === 'business')?.extraSeat;
/** What each extra seat adds to the shared amounts of the workspace. */
export const EXTRA_SEAT_AMOUNTS = {credits: extraSeat?.aiCreditsMonthly ?? 0, storage: extraSeat?.storage ?? ''};
export const EXTRA_SEAT_PRICES = {monthly: `$${extraSeat?.priceMonthly}`, yearly: `$${extraSeat?.priceYearly}`};

/** Pro / Business CTA target, per docs/COMMERCIAL_CONTRACT.md §6. */
export function registerUrl(plan: Exclude<PlanCode, 'free'>, interval: BillingInterval): string {
  return `${ADMIN_PORTAL_ORIGIN}/register?plan=${plan}&interval=${interval}`;
}
