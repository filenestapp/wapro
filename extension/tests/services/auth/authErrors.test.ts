import { describe, expect, it } from 'vitest';
import { APIError } from '../../../src/services/apiClient';
import { authErrorMessage, retryAfterSeconds } from '../../../src/components/billing/authErrors';

const t = (key: string) => key;
const apiError = (status: number, code: number | string, data?: unknown) => new APIError('server text', status, code, data, false);

describe('auth error messages', () => {
  it('maps contract string codes to translation keys, never server text', () => {
    expect(authErrorMessage(t, apiError(400, 'INVALID_CODE'), 'register')).toBe('authErrorInvalidCode');
    expect(authErrorMessage(t, apiError(409, 'GOOGLE_LINK_REQUIRES_LOGIN'), 'google')).toBe('authErrorGoogleLinkRequiresLogin');
    expect(authErrorMessage(t, apiError(500, 500), 'login')).toBe('billingAuthErrorFallback');
  });

  it('maps numeric statuses by operation', () => {
    expect(authErrorMessage(t, apiError(401, 401), 'login')).toBe('authErrorInvalidCredentials');
    expect(authErrorMessage(t, apiError(401, 401), 'google')).toBe('authErrorAccountInactive');
    expect(authErrorMessage(t, apiError(403, 403), 'login')).toBe('authErrorAccountInactive');
    expect(authErrorMessage(t, apiError(409, 409), 'register')).toBe('authErrorEmailExists');
    expect(authErrorMessage(t, apiError(429, 429), 'sendCode')).toBe('authErrorRateLimited');
    expect(authErrorMessage(t, new TypeError('Failed to fetch'), 'login')).toBe('authErrorNetwork');
  });

  it('reads retryAfterSeconds of a cooldown', () => {
    expect(retryAfterSeconds(apiError(429, 'RESEND_COOLDOWN', { retryAfterSeconds: 41.2 }))).toBe(42);
    expect(retryAfterSeconds(apiError(429, 429))).toBeUndefined();
  });
});
