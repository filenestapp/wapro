import React, { useEffect, useState } from 'react';
import { currentBulkTier } from '../../../services/bulkTier';
import { bulkLimitFor, bulkTextPrefix, openBulkLimitPrompt } from '../../../services/guestBulkGate';
import { FREE_MAX_RECIPIENTS, GUEST_BULK_USAGE_CHANGED } from '../../../services/guestBulkLimit';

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
    window.addEventListener('billing:subscription-updated', refresh);
    window.addEventListener(GUEST_BULK_USAGE_CHANGED, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('auth:session-changed', refresh);
      window.removeEventListener('billing:subscription-updated', refresh);
      window.removeEventListener(GUEST_BULK_USAGE_CHANGED, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const count = campaign.contactIds?.length || 0;
  const tier = currentBulkTier();
  const prefix = bulkTextPrefix(tier);
  const limit = bulkLimitFor(tier);
  const reason = tier ? limit.check(count, now, campaign.guestChargedOn).reason : undefined;
  const params = {
    count,
    limit: reason === 'recipients' ? limit.maxRecipients : limit.maxSendsPerDay,
    freeLimit: FREE_MAX_RECIPIENTS,
  };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-yellow-800 dark:text-yellow-200">
      <span role="status">
        {t(reason ? `${prefix}BulkPaused${reason === 'recipients' ? 'Recipients' : 'Daily'}`
          : 'guestBulkPausedResume', params)}
      </span>
      {reason && prefix !== 'seat' && (
        <button
          type="button"
          onClick={() => openBulkLimitPrompt(tier, reason, count)}
          className="font-semibold underline hover:no-underline"
        >
          {t(tier === 'guest' ? 'authSignInToContinue' : 'accessCompare')}
        </button>
      )}
    </div>
  );
}
