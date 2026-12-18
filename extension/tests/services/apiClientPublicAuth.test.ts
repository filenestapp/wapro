import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  websocketService: { isConnected: vi.fn(() => false), request: vi.fn() },
}));
vi.mock('../../src/services/websocketService', () => ({ websocketService: mocks.websocketService }));

import { APIClient, isAiPath, isPublicAuthPath } from '../../src/services/apiClient';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('APIClient and public sign-in endpoints', () => {
  let events: string[];
  const record = (event: Event) => events.push(event.type);
  beforeEach(() => {
    events = [];
    window.addEventListener('api:error', record);
    window.addEventListener('billing:open-auth', record);
  });
  afterEach(() => {
    window.removeEventListener('api:error', record);
    window.removeEventListener('billing:open-auth', record);
    vi.restoreAllMocks();
  });

  it('recognises the public auth and AI paths', () => {
    expect(isPublicAuthPath('/auth/google/exchange')).toBe(true);
    expect(isPublicAuthPath('/auth/email/send-code?x=1')).toBe(true);
    expect(isPublicAuthPath('/auth/identify')).toBe(false);
    expect(isAiPath('/user/ai/normalTranslator')).toBe(true);
    expect(isAiPath('/user/ai-reports')).toBe(false);
  });

  it('gives a Google 401 to the caller once, without session recovery or a global toast', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(401, { code: 'GOOGLE_TOKEN_INVALID', message: 'bad token' }),
    );
    const client = new APIClient('https://api.example.test');
    const reauth = vi.spyOn(client as any, 'reauthenticate').mockResolvedValue(true);
    await expect(client.request('/auth/google', { method: 'POST', body: {}, skipTokenRefresh: true, skipWebSocket: true }))
      .rejects.toMatchObject({ status: 401 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(reauth).not.toHaveBeenCalled();
    expect(events).not.toContain('api:error');
  });

  it('asks a guest to sign in instead of calling an AI endpoint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new APIClient('https://api.example.test');
    vi.spyOn(client, 'getAuthToken').mockReturnValue(null as any);
    await expect(client.request('/user/ai/normalTranslator', { method: 'POST', body: {} }))
      .rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(events).toEqual(['billing:open-auth']);
  });
});
