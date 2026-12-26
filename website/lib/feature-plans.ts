import type {PlanCode} from '@/lib/plans';

// The first plan that includes each feature. Mirrors docs/COMMERCIAL_CONTRACT.md §2 and
// entitlementsForPlanCode in server/internal/services/billing_service.go.
// `points` follow the order of the texts in messages/*.json (features.<area>.points).
export const AREA_PLANS = {
  reply: {plan: 'free', points: ['free', 'free', 'pro']},
  contacts: {plan: 'free', points: ['free', 'free', 'free', 'free', 'pro']},
  campaigns: {plan: 'free', points: ['free', 'free', 'free', 'pro']},
  automation: {plan: 'pro', points: ['pro', 'pro', 'business']},
  reports: {plan: 'pro', points: ['pro', 'pro', 'pro']},
} as const satisfies Record<string, {plan: PlanCode; points: readonly PlanCode[]}>;

export const MORE_PLANS = {media: 'pro', todos: 'pro', recurring: 'pro', desktop: 'free'} as const satisfies Record<string, PlanCode>;
