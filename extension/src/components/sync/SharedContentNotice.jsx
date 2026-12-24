import React, { useEffect, useRef, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { appStartupManager } from '../../services/appStartupManager';
import { authService } from '../../services/authService';
import { getCachedSubscriptionSnapshot } from '../../services/billingService';
import { isCloudSyncTurnedOn, setCloudSyncEnabled } from '../../services/syncTimeManager';
import { debugLogger } from '../../utils/debug';

/** Whether the workspace can share content with this person: a member, not the owner, on Business. */
const isBusinessMember = () => {
  const { user, tenant } = authService.getState()?.userAuth || {};
  if (!authService.isAuthenticated() || !user?.role || user.role === 'owner' || user.role === 'guest') return false;
  const plan = getCachedSubscriptionSnapshot();
  return plan?.effectivePlanCode === 'business' && plan.tenantId === tenant?.id && plan.features?.cloud_sync === true;
};

/** Tells a Business member why shared content is missing while Cloud Sync is off, and turns it on when asked. */
const SharedContentNotice = ({ onSynced }) => {
  const { t } = useTranslation();
  const [member, setMember] = useState(isBusinessMember);
  const [off, setOff] = useState(false);
  const [status, setStatus] = useState(''); // '' | 'running' | 'failed' | 'restart'
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const update = () => setMember(isBusinessMember());
    window.addEventListener('billing:subscription-updated', update);
    isCloudSyncTurnedOn().then((on) => { if (mounted.current) setOff(!on); });
    return () => {
      mounted.current = false;
      window.removeEventListener('billing:subscription-updated', update);
    };
  }, []);

  const turnOn = async () => {
    setStatus('running');
    try {
      await setCloudSyncEnabled(true);
    } catch (error) {
      debugLogger.error('Failed to turn on cloud sync:', error);
      if (mounted.current) setStatus('failed');
      return;
    }
    if (!mounted.current) return;
    // Signed in after this panel started as a guest: sync starts after a restart.
    if (appStartupManager.needsRestartForSync()) {
      setStatus('restart');
      return;
    }
    setOff(false);
    onSynced();
  };

  if (!member || !off) return null;

  return (
    <section aria-labelledby="shared-content-notice" className="flex items-start gap-3 rounded-2xl bg-[#F3F0FF] p-4 text-sm text-[#16132B] dark:bg-[#7C63F7]/15 dark:text-gray-100">
      <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-wa-green dark:text-[#B9A8FF]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 id="shared-content-notice" className="font-medium">{t('sharedContentOffTitle')}</h2>
        {status === 'restart' ? (
          <p role="status" className="mt-1">{t('cloudSyncRestartRequired')}</p>
        ) : (
          <>
            <p className="mt-1 text-gray-600 dark:text-gray-300">{t('sharedContentOffBody')}</p>
            {status === 'failed' && <p role="alert" className="mt-2 text-[#B42318] dark:text-red-300">{t('syncToggleFailed')}</p>}
            <button
              type="button"
              onClick={turnOn}
              disabled={status === 'running'}
              className="mt-3 rounded-xl bg-wa-green px-4 py-2 font-medium text-white disabled:opacity-60"
            >
              {t(status === 'running' ? 'sharedContentTurningOn' : 'sharedContentTurnOn')}
            </button>
          </>
        )}
      </div>
    </section>
  );
};

export default SharedContentNotice;
