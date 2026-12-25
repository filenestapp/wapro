import { describe, expect, it } from 'vitest';
import { APIError } from '../../../src/services/apiClient';
import { authErrorMessage, resendWaitLabel, retryAfterSeconds } from '../../../src/components/billing/authErrors';
import { translations } from '../../../src/i18n/translations';

const t = (key: string) => key;
const apiError = (status: number, code: number | string, data?: unknown) => new APIError('server text', status, code, data, false);

describe('auth error messages', () => {
  it('maps contract string codes to translation keys, never server text', () => {
    expect(authErrorMessage(t, apiError(400, 'INVALID_CODE'), 'register')).toBe('authErrorInvalidCode');
    expect(authErrorMessage(t, apiError(409, 'GOOGLE_LINK_REQUIRES_LOGIN'), 'google')).toBe('authErrorGoogleLinkRequiresLogin');
  });

  it('maps numeric statuses by operation', () => {
    expect(authErrorMessage(t, apiError(401, 401), 'login')).toBe('authErrorInvalidCredentials');
    expect(authErrorMessage(t, apiError(401, 401), 'google')).toBe('authErrorAccountInactive');
    expect(authErrorMessage(t, apiError(403, 403), 'login')).toBe('authErrorAccountInactive');
    expect(authErrorMessage(t, apiError(409, 409), 'register')).toBe('authErrorEmailExists');
    expect(authErrorMessage(t, apiError(429, 429), 'sendCode')).toBe('authErrorRateLimited');
    expect(authErrorMessage(t, new TypeError('Failed to fetch'), 'login')).toBe('authErrorNetwork');
  });

  it('never suggests password corrections for a failed Google exchange or code delivery', () => {
    expect(authErrorMessage(t, apiError(400, 400), 'google')).toBe('authErrorGoogleFailed');
    expect(authErrorMessage(t, new Error('unexpected response'), 'google')).toBe('authErrorGoogleFailed');
    expect(authErrorMessage(t, apiError(400, 400), 'sendCode')).toBe('authErrorFailed');
    expect(authErrorMessage(t, apiError(0, -1), 'google')).toBe('authErrorNetwork');
    expect(authErrorMessage(t, apiError(0, -2), 'google')).toBe('authErrorGoogleTimeout');
    expect(authErrorMessage(t, apiError(503, 'GOOGLE_NOT_CONFIGURED'), 'google')).toBe('authErrorGoogleNotConfigured');
    expect(authErrorMessage(t, apiError(429, 429), 'google')).toBe('authErrorRateLimited');
  });

  it('does not blame the details that the user typed when the server has a problem', () => {
    for (const operation of ['login', 'register', 'reset', 'google', 'sendCode'] as const) {
      for (const error of [apiError(500, 500), apiError(502, 502), apiError(503, 'UNKNOWN'), apiError(504, 504)]) {
        expect(authErrorMessage(t, error, operation)).toBe('authErrorServer');
      }
    }
    expect(authErrorMessage(t, apiError(0, -1), 'login')).toBe('authErrorNetwork');
    expect(authErrorMessage(t, apiError(0, -2), 'login')).toBe('authErrorServer');
    for (const operation of ['login', 'register', 'reset'] as const) {
      expect(authErrorMessage(t, new Error('Unexpected sign-in response'), operation)).toBe('authErrorServer');
      for (const status of [404, 405, 413]) expect(authErrorMessage(t, apiError(status, status), operation)).toBe('authErrorServer');
    }
    expect(authErrorMessage(t, apiError(400, 400), 'login')).toBe('billingAuthErrorFallback');
    for (const locale of ['en', 'es', 'pt', 'zh'] as const) expect(translations[locale].authErrorServer).toBeTruthy();
  });

  it('shows a long wait as a clock', () => {
    const t = (key: string, vars?: object) => `${key} ${JSON.stringify(vars)}`;
    expect(resendWaitLabel(t, 119)).toBe('authCodeResendIn {"seconds":119}');
    expect(resendWaitLabel(t, 120)).toBe('authCodeResendInTime {"time":"2:00"}');
    expect(resendWaitLabel(t, 3599)).toBe('authCodeResendInTime {"time":"59:59"}');
    expect(resendWaitLabel(t, 39_665)).toBe('authCodeResendInTime {"time":"11:01:05"}');
  });

  it('tells a Google outage from a refused sign-in', () => {
    const t = (key: string) => key;
    expect(authErrorMessage(t, apiError(503, 'GOOGLE_UNAVAILABLE'), 'google')).toBe('authErrorGoogleUnavailable');
    expect(authErrorMessage(t, apiError(401, 'GOOGLE_TOKEN_INVALID'), 'google')).toBe('authErrorGoogleFailed');
  });

  it('reads retryAfterSeconds of a cooldown', () => {
    expect(retryAfterSeconds(apiError(429, 'RESEND_COOLDOWN', { retryAfterSeconds: 41.2 }))).toBe(42);
    expect(retryAfterSeconds(apiError(429, 429))).toBeUndefined();
  });
});
