import { openSignInPrompt } from './auth/signInPrompt';
import { localDayKey, GUEST_MAX_RECIPIENTS, GUEST_MAX_SENDS_PER_DAY, guestBulkLimit } from './guestBulkLimit';

// Option A gate for BulkMessage (contract §4.1.2): without a signed-in account, at most
// GUEST_MAX_RECIPIENTS recipients per send and GUEST_MAX_SENDS_PER_DAY sends per local day.
// Signed-in users are not limited here (their plan applies on the server).
//
// A "send" is charged when messages start going out: an immediate send, a CSV send, a scheduled
// campaign when it becomes due, or a resumed campaign that was not charged as a guest before.
// Campaigns record the day of the charge in `guestChargedOn`, so resuming the same campaign that
// day is not charged twice (a resume on a later day counts against that day).

const openSignIn = openSignInPrompt;

// failureReason on a scheduled campaign that waited because of the guest limit.
export const GUEST_LIMIT_REASON = 'GUEST_BULK_LIMIT';
export const GUEST_LIMIT_PARAMS = { limit: GUEST_MAX_RECIPIENTS, daily: GUEST_MAX_SENDS_PER_DAY };

const blockedNotice = (reason, recipientCount) => (reason === 'recipients'
  ? ['guestBulkLimitRecipients', { limit: GUEST_MAX_RECIPIENTS, count: recipientCount }]
  : ['guestBulkLimitDaily', { limit: GUEST_MAX_SENDS_PER_DAY }]);

// Checks only the recipient limit (used when a guest schedules a campaign; the send is charged
// when it runs). Opens the sign-in prompt and returns false when over the limit.
export const allowGuestRecipients = ({ isAuthenticated, recipientCount }) => {
  if (isAuthenticated || recipientCount <= GUEST_MAX_RECIPIENTS) return true;
  openSignIn(...blockedNotice('recipients', recipientCount));
  return false;
};

/**
 * Admits one dispatch and charges it to today's guest allowance.
 * @param chargedOn the campaign's guestChargedOn (a resume), if any
 * @returns {{ allowed: boolean, charged: boolean, chargedOn?: string }} charged: a guest send was
 *   counted now, on chargedOn (store it on the campaign).
 */
export const admitGuestDispatch = ({ isAuthenticated, recipientCount, chargedOn, now = new Date(), prompt = true }) => {
  if (isAuthenticated) return { allowed: true, charged: false };
  if (chargedOn && chargedOn === localDayKey(now)) {
    // A resumed guest campaign keeps its original recipients; it is not charged again.
    if (recipientCount <= GUEST_MAX_RECIPIENTS) return { allowed: true, charged: false };
    if (prompt) openSignIn(...blockedNotice('recipients', recipientCount));
    return { allowed: false, charged: false };
  }
  const check = guestBulkLimit.check(recipientCount, now);
  if (!check.allowed) {
    if (prompt) openSignIn(...blockedNotice(check.reason, recipientCount));
    return { allowed: false, charged: false };
  }
  if (!guestBulkLimit.record(now)) {
    // The count could not be saved, so the limit could not be enforced: refuse.
    if (prompt) openSignIn(...blockedNotice('daily-sends', recipientCount));
    return { allowed: false, charged: false };
  }
  return { allowed: true, charged: true, chargedOn: localDayKey(now) };
};
