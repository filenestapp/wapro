import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showMessageAccess } from '../../src/services/messageAccess';
import { apiClient, APIError } from '../../src/services/apiClient';
import { whatsappService } from '../../src/services/whatsapp';

const state = vi.hoisted(() => ({ signedIn: false, plan: 'free', verify: false }));
vi.mock('../../src/services/authService', () => ({
  authService: { isAuthenticated: () => state.signedIn },
}));
vi.mock('../../src/services/billingService', () => ({
  getCachedSubscriptionSnapshot: () => ({ effectivePlanCode: state.plan, emailVerificationRequired: state.verify }),
}));

describe('access prompts for WhatsApp actions', () => {
  const notify = vi.fn();
  const events: CustomEvent[] = [];
  const record = (event: Event) => events.push(event as CustomEvent);
  const types = ['billing:open-upgrade', 'billing:open-auth', 'billing:open-account-email'];
  beforeEach(() => {
    Object.assign(state, { signedIn: false, plan: 'free', verify: false });
    notify.mockClear();
    events.length = 0;
    types.forEach(t => window.addEventListener(t, record));
  });
  afterEach(() => {
    types.forEach(t => window.removeEventListener(t, record));
    vi.restoreAllMocks();
  });
  it('shows a single upgrade prompt for a denied Free action', () => {
    showMessageAccess(notify);
    expect(notify).toHaveBeenCalledWith('OPEN_WAPRO_DRAWER');
    expect(events.map(e => e.detail.code)).toEqual(['UPGRADE_REQUIRED']);
  });
  it('keeps role restrictions and verification separate from upgrades', () => {
    Object.assign(state, { signedIn: true, plan: 'pro' });
    showMessageAccess(notify);
    expect(notify).toHaveBeenCalledWith('MESSAGE_ACTION_ROLE_DENIED');
    expect(events).toHaveLength(0);
    state.verify = true;
    showMessageAccess(notify);
    expect(events.map(e => e.type)).toEqual(['billing:open-account-email']);
  });
  it('offers sign-in and upgrade once for guest translation without making a translation request', async () => {
    const request = vi.spyOn(apiClient, 'request');
    const send = vi.spyOn(whatsappService, 'sendToContent').mockImplementation(notify);
    await (whatsappService as any).handleApiRequest({
      requestId: 'translation', payload: { endpoint: '/user/ai/translator', method: 'POST', body: { text: 'draft' } },
    });
    expect(request).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('OPEN_WAPRO_DRAWER');
    expect(send).toHaveBeenCalledWith('API_RESPONSE', { code: 401, accessPromptShown: true }, 'translation');
    expect(events.map(e => e.detail.code)).toEqual(['SIGN_IN_REQUIRED']);
  });
  it('distinguishes explicit upgrade errors from an expired session and ordinary failures', () => {
    state.signedIn = true;
    expect(showMessageAccess(notify, { status: 401, code: 'UPGRADE_REQUIRED' })).toBe(true);
    expect(showMessageAccess(notify, { status: 401, code: 'INVALID_TOKEN' })).toBe(true);
    expect(showMessageAccess(notify, { status: 503 })).toBe(false);
    expect(events.map(e => e.type)).toEqual(['billing:open-upgrade', 'billing:open-auth']);
  });
  it('propagates the actual quota through the translation bridge exactly once', async () => {
    state.signedIn = true;
    vi.spyOn(apiClient, 'request').mockRejectedValue(new APIError('quota', 429, 'AI_QUOTA_EXCEEDED', { remaining: 0, limit: 50 }, false));
    vi.spyOn(whatsappService, 'sendToContent').mockImplementation(notify);
    await (whatsappService as any).handleApiRequest({ requestId: 'q', payload: { endpoint: '/user/ai/translator' } });
    expect(events.map(e => e.detail)).toEqual([{ code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50 }]);
    expect(notify).toHaveBeenCalledWith('API_RESPONSE', { code: 429, accessPromptShown: true }, 'q');
  });
});
