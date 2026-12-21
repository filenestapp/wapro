import React, { useEffect, useState } from 'react';
import { authService } from '../../../services/authService';
import { openSignInPrompt } from '../../../services/auth/signInPrompt';
import {
  GUEST_BULK_USAGE_CHANGED, GUEST_MAX_RECIPIENTS, GUEST_MAX_SENDS_PER_DAY, guestBulkLimit,
} from '../../../services/guestBulkLimit';

export default function GuestQuotaPause({ campaign, t }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current);
      const midnight = new Date(current);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, midnight - current);
    };
    refresh();
    window.addEventListener('auth:session-changed', refresh);
    window.addEventListener(GUEST_BULK_USAGE_CHANGED, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('auth:session-changed', refresh);
      window.removeEventListener(GUEST_BULK_USAGE_CHANGED, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const count = campaign.contactIds?.length || 0;
  const reason = authService.isAuthenticated()
    ? undefined
    : guestBulkLimit.check(count, now, campaign.guestChargedOn).reason;
  const noticeKey = reason === 'recipients' ? 'guestBulkLimitRecipients' : 'guestBulkLimitDaily';
  const params = { count, limit: reason === 'recipients' ? GUEST_MAX_RECIPIENTS : GUEST_MAX_SENDS_PER_DAY };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-yellow-800 dark:text-yellow-200">
      <span role="status">
        {t(reason === 'recipients' ? 'guestBulkPausedRecipients'
          : reason === 'daily-sends' ? 'guestBulkPausedDaily' : 'guestBulkPausedResume', params)}
      </span>
      {reason && (
        <button
          type="button"
          onClick={() => openSignInPrompt(noticeKey, params)}
          className="font-semibold underline hover:no-underline"
        >
          {t('authSignInToContinue')}
        </button>
      )}
    </div>
  );
}
