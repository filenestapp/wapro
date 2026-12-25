import React from 'react';
import { useTranslation } from '../hooks/useTranslation';
import { useConnection } from '../hooks/useAccess';
import { appStartupManager } from '../services/appStartupManager';
import { giveUpAccount, useTryAgain } from './AccountCover';

/** Says that the account is not connected to the number yet, and what the person can do. */
export default function ConnectionBanner() {
  const { t } = useTranslation();
  const connection = useConnection();
  const [busy, tryAgain] = useTryAgain();
  const asked = connection === 'asked';
  if (!asked && connection !== 'waiting') return null;

  const button = 'rounded px-2 py-1 font-semibold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green disabled:opacity-60';
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span role="status" className="min-w-0 flex-1">{t(asked ? 'accessAsked' : 'accessWaiting')}</span>
      {asked ? (
        <span>
          <button type="button" onClick={() => appStartupManager.askAgain()} className={button}>{t('accessContinue')}</button>
          <button type="button" onClick={() => void giveUpAccount()} className={button}>{t('cancel')}</button>
        </span>
      ) : (
        <button type="button" disabled={busy} onClick={() => void tryAgain()} className={button}>{t('accountEmailRetry')}</button>
      )}
    </div>
  );
}
