import { describe, expect, it } from 'vitest';
import {
  buildGoogleIdTokenUrl,
  emailFromIdToken,
  isValidGoogleClientId,
  parseGoogleIdTokenRedirect,
} from '../../../src/services/auth/googleOAuth';

const jwt = (payload: Record<string, unknown>) =>
  `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.sig`;

const REDIRECT = 'https://abcdefghijklmnop.chromiumapp.org/';

describe('Google OAuth helpers (extension)', () => {
  it('accepts only Google client IDs', () => {
    expect(isValidGoogleClientId('123-abc.apps.googleusercontent.com')).toBe(true);
    expect(isValidGoogleClientId('https://evil.example')).toBe(false);
    expect(isValidGoogleClientId(undefined)).toBe(false);
  });

  it('asks Google for an ID token with nonce and state', () => {
    const url = new URL(buildGoogleIdTokenUrl({ clientId: 'c.apps.googleusercontent.com', redirectUri: REDIRECT, nonce: 'n1', state: 's1' }));
    expect(url.searchParams.get('response_type')).toBe('id_token');
    expect(url.searchParams.get('nonce')).toBe('n1');
    expect(url.searchParams.get('state')).toBe('s1');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
  });

  it('returns the ID token when state and nonce match', () => {
    const idToken = jwt({ nonce: 'n1', email: 'ana@example.com' });
    const result = parseGoogleIdTokenRedirect(`${REDIRECT}#state=s1&id_token=${idToken}`, { state: 's1', nonce: 'n1' });
    expect(result).toEqual({ ok: true, idToken });
  });

  it('rejects a wrong state, a wrong nonce, a missing token and a denial', () => {
    const idToken = jwt({ nonce: 'other' });
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}#state=bad&id_token=${idToken}`, { state: 's1', nonce: 'n1' })).toMatchObject({ ok: false, error: 'state_mismatch' });
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}#state=s1&id_token=${idToken}`, { state: 's1', nonce: 'n1' })).toMatchObject({ ok: false, error: 'nonce_mismatch' });
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}#state=s1`, { state: 's1', nonce: 'n1' })).toMatchObject({ ok: false, error: 'missing_token' });
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}#error=access_denied&state=s1`, { state: 's1', nonce: 'n1' })).toMatchObject({ ok: false, error: 'cancelled' });
    // An error without our state is not trusted, and neither is a redirect to another path.
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}#error=access_denied`, { state: 's1', nonce: 'n1' })).toMatchObject({ ok: false, error: 'state_mismatch' });
    expect(parseGoogleIdTokenRedirect(`${REDIRECT}other#state=s1`, { state: 's1', nonce: 'n1', redirectUri: REDIRECT })).toMatchObject({ ok: false, error: 'state_mismatch' });
  });

  it('reads a UTF-8 email claim and ignores unusable ones', () => {
    expect(emailFromIdToken(jwt({ email: 'zoë@example.com', name: '张三' }))).toBe('zoë@example.com');
    expect(emailFromIdToken(jwt({ email: 'not an email' }))).toBe('');
    expect(emailFromIdToken('garbage')).toBe('');
  });
});
