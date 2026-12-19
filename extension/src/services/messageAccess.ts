import { authService } from './authService';
import { getCachedSubscriptionSnapshot } from './billingService';
import { EMAIL_VERIFICATION_REQUIRED, isPaywallErrorCode } from './apiClient';

type Refusal = {
  code?: string | number;
  status?: number;
  data?: { remaining?: number; limit?: number };
};

type NotifyHost = (type: string) => void;

// The panel can be hidden while the user is working in WhatsApp. Reveal it
// for a single, actionable prompt. Never pass text, chat IDs or server HTML.
export function showMessageAccess(notify: NotifyHost, failure?: Refusal): boolean {
  const signedIn = authService.isAuthenticated();
  const snapshot = getCachedSubscriptionSnapshot();
  const code = failure?.code;
  const status = failure?.status ?? code;
  let event = 'billing:open-upgrade';
  let detail: Record<string, unknown> = { code: 'UPGRADE_REQUIRED' };

  if (code === EMAIL_VERIFICATION_REQUIRED) {
    // APIClient already notified AccountEmailModal.
    notify('OPEN_WAPRO_DRAWER');
    return true;
  }
  if (isPaywallErrorCode(code)) {
    detail = { code, remaining: failure?.data?.remaining, limit: failure?.data?.limit };
  } else if (status === 401 || code === 'SIGN_IN_REQUIRED') {
    if (signedIn) {
      // Session recovery was attempted by APIClient. Do not sell access to
      // someone whose existing signed-in session needs to be renewed.
      event = 'billing:open-auth';
      detail = { mode: 'login', noticeKey: 'authRequiredAi' };
    } else {
      detail = { code: 'SIGN_IN_REQUIRED' };
    }
  } else if (failure && status !== 402) {
    return false;
  } else if (!failure && signedIn && snapshot?.emailVerificationRequired) {
    event = 'billing:open-account-email';
    detail = {};
  } else if (!failure && signedIn && snapshot && snapshot.effectivePlanCode !== 'free') {
    notify('MESSAGE_ACTION_ROLE_DENIED');
    return true;
  }

  notify('OPEN_WAPRO_DRAWER');
  window.dispatchEvent(new CustomEvent(event, { detail }));
  return true;
}
