import React, { useEffect, useRef, useState } from 'react';
import { Link2, Link2Off, Loader2 } from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import { useConnection } from '../hooks/useAccess';
import { getCover } from '../services/access';
import { appStartupManager } from '../services/appStartupManager';
import { authService } from '../services/authService';
import { openSignIn } from '../services/auth/seatRefusal';
import { getOpenNumber } from '../services/auth/sessionStore';

const REASONS = {
  SEAT_LIMIT_REACHED: 'authSeatsFull',
  SEAT_DISABLED: 'authSeatDisabled',
  WHATSAPP_MISMATCH: 'authWhatsAppMismatch',
  WORKSPACE_INACTIVE: 'authWorkspaceInactive',
  CONNECTING: 'accessConnecting',
  SWITCHING: 'accessSwitching',
  CHANGED_ELSEWHERE: 'accessChangedElsewhere',
  NOT_SAVED: 'accessNotSaved',
};
const TITLES = { CONNECTING: 'accessConnectingTitle', SWITCHING: 'accessSwitchingTitle', CHANGED_ELSEWHERE: 'accessChangedTitle', NOT_SAVED: 'accessNotSavedTitle' };

/** The way back to the account that was used before, if there is one. Else the person is signed out. */
export const giveUpAccount = () => appStartupManager.giveUpSignIn({ id: getOpenNumber() });

/** Tries to connect the account now. */
export function useTryAgain() {
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const tryAgain = async () => {
    setBusy(true);
    await appStartupManager.tryToConnect();
    if (mounted.current) setBusy(false);
    return mounted.current;
  };
  return [busy, tryAgain];
}

/** The page instead of the content while the account cannot be used with the open number. */
export default function AccountCover({ cover, mayBuySeats, onClose }) {
  const { t } = useTranslation();
  const [busy, tryAgain] = useTryAgain();
  const connection = useConnection();
  const [failed, setFailed] = useState(false);
  const titleRef = useRef(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  useEffect(() => setFailed(false), [cover]);
  useEffect(() => {
    // The panel has no close button. An open dialog comes first and handles the key itself.
    const leave = (event) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], [role="dialog"], .fixed.inset-0')) onClose?.();
    };
    // Before the dialog has closed itself.
    window.addEventListener('keydown', leave, true);
    return () => window.removeEventListener('keydown', leave, true);
  }, [onClose]);

  const retry = async () => {
    setFailed(false);
    if (await tryAgain()) setFailed(getCover() !== null);
  };

  const changed = cover === 'CHANGED_ELSEWHERE';
  const notSaved = cover === 'NOT_SAVED';
  const connecting = cover === 'CONNECTING';
  const asked = connecting && connection === 'asked';
  // Before the number is known, and while the first try runs, there is nothing to decide.
  const waits = cover === 'SWITCHING' || (connecting && (!getOpenNumber() || connection === 'connecting'));
  const Icon = connecting || cover === 'SWITCHING' ? Link2 : Link2Off;
  const buy = cover === 'SEAT_LIMIT_REACHED' && mayBuySeats;
  const primary = 'btn-primary inline-flex items-center gap-2 disabled:opacity-60';
  const plain = 'rounded-lg p-2 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green disabled:opacity-60';

  return (
    <main className="flex h-full w-full items-center justify-center overflow-y-auto bg-white p-5 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <section className="max-w-md text-center" aria-labelledby="account-cover-title">
        <Icon size={28} className="mx-auto mb-4 text-wa-green" aria-hidden="true" />
        <h1 id="account-cover-title" ref={titleRef} tabIndex={-1} className="text-lg font-semibold outline-none">
          {t(TITLES[cover] || 'accessRefusedTitle')}
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t(REASONS[cover], { account: authService.getAccountName() })}</p>
        {connecting && !waits && (
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t(asked ? 'accessAsked' : 'accessWaiting')}</p>
        )}
        {cover !== 'SWITCHING' && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t('accessStopped')}</p>}
        {waits && <Loader2 size={18} className="mx-auto mt-4 animate-spin text-wa-green" aria-hidden="true" />}
        <p role="status" className="mt-2 min-h-5 text-sm text-[#B42318] dark:text-red-300">{failed && t('accessStillRefused')}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm">
          {waits || notSaved ? null : asked ? (
            <button type="button" onClick={() => appStartupManager.askAgain()} className={primary}>{t('accessContinue')}</button>
          ) : changed ? (
            <button type="button" onClick={() => window.location.reload()} className={primary}>{t('accessReload')}</button>
          ) : (
            <>
              {buy && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail: { code: 'SEAT_LIMIT_REACHED' } }))}
                  className={primary}
                >
                  {t('accessBuySeats')}
                </button>
              )}
              <button type="button" disabled={busy} onClick={retry} className={buy ? 'btn-secondary inline-flex items-center gap-2 disabled:opacity-60' : primary}>
                {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {t('accountEmailRetry')}
              </button>
            </>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 text-sm">
          {!changed && cover !== 'SWITCHING' && getOpenNumber() && (
            <>
              {!notSaved && <button type="button" disabled={busy} onClick={() => openSignIn()} className={plain}>{t('accessOtherAccount')}</button>}
              {authService.hasFormerSession() ? (
                <button type="button" disabled={busy} onClick={() => void giveUpAccount()} className={plain}>{t('accessGoBack')}</button>
              ) : null}
              <button type="button" disabled={busy} onClick={() => authService.logout()} className={plain}>{t('billingSignOut')}</button>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
