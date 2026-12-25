// Maps sign-in, registration and recovery errors (contract §4.1, §4.1.1) to translation keys.
// Server text is never shown as is, so a translated modal does not show English diagnostics.

const CODE_KEYS = {
  SEAT_DISABLED: 'authAccountSeatDisabled',
  INVALID_CODE: 'authErrorInvalidCode',
  CODE_EXPIRED: 'authErrorCodeExpired',
  TOO_MANY_ATTEMPTS: 'authErrorTooManyAttempts',
  RESEND_COOLDOWN: 'authErrorResendCooldown',
  PASSWORD_TOO_LONG: 'authErrorPasswordTooLong',
  EMAIL_TOO_LONG: 'authErrorEmailTooLong',
  NAME_TOO_LONG: 'authErrorNameTooLong',
  INVALID_PURPOSE: 'authErrorFailed',
  EMAIL_CODE_UNAVAILABLE: 'authErrorEmailCodeUnavailable',
  GOOGLE_TOKEN_INVALID: 'authErrorGoogleFailed',
  GOOGLE_UNAVAILABLE: 'authErrorGoogleUnavailable',
  GOOGLE_EMAIL_UNVERIFIED: 'authErrorGoogleEmailUnverified',
  GOOGLE_ACCOUNT_CONFLICT: 'authErrorGoogleConflict',
  GOOGLE_LINK_REQUIRES_LOGIN: 'authErrorGoogleLinkRequiresLogin',
  GOOGLE_NOT_CONFIGURED: 'authErrorGoogleNotConfigured',
  INVALID_REDIRECT_URI: 'authErrorGoogleFailed',
};

// Codes that are about the verification code the user typed.
export const CODE_FIELD_ERRORS = new Set(['INVALID_CODE', 'CODE_EXPIRED', 'TOO_MANY_ATTEMPTS']);

export const authErrorCode = (error) => (error && typeof error.code === 'string' ? error.code : undefined);

export const retryAfterSeconds = (error) => {
  const value = Number(error?.data?.retryAfterSeconds);
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
};

/** The label of a resend button that has to wait. Hourly and daily limits are shown as a clock. */
export const resendWaitLabel = (t, seconds) => {
  if (seconds < 120) return t('authCodeResendIn', { seconds });
  const pad = (value) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return t('authCodeResendInTime', { time: `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}` });
};

/**
 * @param {(key: string, vars?: object) => string} t
 * @param {unknown} error
 * @param {'login' | 'register' | 'reset' | 'google' | 'sendCode'} operation
 */
export const authErrorMessage = (t, error, operation) => {
  const code = authErrorCode(error);
  if (code && CODE_KEYS[code]) return t(CODE_KEYS[code]);
  const status = error?.status;
  if (status === 401 && operation === 'login') return t('authErrorInvalidCredentials');
  // The server answers an inactive linked Google account with the numeric 401 envelope.
  if (status === 401 && operation === 'google') return t('authErrorAccountInactive');
  if (status === 403) return t('authErrorAccountInactive');
  if (status === 409) return t('authErrorEmailExists');
  if (status === 429) return t('authErrorRateLimited');
  if (status === 400 && (operation === 'register' || operation === 'reset')) return t('authErrorCheckDetails');
  if (status >= 500) return t('authErrorServer');
  if (!status && error instanceof TypeError) return t('authErrorNetwork');
  // No answer: the details that the user typed were not checked.
  if (status === 0 && error.code === -1) return t('authErrorNetwork');
  if (status === 0 && error.code === -2) return t(operation === 'google' ? 'authErrorGoogleTimeout' : 'authErrorServer');
  if (operation === 'google') return t('authErrorGoogleFailed');
  // Code delivery is also used during Google signup, before any password is entered.
  if (operation === 'sendCode') return t('authErrorFailed');
  // Any other answer says nothing about the details, for example a page of a proxy.
  return t(status === 400 ? 'billingAuthErrorFallback' : 'authErrorServer');
};
