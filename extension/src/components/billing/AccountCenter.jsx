import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { UserCircle, LogOut, RefreshCw, X } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { hasPaidPro } from './BusinessUpgrade';
import { BUSINESS_PRICES } from './SignUpPlan';
import { formatBytes } from '../../utils/formatBytes';

const button = 'inline-flex items-center justify-center gap-2 rounded-lg p-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-wa-green';
const secondary = button + ' text-wa-green-dark hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:hover:bg-gray-700';
const muted = 'text-gray-600 dark:text-gray-300';
const plans = { free: 'billingFreePlan', pro: 'billingProPlan', business: 'billingBusinessPlan' };
const roles = { owner: 'accountCenterOwner', admin: 'accountCenterAdmin', user: 'accountCenterMember' };

export const planLabel = (t, code) => t(Object.hasOwn(plans, code) ? plans[code] : 'accountCenterUnavailable');
export const usageCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

/** What the files of the workspace take, or null if that is unknown or the workspace has no cloud storage. */
export const storageUsage = snapshot => {
  const used = usageCount(snapshot?.storageUsedBytes);
  const limit = usageCount(snapshot?.storageLimitMb) * 1024 * 1024;
  if (used === null || !limit || (!used && snapshot.features?.cloud_media !== true)) return null;
  // Rounding never makes the storage look full before it is.
  const round = used >= limit ? Math.ceil : Math.floor;
  return { text: `${formatBytes(used, round)} / ${formatBytes(limit)}`, percent: Math.min(100, Math.floor(used / limit * 100)) };
};

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={muted}>{label}</dt>
      <dd className="min-w-0 font-medium text-right">{children}</dd>
    </div>
  );
}

function useEmail({ session, offline, reload }) {
  const [email, setEmail] = useState(null);
  const { generation, snapshot } = session;
  const gated = Boolean(snapshot?.emailVerificationRequired);
  useEffect(() => {
    if (offline) return;
    let current = true;
    const apply = next => {
      if (current && authService.isAuthenticated() && generation === authService.getSessionGeneration()) setEmail(next);
    };
    authService.getAccountEmailStatus().then(apply, error => {
      apply(error?.code === 'NO_ACCOUNT_EMAIL' ? { missing: true } : { failed: true });
    });
    return () => { current = false; };
  }, [generation, offline, reload, gated]);
  return email;
}

function accessReason(snapshot, effective, expired, offline) {
  if (snapshot.emailVerificationRequired) return 'accountCenterRequiresVerification';
  if (snapshot.seatOverLimit) return 'accessSeatOverLimit';
  if (expired) return 'accountCenterExpired';
  if (!effective || !snapshot.planCode || snapshot.planCode === effective) return null;
  if (offline) return 'accountCenterOfflineAccess';
  if (['past_due', 'unpaid', 'incomplete', 'incomplete_expired'].includes(snapshot.status)) return 'accountCenterPayment';
  if (snapshot.status === 'canceled') return 'accountCenterCanceled';
  return 'accountCenterLimited';
}

// A name that the workspace owner can change in place.
function NameRow({ label, editLabel, value, field, session, rename }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const edit = useRef(null);
  const id = 'account-center-' + field;
  const editing = draft !== null;
  const wasEditing = useRef(false);
  const failed = useRef(false);

  useLayoutEffect(() => {
    if (editing) {
      input.current.focus();
      input.current.select();
    } else if (wasEditing.current) edit.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  // The field is disabled while saving, which drops its focus.
  useLayoutEffect(() => {
    if (saving || !failed.current) return;
    failed.current = false;
    input.current?.focus();
  }, [saving]);

  const stop = () => { setDraft(null); setError(''); };
  const save = async event => {
    event.preventDefault();
    if (saving) return;
    const name = draft.trim();
    if (!name) return setError('accountCenterNameRequired');
    if (name === value) return stop();
    setSaving(true);
    setError('');
    try {
      const names = await authService.updateProfile({ [field]: name });
      rename(names);
      stop();
    } catch (failure) {
      failed.current = true;
      setError({ NAME_TOO_LONG: 'authErrorNameTooLong', OWNER_REQUIRED: 'accountCenterOwnerOnly' }[failure?.code]
        || 'accountCenterNameFailed');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <Row label={label}>
        <span dir="auto">{value || t('accountCenterUnavailable')}</span>
        {session.role === 'owner' && (
          <button type="button" ref={edit} aria-label={editLabel} onClick={() => setDraft(value || '')}
            className="ml-2 text-xs font-semibold text-wa-green-dark underline dark:text-[#B9A8FF]">
            {t('accountCenterEdit')}
          </button>
        )}
      </Row>
    );
  }
  return (
    <div>
      <dt className={muted}><label htmlFor={id}>{label}</label></dt>
      <dd className="mt-1">
        <form onSubmit={save} noValidate>
          <input
            id={id} ref={input} type="text" dir="auto" value={draft} maxLength={255} disabled={saving}
            onChange={event => { setDraft(event.target.value); setError(''); }}
            onKeyDown={event => {
              // Escape leaves the field, not the whole panel.
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); }
            }}
            aria-invalid={error ? true : undefined} aria-describedby={error ? id + '-error' : undefined}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20 dark:border-gray-600 dark:bg-gray-900"
          />
          {error && <p id={id + '-error'} role="alert" className="mt-1 text-xs text-[#B42318] dark:text-red-300">{t(error)}</p>}
          <div className="mt-1 flex justify-end gap-1">
            <button type="button" className={secondary} disabled={saving} onClick={stop}>{t('accountCenterCancel')}</button>
            <button type="submit" className={secondary} disabled={saving}>{t('accountCenterSave')}</button>
          </div>
        </form>
      </dd>
    </div>
  );
}

export default function AccountCenter({ account, onPlan }) {
  const { t, currentLanguage } = useTranslation();
  const { session, close, offline, refresh, rename } = account;
  const dialog = useRef(null);
  const refreshButton = useRef(null);
  const email = useEmail(account);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  const unknown = t('accountCenterUnavailable');
  const snapshot = session.snapshot || {};
  const failed = session.failed || email?.failed;
  const updating = !session.fresh || !email;
  const storage = storageUsage(snapshot);
  const number = value => usageCount(value)?.toLocaleString(currentLanguage) ?? unknown;
  const trial = snapshot.status === 'trialing' || (snapshot.status === 'expired' && Boolean(snapshot.trialEndsAt));
  const end = trial ? snapshot.trialEndsAt : snapshot.currentPeriodEnd;
  const date = typeof end === 'string' ? Date.parse(end) : NaN;
  const days = Math.max(0, Math.ceil((date - Date.now()) / 86_400_000));
  const expired = trial && (days === 0 || snapshot.status === 'expired');
  const effective = account.effectivePlan;
  const owner = session.role === 'owner';
  const canUpgrade = !snapshot.seatOverLimit && effective !== 'business' && snapshot.planCode !== 'business';
  const [price, period] = BUSINESS_PRICES[hasPaidPro(snapshot) && snapshot.billingInterval === 'year' ? 'year' : 'month'];
  const reason = accessReason(snapshot, effective, expired, account.offlineAccess);
  const verify = email?.missing || email?.emailVerified === false || snapshot.emailVerificationRequired;
  const status = typeof email?.emailVerified === 'boolean'
    ? t(email.emailVerified ? 'accountCenterVerified' : 'accountCenterUnverified') : unknown;
  const address = email?.missing ? t('accountCenterNoEmail') : email?.emailHint || session.ownerEmail || unknown;

  return (
    <dialog
      ref={dialog}
      lang={currentLanguage}
      aria-labelledby="account-center-title"
      onCancel={close}
      onClick={event => { if (event.target === dialog.current) close(); }}
      className="fixed inset-y-0 left-auto right-0 m-0 h-full max-h-full w-full max-w-md overflow-y-auto rounded-l-2xl bg-white text-sm text-[#16132B] shadow-xl backdrop:bg-black/40 dark:bg-gray-800 dark:text-gray-100"
    >
      <aside className="min-h-full p-4 space-y-4 [overflow-wrap:anywhere] tabular-nums">
        <header className="flex items-center gap-2">
          <UserCircle size={22} aria-hidden="true" className="text-wa-green dark:text-[#B9A8FF]" />
          <h2 id="account-center-title" className="flex-1 text-lg font-semibold">{t('accountCenterTitle')}</h2>
          <button
            type="button" ref={refreshButton}
            className={secondary + ' aria-disabled:opacity-50'} aria-disabled={offline}
            onClick={offline ? undefined : refresh}
            aria-label={t('accountCenterRefresh')} title={t('accountCenterRefresh')}
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
          <button type="button" className={secondary} onClick={close} aria-label={t('close')}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {(offline || failed || updating) && (
          <div role="status" className="flex items-center justify-between gap-2 rounded-lg bg-gray-100 px-3 py-2 text-xs dark:bg-gray-700">
            <span>{t(offline ? 'accountCenterOffline' : failed ? 'accountCenterError' : 'accountCenterUpdating')}</span>
            {!offline && failed && (
              <button type="button" className={secondary + ' shrink-0'} onClick={() => {
                refreshButton.current.focus();
                refresh();
              }}>
                {t('accountEmailRetry')}
              </button>
            )}
          </div>
        )}
        <section className="rounded-xl bg-[#F3F0FF] dark:bg-[#7C63F7]/15 p-3 space-y-2">
          <h3 className={muted + ' text-xs font-medium'}>{t('accountCenterEmail')}</h3>
          <div className="font-semibold" dir="auto">{address}</div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            {!email?.missing && (status !== unknown || address !== unknown) && (
              <span className="text-wa-green-dark dark:text-[#B9A8FF]">
                {status === unknown ? t('accountCenterVerificationUnavailable') : status}
              </span>
            )}
            {verify && <button type="button" className={secondary + ' underline'} onClick={() => {
              dialog.current.close();
              window.dispatchEvent(new CustomEvent('billing:open-account-email'));
            }}>{t(email?.missing ? 'accountEmailBindTitle' : 'accountEmailVerifyCta')}</button>}
          </div>
          <dl className="space-y-1 border-t border-wa-green/20 pt-2">
            <NameRow label={t('accountCenterWorkspace')} editLabel={t('accountCenterEditWorkspace')} field="workspaceName"
              value={session.workspace} session={session} rename={rename} />
            {/* A seat's name is its WhatsApp alias, not an account name. */}
            {session.role === 'owner' && (
              <NameRow label={t('accountCenterName')} editLabel={t('accountCenterEditName')} field="displayName"
                value={session.name} session={session} rename={rename} />
            )}
            <Row label={t('accountCenterRole')}>{Object.hasOwn(roles, session.role) ? t(roles[session.role]) : session.role || unknown}</Row>
          </dl>
        </section>
        <dl className="space-y-2">
          <Row label={t('accountCenterPlan')}>{planLabel(t, snapshot.planCode)}</Row>
          <Row label={t('accountCenterAccess')}><strong>{planLabel(t, effective)}</strong></Row>
          {(trial || snapshot.currentPeriodEnd || (snapshot.planCode && snapshot.planCode !== 'free')) && (
            <Row label={t(trial ? 'accountCenterTrialEnd' : 'accountCenterPeriodEnd')}>
              {Number.isFinite(date) ? new Date(date).toLocaleDateString(currentLanguage, { dateStyle: 'medium' }) : unknown}
            </Row>
          )}
          {trial && <Row label={t('accountCenterDays')}>{number(days)}</Row>}
        </dl>
        {reason && <p className="text-xs font-medium text-amber-800 dark:text-amber-300">{t(reason)}</p>}
        <section className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
          <h3 className="font-semibold">{t('billingCreditsLabel')}</h3>
          <dl className="grid grid-cols-3 gap-2">
            {['Used', 'Limit', 'Remaining'].map(key => (
              <div key={key} className="rounded-lg bg-gray-50 p-2 dark:bg-gray-900">
                <dt className={muted + ' text-xs'}>{t('accountCenter' + key)}</dt>
                <dd className="mt-1 font-semibold">{number(snapshot['aiCredits' + key])}</dd>
              </div>
            ))}
          </dl>
          <dl className="space-y-1">
            <Row label={t('accountCenterSeats')}>{number(snapshot.seatsUsed)} / {number(snapshot.seatLimit)}</Row>
            {storage && <Row label={t('billingStorageLabel')}>{storage.text}</Row>}
          </dl>
        </section>
        {owner ? canUpgrade && (
          <section className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
            <h3 className="font-semibold">{t('billingSelectBusiness')}</h3>
            <p className={muted + ' text-xs'}>{t('upgradeSummary', { price: price + t(period) })}</p>
            <button type="button" className={button + ' w-full bg-[#5B3BEA] hover:bg-[#4A2BC9] text-white'} onClick={() => onPlan({ planCode: 'business' })}>
              {t('billingSelectBusiness')}
            </button>
          </section>
        ) : !snapshot.seatOverLimit && <p className={muted + ' border-t border-gray-200 pt-3 dark:border-gray-700'}>{t('upgradeOwnerOnly')}</p>}
        <footer className="flex flex-wrap justify-between gap-2">
          {owner && !snapshot.seatOverLimit && (
            <button type="button" className={secondary} onClick={() => onPlan()}>
              {t(!trial && account.managePlan ? 'billingManageCta' : 'upgradeSubscribePro')}
            </button>
          )}
          <button type="button" className={secondary} onClick={() => authService.logout()}>
            <LogOut size={16} aria-hidden="true" />{t('billingSignOut')}
          </button>
        </footer>
      </aside>
    </dialog>
  );
}
