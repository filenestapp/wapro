import { authService } from './authService';
import { getCachedSubscriptionSnapshot } from './billingService';

// Which bulk send limit applies (contract §4.1.2). Null: the plan has no limit.
export type BulkTier = 'guest' | 'free' | null;

// Without a snapshot of the signed-in workspace the Free limit applies.
export function currentBulkTier(): BulkTier {
  if (!authService.isAuthenticated()) return 'guest';
  return planFeature('bulk_campaigns') ? null : 'free';
}

// Files of a bulk send go to the cloud only when the plan stores them there. Otherwise the send
// uses the local copies.
export function uploadsBulkMedia(): boolean {
  return authService.isAuthenticated() && planFeature('cloud_media');
}

function planFeature(key: string): boolean {
  const snapshot = getCachedSubscriptionSnapshot();
  return Boolean(snapshot) && 'tenantId' in snapshot! &&
    snapshot.tenantId === authService.getState().userAuth?.tenant?.id &&
    snapshot.features?.[key] === true;
}
