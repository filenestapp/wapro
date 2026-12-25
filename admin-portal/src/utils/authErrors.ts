import type { IntlShape } from 'react-intl';
import { ApiError } from '../services/api';

// Contract §4.1.1 string codes plus client-side codes, mapped to localized messages.
const AUTH_ERROR_MESSAGES: Record<string, { id: string; defaultMessage: string }> = {
  ACCOUNT_RECOVERY_REQUIRED: { id: 'mailbox.recoveryNeeded', defaultMessage: 'The current mailbox or linked account needs manual review. Contact platform support.' },
  ACCOUNT_EMAIL_CHANGED: { id: 'mailbox.changed', defaultMessage: 'The account changed. Start again.' },
  INVALID_CODE: { id: 'auth.error.INVALID_CODE', defaultMessage: 'The verification code is incorrect.' },
  CODE_EXPIRED: { id: 'auth.error.CODE_EXPIRED', defaultMessage: 'The verification code has expired. Request a new one.' },
  TOO_MANY_ATTEMPTS: { id: 'auth.error.TOO_MANY_ATTEMPTS', defaultMessage: 'Too many wrong attempts. Request a new code.' },
  RESEND_COOLDOWN: { id: 'auth.error.RESEND_COOLDOWN', defaultMessage: 'Please wait before requesting another code.' },
  PASSWORD_TOO_LONG: { id: 'auth.error.PASSWORD_TOO_LONG', defaultMessage: 'The password is too long (72 bytes at most).' },
  EMAIL_TOO_LONG: { id: 'auth.error.EMAIL_TOO_LONG', defaultMessage: 'The email address is too long.' },
  NAME_TOO_LONG: { id: 'auth.error.NAME_TOO_LONG', defaultMessage: 'The name is too long (255 characters at most).' },
  EMAIL_CODE_UNAVAILABLE: { id: 'auth.error.EMAIL_CODE_UNAVAILABLE', defaultMessage: 'Email verification is temporarily unavailable. Please try again later.' },
  GOOGLE_TOKEN_INVALID: { id: 'auth.error.GOOGLE_TOKEN_INVALID', defaultMessage: 'Google sign-in failed. Please try again.' },
  GOOGLE_UNAVAILABLE: { id: 'auth.error.GOOGLE_UNAVAILABLE', defaultMessage: 'Google sign-in is temporarily unavailable. Please try again later.' },
  GOOGLE_EMAIL_UNVERIFIED: { id: 'auth.error.GOOGLE_EMAIL_UNVERIFIED', defaultMessage: 'Your Google account email is not verified.' },
  GOOGLE_ACCOUNT_CONFLICT: { id: 'auth.error.GOOGLE_ACCOUNT_CONFLICT', defaultMessage: 'This sign-in conflicts with an existing account’s Google link.' },
  GOOGLE_LINK_REQUIRES_LOGIN: { id: 'auth.error.GOOGLE_LINK_REQUIRES_LOGIN', defaultMessage: 'An account with this email already exists. Sign in with your email and password.' },
  GOOGLE_NOT_CONFIGURED: { id: 'auth.error.GOOGLE_NOT_CONFIGURED', defaultMessage: 'Google sign-in is not available right now.' },
  SIGN_IN_REQUIRED: { id: 'auth.error.SIGN_IN_REQUIRED', defaultMessage: 'Your workspace was created. Sign in to continue.' },
  NO_ADMIN_ACCESS: { id: 'auth.error.NO_ADMIN_ACCESS', defaultMessage: 'You cannot sign in here with this Google account.' },
  NO_PORTAL_SESSION: { id: 'auth.error.NO_PORTAL_SESSION', defaultMessage: 'This Google account has no Admin Portal access.' },
  ACCOUNT_INACTIVE: { id: 'auth.error.ACCOUNT_INACTIVE', defaultMessage: 'This account or workspace is inactive.' },
  INVALID_PURPOSE: { id: 'auth.error.INVALID_PURPOSE', defaultMessage: 'This verification request is not supported.' },
  INVALID_EMAIL: { id: 'auth.error.INVALID_EMAIL', defaultMessage: 'Enter a valid email address.' },
  EMAIL_IN_USE: { id: 'auth.error.EMAIL_IN_USE', defaultMessage: 'This email is already used by another WAPro account.' },
  ACCOUNT_EMAIL_EXISTS: { id: 'auth.error.ACCOUNT_EMAIL_EXISTS', defaultMessage: 'This workspace already has an account email.' },
  NO_ACCOUNT_EMAIL: { id: 'auth.error.NO_ACCOUNT_EMAIL', defaultMessage: 'This workspace has no account email yet.' },
  ATTACH_REQUIRES_ADMIN: { id: 'auth.error.ATTACH_REQUIRES_ADMIN', defaultMessage: 'Only a workspace admin can add the account email.' },
  UNEXPECTED_RESPONSE: { id: 'auth.error.UNEXPECTED_RESPONSE', defaultMessage: 'The server returned an unexpected response. Please try again later.' },
};

// Errors that keep the numeric envelope (contract §4.1.1), by HTTP status.
const STATUS_MESSAGES: Record<number, { id: string; defaultMessage: string }> = {
  403: { id: 'auth.error.ACCOUNT_INACTIVE', defaultMessage: 'This account or workspace is inactive.' },
  409: { id: 'auth.error.EMAIL_EXISTS', defaultMessage: 'An account with this email already exists.' },
  429: { id: 'auth.error.RATE_LIMITED', defaultMessage: 'Too many requests. Please wait a moment and try again.' },
};

export const authErrorCode = (err: unknown): string | number | undefined =>
  err instanceof ApiError ? err.code : undefined;

// retryAfterSeconds of a RESEND_COOLDOWN error, if any.
export const retryAfterSeconds = (err: unknown): number | undefined => {
  if (!(err instanceof ApiError)) return undefined;
  const value = Number(err.data?.retryAfterSeconds);
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
};

// The label of a resend button that has to wait. Hourly and daily limits are shown as a clock.
export const resendWaitLabel = (intl: IntlShape, seconds: number): string => {
  if (seconds < 120) {
    return intl.formatMessage({ id: 'auth.code.resendIn', defaultMessage: 'Resend in {seconds}s' }, { seconds });
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const time = `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`;
  return intl.formatMessage({ id: 'auth.code.resendInTime', defaultMessage: 'Resend in {time}' }, { time });
};

// A localized message for a sign-in, registration or recovery error. Server text is never shown
// as is, so a Chinese page does not show English diagnostics. On the login form a 401 means wrong
// credentials.
export const authErrorMessage = (intl: IntlShape, err: unknown, fallback: string, operation?: 'login'): string => {
  const code = authErrorCode(err);
  if (typeof code === 'string' && AUTH_ERROR_MESSAGES[code]) {
    return intl.formatMessage(AUTH_ERROR_MESSAGES[code]);
  }
  const axiosError = err as { isAxiosError?: boolean; response?: { status?: number } };
  const status = err instanceof ApiError ? err.status ?? (typeof code === 'number' ? code : undefined) : undefined;
  if (status === 401 && operation === 'login') {
    return intl.formatMessage({ id: 'auth.error.INVALID_CREDENTIALS', defaultMessage: 'Incorrect email, username or password.' });
  }
  if (status !== undefined && STATUS_MESSAGES[status]) {
    return intl.formatMessage(STATUS_MESSAGES[status]);
  }
  // Without a text of the server the answer comes from something in between, and only these are certain.
  const anyStatus = status ?? axiosError?.response?.status;
  if (anyStatus === 429) return intl.formatMessage(STATUS_MESSAGES[429]);
  if (anyStatus !== undefined && anyStatus >= 500) {
    return intl.formatMessage({ id: 'error.server', defaultMessage: 'The server had a problem. Please try again later.' });
  }
  if (!(err instanceof ApiError) && axiosError?.isAxiosError && !axiosError.response) {
    return intl.formatMessage({ id: 'auth.error.NETWORK', defaultMessage: 'Cannot reach the server. Check your connection and try again.' });
  }
  return fallback;
};
