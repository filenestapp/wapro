import { openSignInPrompt } from './auth/signInPrompt';
import { isSeatOverLimit } from './billingService';
import { localDayKey, FREE_MAX_RECIPIENTS, freeBulkLimit, guestBulkLimit } from './guestBulkLimit';

// Gate for BulkMessage (contract §4.1.2). `tier` comes from currentBulkTier(): `guest` without a
// signed-in account, `free` for a signed-in workspace without `bulk_campaigns`, null for no limit.
//
// A "send" is charged when messages start going out: an immediate send, a CSV send, a scheduled
// campaign when it becomes due, or a resumed campaign that was not charged before.
// Campaigns record the day of the charge in `guestChargedOn` (for both tiers), so resuming the
// same campaign that day is not charged twice (a resume on a later day counts against that day).

// failureReason on a scheduled campaign that waited because of a limit.
export const GUEST_LIMIT_REASON = 'GUEST_BULK_LIMIT';

export const bulkLimitFor = (tier) => (tier === 'guest' ? guestBulkLimit : freeBulkLimit);

// The start of the text keys. A seat over the plan has the Free limits, but cannot buy more.
export const bulkTextPrefix = (tier) => (tier === 'free' && isSeatOverLimit() ? 'seat' : tier);

// Explains the limit and offers the way past it: signing in for guests, a paid plan for Free.
export const openBulkLimitPrompt = (tier, reason, recipientCount) => {
  const limit = bulkLimitFor(tier);
  const recipients = reason === 'recipients';
  const noticeKey = `${bulkTextPrefix(tier)}BulkLimit${recipients ? 'Recipients' : 'Daily'}`;
  const noticeParams = recipients
    ? { limit: limit.maxRecipients, count: recipientCount, freeLimit: FREE_MAX_RECIPIENTS }
    : { limit: limit.maxSendsPerDay };
  if (tier === 'guest') {
    openSignInPrompt(noticeKey, noticeParams);
    return;
  }
  window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail: { noticeKey, noticeParams } }));
};

// Checks only the recipient limit (used when a campaign is scheduled; the send is charged when it
// runs). Opens the prompt and returns false when over the limit.
export const allowBulkRecipients = ({ tier, recipientCount }) => {
  if (!tier || recipientCount <= bulkLimitFor(tier).maxRecipients) return true;
  openBulkLimitPrompt(tier, 'recipients', recipientCount);
  return false;
};

/**
 * Admits one dispatch and charges it to today's allowance.
 * @param chargedOn the campaign's guestChargedOn (a resume), if any
 * @returns {{ allowed: boolean, charged: boolean, chargedOn?: string, reason?: string }} charged: a
 *   send was counted now, on chargedOn (store it on the campaign). reason: 'sign-in' or 'upgrade',
 *   what the refused sender was asked to do.
 */
export const admitBulkDispatch = ({ tier, recipientCount, chargedOn, now = new Date(), prompt = true }) => {
  if (!tier) return { allowed: true, charged: false };
  const limit = bulkLimitFor(tier);
  const refuse = (reason) => {
    if (prompt) openBulkLimitPrompt(tier, reason, recipientCount);
    return { allowed: false, charged: false, reason: tier === 'guest' ? 'sign-in' : 'upgrade' };
  };
  const check = limit.check(recipientCount, now, chargedOn);
  if (!check.allowed) return refuse(check.reason);
  // A campaign charged today keeps its original recipients; it is not charged again.
  if (chargedOn && chargedOn === localDayKey(now)) return { allowed: true, charged: false };
  // The count could not be saved, so the limit could not be enforced: refuse.
  if (!limit.record(now)) return refuse('daily-sends');
  return { allowed: true, charged: true, chargedOn: localDayKey(now) };
};
