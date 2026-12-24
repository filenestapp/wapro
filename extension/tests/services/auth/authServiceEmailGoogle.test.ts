import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../../src/services/apiClient';
import { GoogleAccountMismatchError, StaleSignInError, authService } from '../../../src/services/authService';
import { GUEST_BULK_STORAGE_KEY } from '../../../src/services/guestBulkLimit';
import { websocketService } from '../../../src/services/websocketService';

describe('authService email codes and Google', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('sends a code and rejects a malformed success', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValueOnce({ code: 0, data: { sent: true, expiresInSeconds: 600, resendAfterSeconds: 60 } } as any);
    await expect(authService.sendEmailCode({ email: 'a@example.com', purpose: 'register', locale: 'en' })).resolves.toMatchObject({ resendAfterSeconds: 60 });
    expect(request).toHaveBeenCalledWith('/auth/email/send-code', expect.objectContaining({ method: 'POST', body: { email: 'a@example.com', purpose: 'register', locale: 'en' } }));

    request.mockResolvedValueOnce({ code: 0, data: { sent: true } } as any);
    await expect(authService.sendEmailCode({ email: 'a@example.com', purpose: 'register' })).rejects.toThrow('Unexpected send-code response');
  });

  it('resets a password only on reset:true', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValueOnce({ code: 0, data: { reset: true } } as any);
    await expect(authService.resetPassword({ email: 'a@example.com', code: '123456', newPassword: 'longpassword' })).resolves.toBeUndefined();
    request.mockResolvedValueOnce({ code: 0, data: '<html>' } as any);
    await expect(authService.resetPassword({ email: 'a@example.com', code: '123456', newPassword: 'longpassword' })).rejects.toThrow();
  });

  it('Google sign-in stores the session and keeps the guest bulk count', async () => {
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
    localStorage.setItem(GUEST_BULK_STORAGE_KEY, JSON.stringify({ day: '2026-12-18', count: 3 }));
    const request = vi.spyOn(apiClient, 'request').mockResolvedValueOnce({
      code: 0,
      data: {
        token: 'jwt-1',
        refreshToken: 'r-1',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 9, externalId: 'acct:9', email: 'a@example.com', displayName: 'A', phone: '', locale: 'en', role: 'owner' },
        permissions: { pages: {}, operations: {} },
        tenant: { id: 1, code: 'acme', name: 'Acme' },
      },
    } as any);
    await authService.googleSignIn({ idToken: 'id-token', emailCode: '123456', locale: 'en' });
    expect(request).toHaveBeenCalledWith('/auth/google', expect.objectContaining({ body: { idToken: 'id-token', emailCode: '123456', locale: 'en' } }));
    expect(JSON.parse(localStorage.getItem(GUEST_BULK_STORAGE_KEY)!).count).toBe(3);
    expect(apiClient.getAuthToken()).toBe('jwt-1');
  });

  it('keeps the new names of an owner in the stored session', async () => {
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
    const answer = session(3, 'ana@example.com');
    const request = vi.spyOn(apiClient, 'request')
      .mockResolvedValueOnce({ ...answer, data: { ...answer.data, tenant: { id: 1, code: 'acme', name: 'Acme' } } } as any);
    await authService.login({ email: 'ana@example.com', password: 'longpassword' });
    const signedIn = authService.getState().userAuth;
    request.mockResolvedValueOnce({ code: 0, data: { user: { displayName: 'Ana' }, tenant: { name: 'Studio' } } } as any);
    await expect(authService.updateProfile({ workspaceName: 'Studio' })).resolves.toEqual({ displayName: 'Ana', workspaceName: 'Studio' });
    expect(request).toHaveBeenLastCalledWith('/auth/profile', expect.objectContaining({ method: 'PUT', body: { workspaceName: 'Studio' } }));
    expect(authService.getState().userAuth).toBe(signedIn);
    expect(signedIn).toMatchObject({ token: 'jwt-3', user: { id: 3, displayName: 'Ana' }, tenant: { name: 'Studio' } });

    // Signed out meanwhile: the answer belongs to the old session.
    request.mockImplementationOnce(async () => {
      authService.logout();
      return { code: 0, data: { user: { displayName: 'Late' }, tenant: { name: 'Late' } } } as any;
    });
    await expect(authService.updateProfile({ displayName: 'Late' })).rejects.toBeInstanceOf(StaleSignInError);
    expect(authService.getState().userAuth).toBeNull();
  });

  it('desktop exchange posts the code, verifier and redirect URI', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValueOnce({ code: 0, data: {} } as any);
    await expect(authService.googleExchange({ code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:5000/oauth2/callback' })).rejects.toThrow('Unexpected sign-in response');
    expect(request).toHaveBeenCalledWith('/auth/google/exchange', expect.objectContaining({ body: { code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:5000/oauth2/callback' } }));
  });

  const session = (id: number, email: string) => ({
    code: 0,
    data: {
      token: `jwt-${id}`,
      refreshToken: `r-${id}`,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      user: { id, externalId: `acct:${id}`, email, displayName: 'A', phone: '', locale: 'en', role: 'owner' },
      permissions: { pages: {}, operations: {} },
    },
  });

  it('desktop exchange refuses a Google account other than the verified email', async () => {
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
    vi.spyOn(apiClient, 'request').mockResolvedValueOnce(session(5, 'other@gmail.com') as any);
    const before = apiClient.getAuthToken();
    await expect(authService.googleExchange(
      { code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:5000/oauth2/callback' },
      { expectEmail: 'Ana@Example.com' },
    )).rejects.toBeInstanceOf(GoogleAccountMismatchError);
    expect(apiClient.getAuthToken()).toBe(before);
  });

  it('a WhatsApp bind answer that arrives after sign-out is not installed', async () => {
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => undefined as any);
    let answer: (value: unknown) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }) as any);
    const bind = authService.bindWhatsApp({ id: '1@c.us', name: 'A', phone: '1' } as any, 'en');
    authService.logout();
    answer(session(7, 'a@example.com'));
    await expect(bind).rejects.toBeInstanceOf(StaleSignInError);
    expect(apiClient.getAuthToken()).toBeFalsy();
  });
});
