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

// What the last try gave is kept outside the page, which can be left and opened again meanwhile.
let running = null; // { on, outcome }: whether Cloud Sync was on before, and the promise of the outcome
let kept = null; // { status, session }: 'missing' or 'restart', until it is solved or closed

window.addEventListener(SHARED_CONTENT_EVENT, () => { if (kept?.status === 'missing') kept = null; });

const turnOnCloudSync = async () => {
  try {
    const result = await setCloudSyncEnabled(true);
    // Signed in or changed the account after this panel started: sync starts after a restart.
    if (result?.sessionChanged || appStartupManager.needsRestartForSync()) return 'restart';
    if (result?.ran && result.sharedContentRead) return 'done';
  } catch (error) {
    debugLogger.error('Failed to turn on cloud sync:', error);
  }
  return (await isCloudSyncTurnedOn()) ? 'missing' : 'failed';
};

const start = (on) => {
  const session = authService.getSessionGeneration();
  const outcome = turnOnCloudSync().then((status) => {
    running = null;
    kept = status === 'missing' || status === 'restart' ? { status, session } : null;
    return status;
  });
  running = { on, outcome };
};

const MESSAGES = {
  running: 'sharedContentTurningOn',
  retrying: 'syncing',
  failed: 'sharedContentNotTurnedOn',
  missing: 'sharedContentFailed',
  restart: 'cloudSyncRestartRequired',
  done: 'sharedContentDone',
};

/** Moves the focus to what follows an element that goes away. Hidden elements do not take it. */
const focusAfter = (element) => {
  const next = [...document.querySelectorAll('button, input, select, textarea, a[href]')].filter((candidate) => (
    !element.contains(candidate) && element.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING
  ));
  for (const candidate of next) {
    candidate.focus();
    if (document.activeElement === candidate) return;
  }
};

/**
 * Tells a Business member why shared content is missing while Cloud Sync is off, and turns it on when
 * asked. onSynced reads the list of the page again, also when shared content arrives by itself.
 */
const SharedContentNotice = ({ onSynced }) => {
  const { t } = useTranslation();
  const [member, setMember] = useState(isBusinessMember);
  // '' (Cloud Sync is off), a key of MESSAGES, or null for nothing to say
  const [status, setStatus] = useState(() => {
    if (running) return running.on ? 'retrying' : 'running';
    return kept?.session === authService.getSessionGeneration() ? kept.status : null;
  });
  const mounted = useRef(true);
  const section = useRef(null);
  const refresh = useRef(onSynced);
  refresh.current = onSynced;

  const follow = async () => {
    const outcome = await running.outcome;
    if (!mounted.current) return;
    setStatus(outcome);
    if (outcome === 'done') refresh.current();
  };

  useEffect(() => {
    mounted.current = true;
    const update = () => setMember(isBusinessMember());
    const arrived = ({ detail }) => {
      setStatus((current) => (current === 'missing' ? 'done' : current));
      if (detail?.changed) refresh.current();
    };
    window.addEventListener('billing:subscription-updated', update);
    window.addEventListener(SHARED_CONTENT_EVENT, arrived);
    if (running) {
      follow();
    } else {
      isCloudSyncTurnedOn().then((on) => {
        // Turned off again in the settings: what was kept is no longer true.
        if (!mounted.current || on || running) return;
        kept = null;
        setStatus('');
      });
    }
    return () => {
      mounted.current = false;
      window.removeEventListener('billing:subscription-updated', update);
      window.removeEventListener(SHARED_CONTENT_EVENT, arrived);
    };
  }, []);

  const turnOn = () => {
    if (running) return;
    const on = status === 'missing';
    start(on);
    setStatus(on ? 'retrying' : 'running');
    follow();
  };

  const close = () => {
    kept = null;
    focusAfter(section.current);
    setStatus(null);
  };

  if (!member || status === null) return null;

  const on = ['retrying', 'missing', 'done'].includes(status);
  const busy = status === 'running' || status === 'retrying';
  const ended = status === 'done' || status === 'restart';
  const failed = status === 'failed' || status === 'missing';
  const Icon = on ? Cloud : CloudOff;
  let action = 'sharedContentTurnOn';
  if (ended) action = 'close';
  else if (on) action = 'retry';

  return (
    <section ref={section} aria-labelledby="shared-content-notice" className="flex items-start gap-3 rounded-2xl bg-[#F3F0FF] p-4 text-sm text-[#16132B] dark:bg-[#7C63F7]/15 dark:text-gray-100">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-wa-green dark:text-[#B9A8FF]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 id="shared-content-notice" className={status === 'done' ? 'sr-only' : 'font-medium'}>{t(on ? 'sharedContentOn' : 'sharedContentOffTitle')}</h2>
        {!on && !ended && <p className="mt-1 text-gray-600 dark:text-gray-300">{t('sharedContentOffBody')}</p>}
        {/* Always there, so that screen readers announce each change. */}
        <p role="status" className={status ? `${status === 'done' ? '' : 'mt-2'} ${failed ? 'text-[#B42318] dark:text-red-300' : ''}` : 'sr-only'}>
          {status ? t(MESSAGES[status]) : ''}
        </p>
        <button
          type="button"
          onClick={ended ? close : turnOn}
          aria-disabled={busy}
          className={`mt-3 rounded-xl bg-wa-green px-4 py-2 font-medium text-white ${busy ? 'opacity-60' : ''}`}
        >
          {t(action)}
        </button>
      </div>
    </section>
  );
};

export default SharedContentNotice;
