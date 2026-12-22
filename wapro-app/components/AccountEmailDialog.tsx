'use client';

import { useEffect, useRef, useState } from 'react';
import { MailCheck, X } from 'lucide-react';
import { apiClient, type AccountEmailStatus } from '@/lib/api';
import { authErrorCode, authErrorMsg, waitMsg, type Msg } from '@/lib/authErrors';
import { useI18n } from '@/components/I18nProvider';
import { ErrorBox, NoticeBox, PrimaryButton, TextField, apiLocale, isValidEmail, linkButtonClass } from '@/components/auth/ui';

// Contract §4.1 item 10 (#64, #72): a gated request answered 403 EMAIL_VERIFICATION_REQUIRED opens
// this dialog. It verifies the workspace's account email, or binds one when the workspace has none
// (a WhatsApp-only workspace). Polling keeps hitting the gate while it is open, so an open dialog
// keeps its state; once verified, closing reloads the page so the refused data loads again.

type Step = 'loading' | 'verify' | 'bind' | 'done' | 'error';

export default function AccountEmailDialog() {
  const { t, i18n } = useI18n();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('loading');
  const [status, setStatus] = useState<AccountEmailStatus | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Msg | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // Each open or close takes a number; a reply for an older number is ignored.
  const attempt = useRef(0);
  const openRef = useRef(false);
  openRef.current = open;
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const wait = waitMsg('login.resendIn', remaining);

  const load = async (current: number) => {
    setStep('loading');
    setStatus(null);
    // A new step (or mailbox) starts a new challenge.
    setCode('');
    setSentTo('');
    setResendAt(0);
    setError(null);
    try {
      const next = await apiClient.getAccountEmailStatus();
      if (current !== attempt.current) return;
      setStatus(next);
      setStep(next.emailVerified ? 'done' : 'verify');
    } catch (err) {
      if (current !== attempt.current) return;
      if (authErrorCode(err) === 'NO_ACCOUNT_EMAIL') {
        setStep('bind');
        return;
      }
      setStep('error');
      setError(authErrorMsg(err, 'code'));
    }
  };

  useEffect(() => {
    const onRequired = () => {
      if (!apiClient.isAuthenticated() || openRef.current) return;
      returnFocus.current = document.activeElement;
      attempt.current += 1;
      setEmail('');
      setCode('');
      setSentTo('');
      setBusy(false);
      setOpen(true);
      load(attempt.current);
    };
    window.addEventListener('wapro-email-verification-required', onRequired);
    return () => window.removeEventListener('wapro-email-verification-required', onRequired);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(timer);
  }, [remaining, now]);

  // Focus the first field of each step; Tab stays inside the dialog.
  useEffect(() => {
    if (!open || !dialogRef.current) return;
    const first = dialogRef.current.querySelector<HTMLElement>('input, [data-autofocus]') || dialogRef.current.querySelector<HTMLElement>('button');
    first?.focus();
  }, [open, step]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button, input')].filter((el) => !(el as HTMLButtonElement).disabled);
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
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, step]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  function close() {
    attempt.current += 1;
    if (step === 'done') {
      // Reload what the gate refused (chats, contacts) now that the workspace is verified.
      window.location.reload();
      return;
    }
    setOpen(false);
    setBusy(false);
    const target = returnFocus.current as HTMLElement | null;
    target?.focus?.();
  }

  const sendCode = async () => {
    const current = attempt.current;
    const target = email.trim();
    if (step === 'bind' && !isValidEmail(target)) {
      setError({ key: 'auth.error.emailInvalid' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (step === 'bind') {
        await apiClient.sendAttachEmailCode(target, apiLocale(i18n.language));
        if (current !== attempt.current) return;
        setSentTo(target.toLowerCase());
      } else {
        const next = await apiClient.sendAccountVerificationCode(apiLocale(i18n.language));
        if (current !== attempt.current) return;
        setStatus(next);
        if (next.emailVerified) {
          setStep('done');
          return;
        }
        setSentTo(next.emailHint);
      }
      setResendAt(Date.now() + 60_000);
      setNow(Date.now());
      codeInput.current?.focus();
    } catch (err) {
      if (current !== attempt.current) return;
      const code = authErrorCode(err);
      const retry = (err as { retryAfterSeconds?: number })?.retryAfterSeconds;
      if (code === 'RESEND_COOLDOWN' && retry) {
        setResendAt(Date.now() + retry * 1000);
        setNow(Date.now());
        codeInput.current?.focus();
      }
      if (code === 'ACCOUNT_EMAIL_EXISTS' || code === 'NO_ACCOUNT_EMAIL') {
        load(current);
        return;
      }
      setError(authErrorMsg(err, 'code'));
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    const current = attempt.current;
    if (!/^\d{6}$/.test(code)) {
      setError({ key: 'auth.error.INVALID_CODE' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = step === 'bind'
        ? await apiClient.confirmAttachEmail(email.trim(), code)
        : await apiClient.confirmAccountVerification(code);
      if (current !== attempt.current) return;
      setStatus(next);
      setStep('done');
    } catch (err) {
      if (current !== attempt.current) return;
      const code = authErrorCode(err);
      // The workspace's account email changed meanwhile: show its current state.
      if (code === 'ACCOUNT_EMAIL_EXISTS' || code === 'NO_ACCOUNT_EMAIL') {
        load(current);
        return;
      }
      setError(authErrorMsg(err, 'code'));
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  };

  const bindEmailChanged = step === 'bind' && sentTo !== '' && email.trim().toLowerCase() !== sentTo;

  return (
    <div
      className="fixed inset-0 bg-[#16132B]/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-email-title"
    >
      <div ref={dialogRef} className="bg-white rounded-2xl border border-[#E8E6F2] shadow-xl max-w-md w-full max-h-full overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F3F0FF] text-[#5B3BEA] flex items-center justify-center">
              <MailCheck className="w-5 h-5" />
            </div>
            <h3 id="account-email-title" className="text-base font-semibold text-[#16132B]">
              {step === 'bind' ? t('accountEmail.bindTitle') : t('accountEmail.verifyTitle')}
            </h3>
          </div>
          <button type="button" onClick={close} aria-label={t('accountEmail.close')} className="p-1.5 rounded-lg text-[#6B6882] hover:bg-[#F5F3FC]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'loading' && <p className="text-sm text-[#46435C]" role="status">{t('accountEmail.loading')}</p>}

        {step === 'error' && (
          <div className="space-y-4">
            {error && <ErrorBox>{t(error.key, error.vars)}</ErrorBox>}
            <button type="button" onClick={() => load(attempt.current)} data-autofocus className={linkButtonClass}>
              {t('accountEmail.retry')}
            </button>
          </div>
        )}

        {step === 'done' && (
          <div className="space-y-4">
            <NoticeBox>{t('accountEmail.verified', { email: status?.emailHint || '' })}</NoticeBox>
            <button type="button" onClick={close} data-autofocus className={linkButtonClass}>{t('accountEmail.close')}</button>
          </div>
        )}

        {(step === 'verify' || step === 'bind') && (
          <form onSubmit={confirm} className="space-y-4" noValidate>
            <p className="text-sm text-[#46435C] leading-relaxed">
              {step === 'bind' ? t('accountEmail.bindIntro') : t('accountEmail.verifyIntro', { email: status?.emailHint || '' })}
            </p>
            {step === 'bind' && (
              <TextField
                label={t('auth.emailLabel')}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
              />
            )}
            <div>
              <TextField
                ref={codeInput}
                label={t('auth.codeLabel')}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                hint={sentTo && !bindEmailChanged ? t('accountEmail.codeSent') : t('auth.codeHint')}
              />
              <div className="mt-2 flex justify-end">
                <button type="button" onClick={sendCode} disabled={busy || remaining > 0} className={`tabular-nums ${linkButtonClass}`}>
                  {remaining > 0 ? t(wait.key, wait.vars) : sentTo ? t('login.resendCode') : t('auth.sendCode')}
                </button>
              </div>
            </div>
            {error && <ErrorBox>{t(error.key, error.vars)}</ErrorBox>}
            <PrimaryButton busy={busy} disabled={code.length !== 6 || (step === 'bind' && !isValidEmail(email)) || bindEmailChanged}>
              {step === 'bind' ? t('accountEmail.bindSubmit') : t('accountEmail.verifySubmit')}
            </PrimaryButton>
            {step === 'bind' && <p className="text-xs text-[#6B6882]">{t('accountEmail.bindPasswordHint')}</p>}
          </form>
        )}
      </div>
    </div>
  );
}
