import React, { useEffect, useRef, useState } from 'react';
import { X, MailCheck, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { authService } from '../../services/authService';
import { billingService, markEmailVerified } from '../../services/billingService';
import { EMAIL_VERIFICATION_REQUIRED_EVENT } from '../../services/apiClient';
import { authErrorCode, resendWaitLabel, retryAfterSeconds } from './authErrors';

// Contract §4.1 item 10 (#64, #72): verify the workspace's account email, or bind one when the
// workspace has none (a WhatsApp-only workspace). Opened by `billing:open-account-email` and by
// `billing:email-verification-required` (a gated request was refused on any transport; the billing
// service drops the cached lease for it). An open dialog keeps its state when more refusals come.

const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20';
const LABEL_CLASS = 'block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = /^\d{6}$/;
const FOCUSABLE_QUERY = 'button, input, [href], [tabindex]';

const ERROR_KEYS = {
  INVALID_CODE: 'authErrorInvalidCode',
  CODE_EXPIRED: 'authErrorCodeExpired',
  TOO_MANY_ATTEMPTS: 'authErrorTooManyAttempts',
  RESEND_COOLDOWN: 'authErrorResendCooldown',
  EMAIL_TOO_LONG: 'authErrorEmailTooLong',
  EMAIL_CODE_UNAVAILABLE: 'authErrorEmailCodeUnavailable',
  INVALID_EMAIL: 'authErrorEmailInvalid',
  EMAIL_IN_USE: 'accountEmailErrorInUse',
  ATTACH_REQUIRES_ADMIN: 'accountEmailErrorNeedsAdmin',
  ACCOUNT_EMAIL_EXISTS: 'accountEmailErrorExists',
};

export const accountEmailErrorMessage = (t, error) => {
  const code = authErrorCode(error);
  if (code && ERROR_KEYS[code]) return t(ERROR_KEYS[code]);
  if (error?.status === 429) return t('authErrorRateLimited');
  if (!error?.status && error instanceof TypeError) return t('authErrorNetwork');
  return t('accountEmailErrorFallback');
};

const AccountEmailModal = () => {
  const { t, currentLanguage } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  // 'loading' | 'verify' | 'bind' | 'done' | 'error' (the status could not be loaded)
  const [step, setStep] = useState('loading');
  const [status, setStatus] = useState(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // Each open or close takes a number; a reply for an older number is ignored.
  const attemptRef = useRef(0);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);
  const locale = String(currentLanguage || 'en');
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));

  // The workspace is verified: show it and reload entitlements and permissions.
  const finish = (next) => {
    markEmailVerified();
    setStatus(next);
    setStep('done');
    billingService.getSubscription().catch(() => null);
    authService.getPermissions().catch(() => null);
  };

  // Moving to another step (or another mailbox) starts a new challenge.
  const resetChallenge = () => {
    setCode('');
    setCodeSentTo('');
    setResendAt(0);
  };

  const load = async (attempt) => {
    setStep('loading');
    setStatus(null);
    resetChallenge();
    setErrorMsg('');
    try {
      const next = await authService.getAccountEmailStatus();
      if (attempt !== attemptRef.current) return;
      setStatus(next);
      if (next.emailVerified) {
        finish(next);
        return;
      }
      setStep('verify');
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      if (authErrorCode(error) === 'NO_ACCOUNT_EMAIL') {
        setStep('bind');
        return;
      }
      setStep('error');
      setErrorMsg(accountEmailErrorMessage(t, error));
    }
  };

  const openRef = useRef(false);
  openRef.current = isOpen;

  useEffect(() => {
    const open = (event) => {
      if (!authService.isAuthenticated()) return;
      // Background requests keep failing while the dialog is open; keep the user's progress.
      if (openRef.current && event?.type === EMAIL_VERIFICATION_REQUIRED_EVENT) return;
      attemptRef.current += 1;
      returnFocusRef.current = document.activeElement;
      setCode('');
      setCodeSentTo('');
      setEmail('');
      setBusy(false);
      setIsOpen(true);
      load(attemptRef.current);
    };
    // A response for the previous session or workspace must not land in this one.
    const sessionChanged = () => {
      attemptRef.current += 1;
      setIsOpen(false);
      setBusy(false);
    };
    window.addEventListener('billing:open-account-email', open);
    window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, open);
    window.addEventListener('auth:session-changed', sessionChanged);
    return () => {
      window.removeEventListener('billing:open-account-email', open);
      window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, open);
      window.removeEventListener('auth:session-changed', sessionChanged);
    };
  }, []);

  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(timer);
  }, [remaining, now]);

  const close = () => {
    attemptRef.current += 1;
    setIsOpen(false);
    setBusy(false);
    setErrorMsg('');
    const target = returnFocusRef.current;
    if (target && typeof target.focus === 'function') target.focus();
  };

  // Escape closes; Tab stays inside the dialog.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        close();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE_QUERY)].filter(
        (el) => !el.matches(':disabled') && el.getAttribute('tabindex') !== '-1',
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  useEffect(() => setErrorMsg(''), [currentLanguage]);

  // Focus the first field of each step, so keyboard and screen-reader users start inside.
  useEffect(() => {
    if (!isOpen || !dialogRef.current) return;
    const first = dialogRef.current.querySelector('input, [data-autofocus]') || dialogRef.current.querySelector('button');
    first?.focus();
  }, [isOpen, step]);

  if (!isOpen) return null;

  const sendCode = async () => {
    const attempt = attemptRef.current;
    const target = email.trim();
    if (step === 'bind' && !EMAIL_PATTERN.test(target)) {
      setErrorMsg(t('authErrorEmailInvalid'));
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      if (step === 'bind') {
        await authService.sendAttachEmailCode(target, locale);
        if (attempt !== attemptRef.current) return;
        setCodeSentTo(target.toLowerCase());
      } else {
        const next = await authService.sendAccountVerificationCode(locale);
        if (attempt !== attemptRef.current) return;
        setStatus(next);
        if (next.emailVerified) {
          finish(next);
          return;
        }
        setCodeSentTo(next.emailHint);
      }
      setResendAt(Date.now() + 60_000);
      setNow(Date.now());
      document.getElementById('wapro-account-email-code')?.focus();
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      const code = authErrorCode(error);
      const wait = code === 'RESEND_COOLDOWN' ? retryAfterSeconds(error) : undefined;
      if (wait) {
        setResendAt(Date.now() + wait * 1000);
        setNow(Date.now());
        document.getElementById('wapro-account-email-code')?.focus();
      }
      if (code === 'ACCOUNT_EMAIL_EXISTS') {
        load(attempt);
        return;
      }
      if (code === 'NO_ACCOUNT_EMAIL') {
        load(attempt);
        return;
      }
      setErrorMsg(accountEmailErrorMessage(t, error));
    } finally {
      if (attempt === attemptRef.current) setBusy(false);
    }
  };

  const confirm = async (event) => {
    event.preventDefault();
    const attempt = attemptRef.current;
    if (!CODE_PATTERN.test(code)) {
      setErrorMsg(t('authCodeInvalidFormat'));
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      const next = step === 'bind'
        ? await authService.confirmAttachEmail(email.trim(), code)
        : await authService.confirmAccountVerification(code);
      if (attempt !== attemptRef.current) return;
      finish(next);
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      const code = authErrorCode(error);
      // The workspace's account email changed meanwhile: show its current state.
      if (code === 'ACCOUNT_EMAIL_EXISTS' || code === 'NO_ACCOUNT_EMAIL') {
        load(attempt);
        return;
      }
      setErrorMsg(accountEmailErrorMessage(t, error));
    } finally {
      if (attempt === attemptRef.current) setBusy(false);
    }
  };

  // A code sent earlier (before the dialog was reopened) still works, so confirming does not need
  // a send in this dialog; after a send, the address must stay the one the code went to.
  const bindEmailChanged = step === 'bind' && codeSentTo && email.trim().toLowerCase() !== codeSentTo;
  const canConfirm = CODE_PATTERN.test(code) && (step !== 'bind' || EMAIL_PATTERN.test(email.trim())) && !bindEmailChanged;

  return (
    <div
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wapro-account-email-title"
    >
      <div ref={dialogRef} className="w-full max-w-md max-h-full overflow-y-auto rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#5B3BEA] text-white flex items-center justify-center">
              <MailCheck size={16} />
            </div>
            <h2 id="wapro-account-email-title" className="text-base font-semibold text-[#16132B] dark:text-gray-100">
              {step === 'bind' ? t('accountEmailBindTitle') : t('accountEmailVerifyTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t('close')}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          {step === 'loading' && (
            <div className="flex justify-center py-6" aria-live="polite">
              <Loader2 size={20} className="animate-spin text-[#5B3BEA]" aria-label={t('loading')} />
            </div>
          )}

          {step === 'error' && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-[#B42318] dark:text-red-300" role="alert">
                <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => load(attemptRef.current)}
                data-autofocus
                className="w-full rounded-lg border border-[#5B3BEA] px-4 py-2 text-sm font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] dark:text-[#B9A8FF] dark:hover:bg-gray-700"
              >
                {t('accountEmailRetry')}
              </button>
            </div>
          )}

          {step === 'done' && (
            <div className="flex items-start gap-2 rounded-lg bg-[#F3F0FF] dark:bg-[#7C63F7]/20 px-3 py-2.5 text-sm text-[#4A2BC9] dark:text-[#B9A8FF]" role="status">
              <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0" />
              <span>{t('accountEmailVerifiedNotice', { email: status?.emailHint || '' })}</span>
            </div>
          )}

          {(step === 'verify' || step === 'bind') && (
            <form onSubmit={confirm} className="space-y-4" noValidate>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {step === 'bind'
                  ? t('accountEmailBindIntro')
                  : t('accountEmailVerifyIntro', { email: status?.emailHint || '' })}
              </p>

              {step === 'bind' && (
                <div>
                  <label htmlFor="wapro-account-email-address" className={LABEL_CLASS}>
                    {t('billingAuthEmailLabel')}
                  </label>
                  <input
                    id="wapro-account-email-address"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@company.com"
                    className={INPUT_CLASS}
                  />
                </div>
              )}

              <div>
                <label htmlFor="wapro-account-email-code" className={LABEL_CLASS}>
                  {t('authCodeLabel')}
                </label>
                <div className="flex gap-2">
                  <input
                    id="wapro-account-email-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\s+/g, '').slice(0, 6))}
                    placeholder="123456"
                    aria-describedby="wapro-account-email-help"
                    className={INPUT_CLASS}
                  />
                  <button
                    type="button"
                    onClick={sendCode}
                    disabled={busy || remaining > 0}
                    className="flex-shrink-0 rounded-lg border border-[#5B3BEA] px-3 py-2 text-xs font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] disabled:opacity-60 dark:text-[#B9A8FF] dark:hover:bg-gray-700"
                  >
                    {remaining > 0
                      ? resendWaitLabel(t, remaining)
                      : codeSentTo ? t('authCodeResend') : t('authCodeSend')}
                  </button>
                </div>
                <p id="wapro-account-email-help" aria-live="polite" className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                  {codeSentTo && !bindEmailChanged ? t('authCodeSentHint') : t('authCodeHint')}
                </p>
              </div>

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-[#B42318] dark:text-red-300" role="alert">
                  <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !canConfirm}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#5B3BEA] hover:bg-[#4A2BC9] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {busy && <Loader2 size={14} className="animate-spin" />}
                {step === 'bind' ? t('accountEmailBindSubmit') : t('accountEmailVerifySubmit')}
              </button>
              {step === 'bind' && (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">{t('accountEmailBindPasswordHint')}</p>
              )}
            </form>
          )}

          {step === 'done' && (
            <button
              type="button"
              onClick={close}
              data-autofocus
              className="w-full rounded-lg bg-[#5B3BEA] hover:bg-[#4A2BC9] px-4 py-2.5 text-sm font-semibold text-white"
            >
              {t('close')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default AccountEmailModal;
