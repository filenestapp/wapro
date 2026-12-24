import React, { useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { rereadPlan } from '../../services/billingService';
import { reasonCopy, showsPlans } from './accessReason';

export default function AccessAction({ reason, onClose, onPlans }) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const handleAction = async () => {
    if (showsPlans(reason)) return onPlans();
    if (reason === 'signIn' || reason === 'verify') {
      onClose?.();
      window.dispatchEvent(reason === 'verify'
        ? new CustomEvent('billing:open-account-email')
        : new CustomEvent('billing:open-auth', { detail: { mode: 'login' } }));
      return;
    }
    setChecking(true);
    setUnavailable(false);
    try {
      if (navigator.onLine) {
        // The number of seats is in the plan, not in the permissions.
        if (reason === 'seat') await rereadPlan();
        await authService.getPermissions();
      }
    } catch {
      // Keep the denial visible until the panel receives updated permissions.
    } finally {
      setChecking(false);
      setUnavailable(true);
    }
  };

  return (
    <div className="space-y-3">
      {unavailable && <p role="status" className="text-sm text-gray-600 dark:text-gray-300">{t('accessStillLocked')}</p>}
      <button type="button" disabled={checking} onClick={handleAction}
        className="w-full rounded-lg bg-wa-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
        {checking ? t('loading') : t(reasonCopy[reason][1])}
      </button>
    </div>
  );
}
