import React, { useEffect, useRef, useState } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { SHARED_CONTENT_EVENT, appStartupManager } from '../../services/appStartupManager';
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

// The sync goes on when the page is left, so the notice finds it again on the way back.
let running = null;
// The session whose last try failed: the switch is on then, but the notice is still needed.
let failedSession = null;

const turnOnCloudSync = async () => {
  try {
    const result = await setCloudSyncEnabled(true);
    // Signed in or changed the account after this panel started: sync starts after a restart.
    if (result?.sessionChanged || appStartupManager.needsRestartForSync()) return 'restart';
    return result?.ran && result.sharedContentRead ? 'done' : 'failed';
  } catch (error) {
    debugLogger.error('Failed to turn on cloud sync:', error);
    return 'failed';
  }
};

/**
 * Tells a Business member why shared content is missing while Cloud Sync is off, and turns it on when
 * asked. onSynced reads the list of the page again, also when shared content arrives by itself.
 */
const SharedContentNotice = ({ onSynced }) => {
  const { t } = useTranslation();
  const [member, setMember] = useState(isBusinessMember);
  const [initial] = useState(() => {
    if (running) return 'running';
    return failedSession !== null && failedSession === authService.getSessionGeneration() ? 'failed' : '';
  });
  const [off, setOff] = useState(Boolean(initial));
  const [status, setStatus] = useState(initial); // '' | 'running' | 'failed' | 'restart' | 'done'
  const mounted = useRef(true);
  const refresh = useRef(onSynced);
  refresh.current = onSynced;

  const follow = async () => {
    const outcome = await running;
    if (!mounted.current) return;
    setStatus(outcome);
    if (outcome === 'done') refresh.current();
  };

  useEffect(() => {
    mounted.current = true;
    const update = () => setMember(isBusinessMember());
    const arrived = () => {
      failedSession = null;
      setStatus((current) => (current === 'failed' ? 'done' : current));
      refresh.current();
    };
    window.addEventListener('billing:subscription-updated', update);
    window.addEventListener(SHARED_CONTENT_EVENT, arrived);
    if (running) follow();
    else if (!initial) isCloudSyncTurnedOn().then((on) => { if (mounted.current) setOff(!on); });
    return () => {
      mounted.current = false;
      window.removeEventListener('billing:subscription-updated', update);
      window.removeEventListener(SHARED_CONTENT_EVENT, arrived);
    };
  }, []);

  const turnOn = () => {
    if (running) return;
    setStatus('running');
    const session = authService.getSessionGeneration();
    running = turnOnCloudSync().then((outcome) => {
      running = null;
      failedSession = outcome === 'failed' ? session : null;
      return outcome;
    });
    follow();
  };

  if (!member || !off) return null;

  const ended = status === 'done' || status === 'restart';
  const message = {
    running: 'sharedContentTurningOn', failed: 'sharedContentFailed', restart: 'cloudSyncRestartRequired', done: 'sharedContentDone',
  }[status];
  const Icon = status === 'done' ? Cloud : CloudOff;

  return (
    <section aria-labelledby="shared-content-notice" className="flex items-start gap-3 rounded-2xl bg-[#F3F0FF] p-4 text-sm text-[#16132B] dark:bg-[#7C63F7]/15 dark:text-gray-100">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-wa-green dark:text-[#B9A8FF]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 id="shared-content-notice" className={status === 'done' ? 'sr-only' : 'font-medium'}>{t(status === 'done' ? 'cloudSync' : 'sharedContentOffTitle')}</h2>
        {!ended && <p className="mt-1 text-gray-600 dark:text-gray-300">{t('sharedContentOffBody')}</p>}
        {/* Always there, so that screen readers announce each change. */}
        <p role="status" className={message ? `${status === 'done' ? '' : 'mt-2'} ${status === 'failed' ? 'text-[#B42318] dark:text-red-300' : ''}` : 'sr-only'}>
          {message ? t(message) : ''}
        </p>
        {status !== 'restart' && (
          <button
            type="button"
            onClick={status === 'done' ? () => setOff(false) : turnOn}
            aria-disabled={status === 'running'}
            className={`mt-3 rounded-xl bg-wa-green px-4 py-2 font-medium text-white ${status === 'running' ? 'opacity-60' : ''}`}
          >
            {t(status === 'done' ? 'close' : 'sharedContentTurnOn')}
          </button>
        )}
      </div>
    </section>
  );
};

export default SharedContentNotice;
