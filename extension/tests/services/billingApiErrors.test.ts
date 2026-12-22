import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
  apiClient,
  APIError,
  EMAIL_VERIFICATION_REQUIRED_EVENT,
} from '../../src/services/apiClient';
import { billingService } from '../../src/services/billingService';

function jsonResponse(status: number, body: Record<string, unknown>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (key: string) => (key.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

async function flushGateRefresh() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  await Promise.resolve();
}

describe('billing checkout/portal API error events', () => {
  let apiErrors: CustomEvent[];
  let paywalls: CustomEvent[];
  let emailVerifications: Event[];
  let onApiError: EventListener;
  let onPaywall: EventListener;
  let onEmailVerification: EventListener;
  let getSubscriptionSpy: MockInstance<typeof billingService.getSubscription>;

  beforeEach(() => {
    apiErrors = [];
    paywalls = [];
    emailVerifications = [];

    onApiError = (event) => apiErrors.push(event as CustomEvent);
    onPaywall = (event) => paywalls.push(event as CustomEvent);
    onEmailVerification = (event) => emailVerifications.push(event);

    window.addEventListener('api:error', onApiError);
    window.addEventListener('billing:paywall-required', onPaywall);
    window.addEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, onEmailVerification);

    apiClient.setAuthToken('test-token');
    apiClient.setRefreshToken(null);
    apiClient.setUnauthorizedHandler(null);
    // Prevent billingService's email-verification listener from triggering background subscription fetches.
    getSubscriptionSpy = vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
  });

  afterEach(() => {
    window.removeEventListener('api:error', onApiError);
    window.removeEventListener('billing:paywall-required', onPaywall);
    window.removeEventListener(EMAIL_VERIFICATION_REQUIRED_EVENT, onEmailVerification);

    apiClient.setAuthToken(null);
    apiClient.setRefreshToken(null);
    apiClient.setUnauthorizedHandler(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('suppresses api:error toast for checkout 500 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 500, message: 'internal stripe secret' })),
    );

    await expect(
      billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
    ).rejects.toBeInstanceOf(APIError);

    expect(apiErrors).toHaveLength(0);
    expect(paywalls).toHaveLength(0);
    expect(emailVerifications).toHaveLength(0);
  });

  it('suppresses api:error toast for billing portal 500 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 500, message: 'portal backend trace' })),
    );

    await expect(billingService.createPortalSession()).rejects.toBeInstanceOf(APIError);

    expect(apiErrors).toHaveLength(0);
    expect(paywalls).toHaveLength(0);
    expect(emailVerifications).toHaveLength(0);
  });

  const paywallCases = [
    {
      status: 402,
      body: { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade required.' },
    },
    {
      status: 402,
      body: { code: 'SEAT_LIMIT_REACHED', message: 'Workspace seat limit reached.' },
    },
    {
      status: 429,
      body: { code: 'AI_QUOTA_EXCEEDED', remaining: 0, limit: 50, message: 'Quota exceeded.' },
    },
  ];

  it.each([
    ...paywallCases.map((entry) => ({
      name: 'checkout',
      invoke: () => billingService.createCheckoutSession({ planCode: 'pro', interval: 'year' }),
      ...entry,
    })),
    ...paywallCases.map((entry) => ({
      name: 'portal',
      invoke: () => billingService.createPortalSession(),
      ...entry,
    })),
  ])('keeps billing:paywall-required while suppressing api:error on $name $status $body.code', async ({ invoke, status, body }) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(status, body)));

    await expect(invoke()).rejects.toMatchObject({ status, code: body.code });

    expect(apiErrors).toHaveLength(0);
    expect(paywalls).toHaveLength(1);
    expect(paywalls[0].detail).toMatchObject({
      status,
      code: body.code,
      message: body.message,
    });
  });

  it('keeps billing:email-verification-required while suppressing api:error on 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(403, { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify email first.' }),
      ),
    );

    await expect(
      billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
    ).rejects.toMatchObject({ status: 403, code: 'EMAIL_VERIFICATION_REQUIRED' });

    await flushGateRefresh();

    expect(getSubscriptionSpy).toHaveBeenCalledTimes(1);
    expect(apiErrors).toHaveLength(0);
    expect(paywalls).toHaveLength(0);
    expect(emailVerifications).toHaveLength(1);
  });

  it('suppresses api:error after 401 when re-authentication fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(401, { code: 401, message: 'Token expired' }));
    vi.stubGlobal('fetch', fetchMock);
    const reauth = vi.fn().mockResolvedValue(false);
    apiClient.setUnauthorizedHandler(reauth);

    await expect(
      billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
    ).rejects.toMatchObject({ status: 401 });

    expect(reauth).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(apiErrors).toHaveLength(0);
  });

  it('suppresses api:error after 401 re-authentication when the retried request fails with 500 or 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { code: 401, message: 'Token expired' }))
      .mockResolvedValueOnce(jsonResponse(500, { code: 500, message: 'Retry failed' }))
      .mockResolvedValueOnce(jsonResponse(401, { code: 401, message: 'Token expired' }))
      .mockResolvedValueOnce(jsonResponse(401, { code: 401, message: 'Still unauthorized' }));
    vi.stubGlobal('fetch', fetchMock);
    const reauth = vi.fn().mockResolvedValue(true);
    apiClient.setUnauthorizedHandler(reauth);

    await expect(
      billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
    ).rejects.toMatchObject({ status: 500 });
    await expect(billingService.createPortalSession()).rejects.toMatchObject({ status: 401 });

    expect(reauth).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(apiErrors).toHaveLength(0);
  });

  it('keeps paywall and email-verification events when a 401 retry returns them', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { code: 401, message: 'Token expired' }))
      .mockResolvedValueOnce(
        jsonResponse(402, { code: 'SEAT_LIMIT_REACHED', message: 'Seat limit reached.' }),
      )
      .mockResolvedValueOnce(jsonResponse(401, { code: 401, message: 'Token expired' }))
      .mockResolvedValueOnce(
        jsonResponse(403, { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify email.' }),
      );
    vi.stubGlobal('fetch', fetchMock);
    apiClient.setUnauthorizedHandler(vi.fn().mockResolvedValue(true));

    await expect(
      billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
    ).rejects.toMatchObject({ status: 402, code: 'SEAT_LIMIT_REACHED' });
    await expect(
      billingService.createCheckoutSession({ planCode: 'business', interval: 'year' }),
    ).rejects.toMatchObject({ status: 403, code: 'EMAIL_VERIFICATION_REQUIRED' });

    await flushGateRefresh();

    expect(getSubscriptionSpy).toHaveBeenCalledTimes(1);
    expect(apiErrors).toHaveLength(0);
    expect(paywalls).toHaveLength(1);
    expect(paywalls[0].detail).toMatchObject({ status: 402, code: 'SEAT_LIMIT_REACHED' });
    expect(emailVerifications).toHaveLength(1);
  });

  it('emits billing:paywall-required (never api:error) for checkout during auth recovery while suppressing normal requests', async () => {
    let resolveRecovery!: (ok: boolean) => void;
    const recoveryPromise = new Promise<boolean>((resolve) => {
      resolveRecovery = resolve;
    });
    let markRecoveryStarted!: () => void;
    const recoveryStarted = new Promise<void>((resolve) => {
      markRecoveryStarted = resolve;
    });

    let profileCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).endsWith('/user/profile')) {
        profileCalls += 1;
        return profileCalls === 1
          ? jsonResponse(401, { code: 401, message: 'Token expired' })
          : jsonResponse(200, { code: 0, data: { ok: true } });
      }
      if (String(url).endsWith('/billing/checkout-session')) {
        return jsonResponse(402, {
          code: 'SEAT_LIMIT_REACHED',
          message: 'Workspace seat limit reached.',
        });
      }
      if (String(url).endsWith('/user/sync/status')) {
        return jsonResponse(402, {
          code: 'UPGRADE_REQUIRED',
          feature: 'cloud_sync',
          message: 'Upgrade required.',
        });
      }
      throw new Error(`Unexpected fetch: ${String(url)}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    apiClient.setUnauthorizedHandler(() => {
      markRecoveryStarted();
      return recoveryPromise;
    });

    const recoveringRequest = apiClient.request('/user/profile', {
      method: 'GET',
      skipWebSocket: true,
    });
    await recoveryStarted;

    try {
      await expect(
        billingService.createCheckoutSession({ planCode: 'pro', interval: 'month' }),
      ).rejects.toMatchObject({ status: 402, code: 'SEAT_LIMIT_REACHED' });

      expect(paywalls).toHaveLength(1);
      expect(paywalls[0].detail).toMatchObject({
        status: 402,
        code: 'SEAT_LIMIT_REACHED',
        message: 'Workspace seat limit reached.',
      });
      expect(apiErrors).toHaveLength(0);

      await expect(
        apiClient.request('/user/sync/status', {
          method: 'GET',
          skipWebSocket: true,
        }),
      ).rejects.toMatchObject({ status: 402, code: 'UPGRADE_REQUIRED' });

      expect(paywalls).toHaveLength(1);
      expect(apiErrors).toHaveLength(0);
    } finally {
      resolveRecovery(true);
      await recoveringRequest.catch(() => undefined);
    }
  });

  it('preserves existing suppressErrorToast and default apiClient.request behaviour for other callers', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse(402, { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' }),
        )
        .mockResolvedValueOnce(
          jsonResponse(402, { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' }),
        ),
    );

    // Plain suppressErrorToast without keepPaywallEvent still skips both events.
    await expect(
      apiClient.request('/user/sync/status', {
        method: 'GET',
        skipWebSocket: true,
        suppressErrorToast: true,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'UPGRADE_REQUIRED' });
    expect(paywalls).toHaveLength(0);
    expect(apiErrors).toHaveLength(0);

    // Default callers still receive both events.
    await expect(
      apiClient.request('/user/sync/status', {
        method: 'GET',
        skipWebSocket: true,
      }),
    ).rejects.toMatchObject({ status: 402, code: 'UPGRADE_REQUIRED' });
    expect(paywalls).toHaveLength(1);
    expect(apiErrors).toHaveLength(1);
  });
});
