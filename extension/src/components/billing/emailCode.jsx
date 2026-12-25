import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { authService } from '../../services/authService';
import { authErrorCode, authErrorMessage, resendWaitLabel, retryAfterSeconds } from './authErrors';

export const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20';
export const LABEL_CLASS = 'block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1';
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_CLASS = 'text-[#4A2BC9] hover:underline disabled:opacity-60 dark:text-[#B9A8FF]';
const CODE_LENGTH = 6;

// Resend deadlines per address (the server's cooldown is per email across purposes).
const resendDeadlines = new Map();
// When the latest sign-up code of an address stops working.
const signUpCodes = new Map();
const emailKey = (value) => value.trim().toLowerCase();
const secondsUntil = (deadline, now = Date.now()) => Math.max(0, Math.ceil(((deadline || 0) - now) / 1000));

const sendCode = async (email, purpose, locale) => {
  const key = emailKey(email);
  try {
    const result = await authService.sendEmailCode({ email: email.trim(), purpose, locale });
    resendDeadlines.set(key, Date.now() + Math.ceil(result.resendAfterSeconds) * 1000);
    if (purpose === 'register') signUpCodes.set(key, Date.now() + (Number(result.expiresInSeconds) || 0) * 1000);
  } catch (error) {
    const wait = authErrorCode(error) === 'RESEND_COOLDOWN' ? retryAfterSeconds(error) : undefined;
    if (wait) resendDeadlines.set(key, Date.now() + wait * 1000);
    throw error;
  }
};

/**
 * Makes sure that the address has a sign-up code. A code sent a moment ago still works, so going
 * back and forth between the two steps sends no second email. Resolves to the seconds to wait when
 * the server sends no code yet, otherwise to 0.
 */
export const requestSignUpCode = async (email, locale) => {
  const key = emailKey(email);
  if (secondsUntil(resendDeadlines.get(key)) && secondsUntil(signUpCodes.get(key))) return 0;
  try {
    await sendCode(email, 'register', locale);
    return 0;
  } catch (error) {
    const wait = authErrorCode(error) === 'RESEND_COOLDOWN' ? secondsUntil(resendDeadlines.get(key)) : 0;
    if (!wait) throw error;
    return secondsUntil(signUpCodes.get(key)) ? 0 : wait;
  }
};

export const forgetSignUpCode = (email) => signUpCodes.delete(emailKey(email));

// Emails a code and counts down until the next one (contract §4.1 item 6).
const useCodeSender = ({ email, purpose, locale, onSendingChange }) => {
  const [sending, setSendingState] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  const key = email ? emailKey(email) : '';
  const currentKey = useRef(key);
  currentKey.current = key;
  const remaining = key ? secondsUntil(resendDeadlines.get(key), now) : 0;
  const setSending = (next) => {
    setSendingState(next);
    onSendingChange?.(next);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onSendingChange?.(false);
    };
  }, []);
  useEffect(() => setNow(Date.now()), [key]);
  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(timer);
  }, [remaining, now]);

  // Resolves to true once the code is on its way. onFailure gets errors for the shown address.
  const send = async (onFailure) => {
    const target = email.trim();
    const targetKey = emailKey(target);
    setSending(true);
    try {
      await sendCode(target, purpose, locale);
      return mounted.current;
    } catch (error) {
      if (mounted.current && currentKey.current === targetKey) onFailure(error);
      return false;
    } finally {
      if (mounted.current) {
        setNow(Date.now());
        setSending(false);
      }
    }
  };

  return { sending, remaining, send };
};

// Code field + "Send code" with the resend countdown.
export const CodeInput = ({ id, email, purpose, value, onChange, error, onError, onEmailError, t, locale, emailReadOnly, onSendingChange }) => {
  const { sending, remaining, send: sendTo } = useCodeSender({ email, purpose, locale, onSendingChange });
  const [sentTo, setSentTo] = useState(() => new Set());
  const key = email ? emailKey(email) : '';

  const send = async () => {
    if (!EMAIL_PATTERN.test((email || '').trim())) {
      if (emailReadOnly) onError(t('authGoogleEmailRequired'));
      else onEmailError(t('authErrorEmailInvalid'));
      return;
    }
    onError('');
    const sent = await sendTo((error) => {
      const message = authErrorMessage(t, error, 'sendCode');
      if (!emailReadOnly && authErrorCode(error) === 'EMAIL_TOO_LONG') onEmailError(message);
      else onError(message);
    });
    if (sent) setSentTo((previous) => new Set(previous).add(key));
  };

  const helpId = `${id}-help`;
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>
        {t('authCodeLabel')}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\s+/g, '').slice(0, 6))}
          placeholder="123456"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={helpId}
          className={INPUT_CLASS}
        />
        <button
          type="button"
          onClick={send}
          disabled={sending || remaining > 0}
          aria-label={sending ? t('authCodeSend') : undefined}
          className="flex-shrink-0 rounded-lg border border-[#5B3BEA] px-3 py-2 text-xs font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] disabled:opacity-60 dark:text-[#B9A8FF] dark:hover:bg-gray-700"
        >
          {sending ? (
            <Loader2 size={14} className="animate-spin" />
          ) : remaining > 0 ? (
            resendWaitLabel(t, remaining)
          ) : sentTo.has(key) ? (
            t('authCodeResend')
          ) : (
            t('authCodeSend')
          )}
        </button>
      </div>
      <p id={helpId} aria-live="polite" className={`mt-1 text-[11px] ${error ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
        {error || (sentTo.has(key) ? t('authCodeSentHint') : t('authCodeHint'))}
      </p>
    </div>
  );
};

/** Second step of sign-up. The six boxes are one input, so pasting and autofill work. */
export const SignUpCodeStep = ({
  id, email, value, onChange, onSubmit, onChangeEmail, onSignIn, onSendingChange, error, onError, busy, waiting, locale, t,
}) => {
  const { sending, remaining, send } = useCodeSender({ email, purpose: 'register', locale, onSendingChange });
  const helpId = `${id}-help`;

  const change = (event) => {
    const next = event.target.value.replace(/\D+/g, '').slice(0, CODE_LENGTH);
    onChange(next);
    if (next.length === CODE_LENGTH && next !== value) onSubmit(next);
  };
  const resend = async () => {
    onError('');
    const sent = await send((failure) => onError(authErrorMessage(t, failure, 'sendCode')));
    if (sent) onChange('');
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(value);
      }}
    >
      <label htmlFor={id} className="block text-sm text-[#16132B] dark:text-gray-100 [overflow-wrap:anywhere]">
        {t('authSignUpCodePrompt', { email })}
      </label>
      <fieldset disabled={busy} className="mt-4 space-y-3.5">
        <div>
          <div className="group relative grid grid-cols-6 gap-2">
            {Array.from({ length: CODE_LENGTH }, (_, index) => (
              <span
                key={index}
                aria-hidden="true"
                className={`flex h-12 items-center justify-center rounded-lg border bg-white text-xl font-semibold text-[#16132B] dark:bg-gray-900 dark:text-gray-100 ${
                  error ? 'border-[#B42318] dark:border-red-400' : 'border-gray-300 dark:border-gray-600'
                } ${index === Math.min(value.length, CODE_LENGTH - 1)
                  ? 'group-focus-within:border-[#5B3BEA] group-focus-within:ring-2 group-focus-within:ring-[#5B3BEA]/20' : ''}`}
              >
                {value[index] || ''}
              </span>
            ))}
            <input
              id={id}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={value}
              onChange={change}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={helpId}
              className="absolute inset-0 h-full w-full cursor-text opacity-0"
            />
          </div>
          <p id={helpId} aria-live="polite" className={`mt-1.5 text-[11px] ${error ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
            {error || t('authSignUpCodeHint')}
          </p>
        </div>
        <button
          type="submit"
          disabled={busy || sending || waiting}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          <span>{busy ? t('billingAuthSubmitting') : t('authSignUpCodeSubmit')}</span>
        </button>
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 pb-3 text-xs dark:border-gray-700">
          {remaining > 0 ? (
            <span className="text-gray-500 dark:text-gray-400">{resendWaitLabel(t, remaining)}</span>
          ) : (
            <button type="button" disabled={sending} onClick={resend} className={LINK_CLASS}>{t('authCodeResend')}</button>
          )}
          <button type="button" onClick={onChangeEmail} className={LINK_CLASS}>{t('authSignUpChangeEmail')}</button>
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {t('authSignUpCodeMissing')}{' '}
          <button type="button" onClick={onSignIn} className={LINK_CLASS}>{t('billingAuthSignInTab')}</button>
        </p>
      </fieldset>
    </form>
  );
};
