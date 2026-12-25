import { ApiError, RENEWAL_FAILED, SIGN_IN_CHANGED, WhatsAppNotConnectedError } from '@/lib/api';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

// Contract §4.1.1 string codes that have their own message.
const STRING_CODES = new Set([
  'INVALID_CODE',
  'CODE_EXPIRED',
  'TOO_MANY_ATTEMPTS',
  'RESEND_COOLDOWN',
  'PASSWORD_TOO_LONG',
  'EMAIL_TOO_LONG',
  'NAME_TOO_LONG',
  'EMAIL_CODE_UNAVAILABLE',
  'GOOGLE_TOKEN_INVALID',
  'GOOGLE_UNAVAILABLE',
  'GOOGLE_EMAIL_UNVERIFIED',
  'GOOGLE_ACCOUNT_CONFLICT',
  'GOOGLE_EMAIL_CODE_REQUIRED',
  'GOOGLE_LINK_REQUIRES_LOGIN',
  'GOOGLE_NOT_CONFIGURED',
  'INVALID_EMAIL',
  'EMAIL_IN_USE',
  'ACCOUNT_EMAIL_EXISTS',
  'ATTACH_REQUIRES_ADMIN',
]);

// Errors shown on the code field rather than above the form.
export const CODE_FIELD_ERRORS = new Set(['INVALID_CODE', 'CODE_EXPIRED', 'TOO_MANY_ATTEMPTS']);

export const authErrorCode = (err: unknown): string | number | undefined =>
  err instanceof ApiError ? err.code : undefined;

/** The text for a failed request of a signed-in person. */
export const requestErrorText = (t: Translate, err: unknown, fallback: string): string => {
  if (err instanceof ApiError && err.code === RENEWAL_FAILED) return t('auth.error.server');
  if (err instanceof ApiError && err.code === SIGN_IN_CHANGED) return t('auth.error.signInChanged');
  return err instanceof Error ? err.message : fallback;
};

/** A translatable message: rendered with t(key, vars) so it follows language changes. */
export interface Msg {
  key: string;
  vars?: Record<string, unknown>;
}

/** A message about a wait. Hourly and daily limits use the variant of the key with a clock. */
export function waitMsg(key: 'auth.error.RESEND_COOLDOWN' | 'login.resendIn', seconds: number): Msg {
  if (seconds < 120) return { key, vars: { seconds } };
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return { key: `${key}Time`, vars: { time: `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}` } };
}

/**
 * The message for an account sign-in error. `context` picks the meaning of the numeric statuses
 * that differ per endpoint (409 on register: email taken; 401 on login: wrong password).
 */
export function authErrorMsg(err: unknown, context: 'login' | 'register' | 'reset' | 'google' | 'code'): Msg {
  if (err instanceof WhatsAppNotConnectedError) return { key: 'auth.error.whatsappNotConnected' };
  if (!(err instanceof ApiError)) return { key: 'login.networkError' };
  const { code, status } = err;
  if (code === 'NETWORK_ERROR') return { key: 'login.networkError' };
  if (code === SIGN_IN_CHANGED) return { key: 'auth.error.signInChanged' };
  if (code === 'INVALID_RESPONSE') return { key: 'auth.error.server' };
  if (typeof code === 'string' && STRING_CODES.has(code)) {
    if (code === 'RESEND_COOLDOWN') {
      return err.retryAfterSeconds
        ? waitMsg('auth.error.RESEND_COOLDOWN', err.retryAfterSeconds)
        : { key: 'auth.error.rateLimited' };
    }
    return { key: `auth.error.${code}` };
  }
  if (status === 429) return { key: 'auth.error.rateLimited' };
  if (status === 403) return { key: 'auth.error.inactive' };
  if (code === 'INVALID_PURPOSE') return { key: 'auth.error.generic' };
  if (status === 401 && context === 'login') return { key: 'auth.error.wrongPassword' };
  if (status === 401 && context === 'google') return { key: 'auth.error.inactive' };
  if (status === 409) {
    if (context === 'register') return { key: 'auth.error.emailInUse' };
    if (context === 'google') return { key: 'auth.error.adminOnly' };
  }
  if (status === 400) {
    // The client checks the address and the password first; a 400 means the server disagreed.
    if (context === 'code') return { key: 'auth.error.emailInvalid' };
    return { key: 'auth.error.checkDetails' };
  }
  if (status >= 500) return { key: 'auth.error.server' };
  return { key: 'auth.error.generic' };
}
