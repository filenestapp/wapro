'use client';

import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { authErrorCode, authErrorMsg, waitMsg, type Msg } from '@/lib/authErrors';
import { useI18n } from '@/components/I18nProvider';
import { TextField, isValidEmail, linkButtonClass, apiLocale } from './ui';

// Resend cooldowns per address, kept across form switches on this page (the server's cooldown is
// per address across both purposes).
const cooldownUntil = new Map<string, number>();
const addressKey = (email: string) => email.trim().toLowerCase();
type Purpose = 'register' | 'reset_password';
// When the latest code of an address stops working, per purpose.
const sentCodes = new Map<string, number>();
const codeKey = (email: string, purpose: Purpose) => `${purpose}:${addressKey(email)}`;

/** Emails a code and remembers how long it works and when the next one can be requested. */
async function sendCode(email: string, purpose: Purpose, locale: string): Promise<number> {
  try {
    const result = await apiClient.sendEmailCode(email.trim(), purpose, locale);
    cooldownUntil.set(addressKey(email), Date.now() + (result.resendAfterSeconds || 60) * 1000);
    const lifetime = (result.expiresInSeconds || 600) * 1000;
    sentCodes.set(codeKey(email, purpose), Date.now() + lifetime);
    return lifetime;
  } catch (err) {
    const retry = (err as { retryAfterSeconds?: number })?.retryAfterSeconds;
    if (retry) cooldownUntil.set(addressKey(email), Date.now() + retry * 1000);
    throw err;
  }
}

/**
 * Makes sure that the address has a sign-up code. While the next code has to wait, a code sent
 * from this page still works, so going back and forth sends no second email.
 */
export async function requestSignUpCode(email: string, locale: string): Promise<void> {
  const works = () => (sentCodes.get(codeKey(email, 'register')) || 0) > Date.now();
  if (works() && (cooldownUntil.get(addressKey(email)) || 0) > Date.now()) return;
  try {
    await sendCode(email, 'register', locale);
  } catch (err) {
    if (authErrorCode(err) !== 'RESEND_COOLDOWN' || !works()) throw err;
  }
}

interface CodeFieldProps {
  email: string;
  purpose: Purpose;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  /** A message for the form, or null to clear it. */
  onError: (message: Msg | null) => void;
  /** The email is missing or invalid, so the form can mark that field. */
  onInvalidEmail: () => void;
  /** A new code was sent: the previous one no longer works. */
  onSent?: () => void;
  onSendingChange?: (sending: boolean) => void;
}

/** The 6-digit email code with its Send / Resend button (contract §4.1 item 6). */
export default function CodeField({ email, purpose, value, onChange, error, disabled, onError, onInvalidEmail, onSent, onSendingChange }: CodeFieldProps) {
  const { t, i18n } = useI18n();
  const [sending, setSending] = useState(false);
  const [announcement, setAnnouncement] = useState<{ address: string; msg: Msg } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // The address in the field now; a reply for another address is not shown.
  const currentEmail = useRef(email);
  currentEmail.current = email;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onSendingChange?.(false);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const until = cooldownUntil.get(addressKey(email)) || 0;
  const remaining = Math.max(0, Math.ceil((until - now) / 1000));
  const expiresAt = sentCodes.get(codeKey(email, purpose)) || 0;
  const sentHere = expiresAt > now;

  // Tick while a cooldown or a sent code is running.
  useEffect(() => {
    if (remaining <= 0 && !sentHere) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [remaining, sentHere]);

  // Say once when another code can be requested for the address in the field.
  const coolingFor = useRef<string | null>(null);
  useEffect(() => {
    const key = addressKey(email);
    if (remaining > 0) coolingFor.current = key;
    else if (coolingFor.current === key) {
      coolingFor.current = null;
      setAnnouncement({ address: key, msg: { key: 'auth.canResend' } });
    } else {
      coolingFor.current = null;
    }
  }, [remaining, email]);

  const send = async () => {
    if (!isValidEmail(email)) {
      onInvalidEmail();
      return;
    }
    const address = email.trim();
    const isCurrent = () => mounted.current && addressKey(currentEmail.current) === addressKey(address);
    setSending(true);
    onSendingChange?.(true);
    onError(null);
    try {
      const lifetime = await sendCode(address, purpose, apiLocale(i18n.language));
      if (!isCurrent()) return;
      onChange('');
      onSent?.();
      setAnnouncement({ address: addressKey(address), msg: { key: 'auth.codeSentTo', vars: { email: address, minutes: Math.round(lifetime / 60000) } } });
    } catch (err) {
      if (isCurrent()) onError(authErrorMsg(err, 'code'));
    } finally {
      if (mounted.current) {
        setNow(Date.now());
        setSending(false);
        onSendingChange?.(false);
      }
    }
  };

  const wait = waitMsg('login.resendIn', remaining);
  const label = sending
    ? t('login.sending')
    : remaining > 0
      ? t(wait.key, wait.vars)
      : sentHere
        ? t('login.resendCode')
        : t('auth.sendCode');

  return (
    <div>
      <TextField
        label={t('auth.codeLabel')}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        required
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        error={error}
        disabled={disabled}
        hint={sentHere
          ? t('auth.codeSentTo', { email: email.trim(), minutes: Math.max(1, Math.ceil((expiresAt - now) / 60000)) })
          : t('auth.codeHint')}
      />
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={send}
          disabled={disabled || sending || remaining > 0}
          className={`inline-flex items-center gap-1.5 tabular-nums ${linkButtonClass}`}
        >
          <RotateCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} aria-hidden="true" />
          {label}
        </button>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement && announcement.address === addressKey(email) ? t(announcement.msg.key, announcement.msg.vars) : ''}
      </p>
    </div>
  );
}
