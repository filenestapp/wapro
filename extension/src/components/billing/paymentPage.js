import { authService } from '../../services/authService';
import { billingService, getCachedSubscriptionSnapshot } from '../../services/billingService';

const CHECK_EVERY_MS = 10_000;
const STOP_AFTER_MS = 15 * 60_000;

const planState = snapshot => JSON.stringify([
  'planCode', 'effectivePlanCode', 'status', 'billingInterval', 'seatLimit', 'cancelAtPeriodEnd',
].map(key => snapshot?.[key]));

let stopWatching = null;

/** Opens a Stripe page in a new tab. */
export function openPaymentPage(url) {
  billingService.openExternalUrl(url);
  watchPlan();
}

/**
 * The customer changes the plan in another tab, so it is read again when they come back, and every
 * few seconds because the panel can stay visible next to that tab.
 */
export function watchPlan() {
  stopWatching?.();

  const before = planState(getCachedSubscriptionSnapshot());
  const generation = authService.getSessionGeneration();
  const deadline = Date.now() + STOP_AFTER_MS;
  let reading = false;
  let stopped = false;
  const check = async () => {
    if (!authService.isAuthenticated() || generation !== authService.getSessionGeneration() || Date.now() > deadline) return stop();
    if (reading || document.hidden) return undefined;
    reading = true;
    const snapshot = await billingService.getSubscription().catch(() => null);
    reading = false;
    if (stopped || !snapshot || planState(snapshot) === before) return undefined;
    stop();
    // The new plan can include pages that the last permissions refused.
    return authService.getPermissions().catch(() => null);
  };
  const timer = setInterval(check, CHECK_EVERY_MS);
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
    if (stopWatching === stop) stopWatching = null;
  };
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  stopWatching = stop;
}
