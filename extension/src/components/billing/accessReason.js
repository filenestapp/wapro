import { ALL_NAV_GROUPS, permissionKey } from '../navGroups';
import { defaultExtensionPages } from '../../config/extensionPermissions';

const businessOnly = new Set(['plugins', 'credentials', 'plugins_webhooks']);

// These are explanations for a refusal. Only the existing permission checks
// decide whether the page can open.
export function accessReason(feature, subscription, signedIn, state, online = navigator.onLine, pageOnly = false) {
  if (!signedIn) return 'signIn';
  const tenant = state?.userAuth?.tenant?.id;
  if (subscription?.tenantId && tenant && subscription.tenantId !== tenant) return 'retry';
  if (subscription?.emailVerificationRequired) return 'verify';
  if (!online || state?.isOnline === false || !subscription || !tenant || subscription.tenantId !== tenant) return 'retry';

  const { effectivePlanCode: plan, status, trialEndsAt, entitlementExpiresAt } = subscription;
  if (!['free', 'pro', 'business'].includes(plan)) return 'retry';
  if (entitlementExpiresAt && entitlementExpiresAt * 1000 <= Date.now()) return 'retry';
  if (status === 'trialing' && plan !== 'free' && !(Date.parse(trialEndsAt) > Date.now())) return 'retry';

  const group = !pageOnly && ALL_NAV_GROUPS.find(item => item.id === feature);
  const keys = group ? group.pages.map(page => permissionKey(page.id)) : [permissionKey(feature)];
  const included = key => key === 'plugins_webhooks' ? subscription.features?.[key] : subscription.pages?.[key];
  if (keys.some(key => included(key) === true)) return 'permissions';
  // The workspace has a paid plan. This person cannot buy anything to get the page back.
  if (subscription.seatOverLimit) return 'seat';
  if (!keys.every(key => included(key) === false)) return 'retry';
  if (keys.every(key => businessOnly.has(key))) return plan === 'business' ? 'retry' : 'business';
  if (plan === 'free' && keys.every(key => defaultExtensionPages[key] === false && !businessOnly.has(key))) {
    // Free snapshots do not distinguish old and new automation entitlements.
    return keys.some(key => key === 'workflow' || key === 'message-forwarding') ? 'compare' : 'pro';
  }
  // A cached pre-upgrade Pro snapshot may still exclude Flows or Auto-forward.
  return 'retry';
}

export const reasonCopy = {
  signIn: ['accessSignIn', 'billingAuthSignInTab'],
  verify: ['accessVerify', 'accountEmailVerifyCta'],
  permissions: ['accessPermissions', 'accessRefresh'],
  retry: ['accessUnknown', 'accessRefresh'],
  seat: ['accessSeatOverLimit', 'accessRefresh'],
  compare: ['accessAutomation', 'accessCompare'],
  pro: ['accessPro', 'accessCompare'],
  business: ['accessBusiness', 'accessViewBusiness'],
};

export const showsPlans = reason => ['compare', 'pro', 'business'].includes(reason);
