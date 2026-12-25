import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { SUBSCRIPTION_STORAGE_KEY } from '../../src/services/billingService';
import { apiClient } from '../../src/services/apiClient';
import { beginDispatch } from '../../src/services/bulkDispatchSession';
import { networkManager } from '../../src/services/networkManager';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { whatsappService } from '../../src/services/whatsapp';
import { websocketService } from '../../src/services/websocketService';
import { defaultExtensionOperations } from '../../src/config/extensionPermissions';

const manager = appStartupManager as any;
const seat = { id: 'one@c.us', name: 'One' };
const user = { id: 41, externalId: seat.id, role: 'owner' };
const tenant = { id: 7 };
const session = JSON.stringify({ user, tenant, expiresAt: 2_000_000_000 });
const credentials = {
  'wa-plus-auth-token': 'access-fixture',
  'wapro-refresh-token': 'refresh-fixture',
  'wapro-auth-session': session,
};
const http = (status: number, data?: object, code: string | number = status) =>
  Response.json({ code: status === 200 ? 0 : code, data }, { status });
const bound = () => http(200, { token: 'bound-fixture', user, tenant, permissions: {} });
const fetchMock = vi.fn();
const calls = () => fetchMock.mock.calls.map(([url]) => new URL(url).pathname.split('/').pop());
const tick = () => vi.advanceTimersByTimeAsync(30_000);

describe('commercial startup during an API outage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    manager.cleanupStartupListeners();
    manager.sessionChangedSinceStartup = false;
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(seat as any);
    vi.spyOn(manager, 'rebuildSyncQueue').mockResolvedValue(undefined);
    vi.spyOn(manager, 'handleOnlineInitialization').mockResolvedValue(undefined);
    authService.logout();
    localStorage.clear();
    Object.entries(credentials).forEach(([key, value]) => localStorage.setItem(key, value));
    fetchMock.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    manager.cleanupStartupListeners();
    authService.cleanup();
    authService.logout();
    apiClient.setUnauthorizedHandler(null);
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each([
    ['connection refused', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['timeout', () => Promise.reject(new DOMException('Aborted', 'AbortError'))],
    ['HTTP timeout', () => http(408)],
    ['rate limit', () => http(429)],
    ['backend unavailable', () => http(503)],
  ] as const)('preserves identity and retries only the seat bind after %s', async (_, unavailable) => {
    fetchMock.mockImplementationOnce(unavailable);
    await appStartupManager.initialize(seat, 'en');
    expect(calls()).toEqual(['bind-whatsapp']);
    expect(authService.isAuthenticated()).toBe(true);
    expect(authService.getUserId()).toBe(user.id);
    expect(authService.getState().isOnline).toBe(false);
    expect(authService.getState().lastPermissions?.operations).toEqual(defaultExtensionOperations);
    for (const [key, value] of Object.entries(credentials)) expect(localStorage.getItem(key)).toBe(value);
    expect(manager.getState().authStatus).toBe('offline');
    expect(manager.rebuildSyncQueue).not.toHaveBeenCalled();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(bound());
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer access-fixture');
    expect(localStorage.getItem('wa-plus-auth-token')).toBe('bound-fixture');
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.rebuildSyncQueue).toHaveBeenCalledOnce();
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not replay a rejected bind through the generic 401 handler', async () => {
    const reauth = vi.fn().mockResolvedValue(false);
    apiClient.setUnauthorizedHandler(reauth);
    fetchMock.mockResolvedValueOnce(http(401)).mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    expect(reauth).not.toHaveBeenCalled();
    expect(authService.isAuthenticated()).toBe(false);
    for (const key of Object.keys(credentials)) expect(localStorage.getItem(key)).toBeNull();
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'identify']);
  });

  it('cannot restore paid permissions from a legacy session with no role snapshot', async () => {
    const exp = Math.floor(Date.now() / 1000) + 900;
    const claims = btoa(JSON.stringify({ exp, operations: { messageFunctions: true } }));
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({
      tenantId: tenant.id, entitlementToken: 'fixture.' + claims + '.fixture',
    }));
    await appStartupManager.initialize(seat, 'en');
    expect(authService.getState().lastPermissions?.operations.messageFunctions).toBe(false);
    expect(authService.isAuthenticated()).toBe(true);
  });

  it('keeps a valid lease only until expiry during repeated outages', async () => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({
      ...JSON.parse(session), permissions: { pages: {}, operations: { messageFunctions: true } },
    }));
    const exp = Math.floor(Date.now() / 1000) + 20;
    const claims = btoa(JSON.stringify({ exp, operations: { messageFunctions: true } }));
    const snapshot = JSON.stringify({ tenantId: tenant.id, entitlementToken: 'fixture.' + claims + '.fixture' });
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, snapshot);
    await appStartupManager.initialize(seat);
    expect(authService.getState().lastPermissions?.operations.messageFunctions).toBe(true);
    await tick();
    expect(authService.getState().lastPermissions?.operations.messageFunctions).toBe(false);
    expect(authService.isAuthenticated()).toBe(true);
    expect(localStorage.getItem(SUBSCRIPTION_STORAGE_KEY)).toBe(snapshot);
    fetchMock.mockResolvedValueOnce(bound());
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp', 'bind-whatsapp']);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  it('never treats a rejected workspace as an outage', async () => {
    fetchMock.mockResolvedValueOnce(http(403)).mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    await tick();
    expect(authService.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('wa-plus-auth-token')).toBeNull();
    expect(calls()).toEqual(['bind-whatsapp', 'identify']);
  });

  it.each([
    [403, 'SEAT_DISABLED', 'authSeatDisabled'],
    [409, 'WHATSAPP_MISMATCH', 'authWhatsAppMismatch'],
  ] as const)('signs out and says why after %s %s', async (status, code, noticeKey) => {
    const opened = vi.fn();
    const onOpen = (event: Event) => opened((event as CustomEvent).detail);
    window.addEventListener('billing:open-auth', onOpen);
    fetchMock.mockResolvedValueOnce(http(status, {}, code)).mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    await tick();
    window.removeEventListener('billing:open-auth', onOpen);
    expect(calls()).toEqual(['bind-whatsapp', 'identify']);
    expect(authService.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('wa-plus-auth-token')).toBeNull();
    expect(opened.mock.calls).toEqual([[{ mode: 'login', noticeKey }]]);
  });

  it('asks before a further number takes a seat, and stays local until the answer', async () => {
    const opened = vi.fn();
    const onOpen = (event: Event) => opened((event as CustomEvent).detail);
    window.addEventListener('billing:open-auth', onOpen);
    fetchMock.mockResolvedValueOnce(Response.json({
      code: 'SEAT_CONFIRMATION_REQUIRED', seatsUsed: 2, seatLimit: 5, message: 'private diagnostic',
    }, { status: 409 }));
    await appStartupManager.initialize(seat);
    await tick();
    window.removeEventListener('billing:open-auth', onOpen);
    expect(calls()).toEqual(['bind-whatsapp']);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('confirmNewSeat');
    expect(opened.mock.calls).toEqual([[{
      mode: 'login', seatQuestion: { externalId: seat.id, phone: expect.any(String), seatsUsed: 2, seatLimit: 5 },
    }]]);
    expect(authService.isAuthenticated()).toBe(true);
    expect(authService.getState().isOnline).toBe(false);
    // The network works, so nothing tries again by timer.
    expect(manager.getState()).toMatchObject({ authStatus: 'offline', networkStatus: 'online' });
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    expect(manager.rebuildSyncQueue).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(bound());
    await authService.bindWhatsApp(seat, 'en', { confirmNewSeat: true });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ externalId: seat.id, confirmNewSeat: true });
    // The start goes on where it had stopped, without a restart of the panel.
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState()).toMatchObject({ authStatus: 'online', networkStatus: 'online' });
    expect(manager.rebuildSyncQueue).toHaveBeenCalledOnce();
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it.each([
    ['a sign-out', () => authService.logout()],
    ['another account', () => (authService as any)._applyIfCurrent({ token: 'other', user: { id: 99 }, tenant, permissions: {} })],
  ])('does not go online after the question with %s', async (_, change) => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: 'SEAT_CONFIRMATION_REQUIRED', seatsUsed: 2 }, { status: 409 }));
    await appStartupManager.initialize(seat);
    change();
    window.dispatchEvent(new Event('online'));
    await tick();
    expect(manager.getState().authStatus).toBe('offline');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('does not ask again when the network comes back during the question', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: 'SEAT_CONFIRMATION_REQUIRED', seatsUsed: 2 }, { status: 409 }));
    await appStartupManager.initialize(seat);
    window.dispatchEvent(new Event('online'));
    await tick();
    expect(calls()).toEqual(['bind-whatsapp']);
  });

  describe('during the question', () => {
    const question = () => Response.json({ code: 'SEAT_CONFIRMATION_REQUIRED', seatsUsed: 2 }, { status: 409 });
    const yes = async () => {
      fetchMock.mockResolvedValueOnce(bound());
      await authService.bindWhatsApp(seat, 'en', { confirmNewSeat: true });
      await vi.advanceTimersByTimeAsync(0);
    };
    const start = async () => {
      fetchMock.mockResolvedValueOnce(question());
      await appStartupManager.initialize(seat);
      expect(appStartupManager.isWaitingForSeat()).toBe(true);
    };
    const reallyGoOnline = () => {
      manager.handleOnlineInitialization.mockRestore();
      const run = vi.spyOn(workflowSchedulerService, 'start').mockResolvedValue(undefined);
      vi.spyOn(manager, 'performBidirectionalSync').mockResolvedValue(undefined);
      vi.spyOn(manager, 'syncPublicConfig').mockResolvedValue(true);
      return run;
    };

    it('is fully online after a yes that took more than a minute', async () => {
      const run = reallyGoOnline();
      await start();
      // What its timer does every minute.
      expect(await networkManager.checkNetworkStatus()).toBe(false);
      await yes();
      await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
      expect(networkManager.getNetworkState().isOnline).toBe(true);
      expect(manager.getState()).toMatchObject({ authStatus: 'online', networkStatus: 'online' });
    });

    it('goes on once after a question in the middle of the work', async () => {
      const run = reallyGoOnline();
      const permissions = vi.spyOn(authService, 'getPermissions').mockResolvedValue({} as any);
      fetchMock.mockResolvedValueOnce(bound());
      await appStartupManager.initialize(seat);
      expect(run).toHaveBeenCalledOnce();
      const stop = vi.spyOn(workflowSchedulerService, 'stop');
      appStartupManager.waitForSeat({ externalId: seat.id, phone: '1' });
      // The scheduler waits by itself. Stopped here, a check that is running would start it again.
      expect(stop).not.toHaveBeenCalled();
      expect(await networkManager.checkNetworkStatus()).toBe(false);
      // The network comes back, but only the answer decides.
      const recovery = vi.spyOn(manager, 'handleNetworkRecovery').mockResolvedValue(undefined);
      window.dispatchEvent(new Event('network:recovered'));
      expect(recovery).not.toHaveBeenCalled();
      permissions.mockClear();
      await yes();
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
      expect(manager.getState()).toMatchObject({ authStatus: 'online', networkStatus: 'online' });
      expect(permissions).not.toHaveBeenCalled();
      window.dispatchEvent(new Event('auth:network-recovered'));
      expect(permissions).toHaveBeenCalledOnce();
    });

    it('stays local when the person signs out while the queue is read again', async () => {
      await start();
      manager.rebuildSyncQueue.mockImplementationOnce(async () => authService.logout());
      await yes();
      expect(manager.rebuildSyncQueue).toHaveBeenCalledOnce();
      expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    });

    it('goes on only for the answer, not for a later sign-in', async () => {
      await start();
      await yes();
      await yes();
      expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
      expect(manager.needsRestartForSync()).toBe(true);
    });

    it('forgets the question when the panel closes', async () => {
      await start();
      manager.cleanupStartupListeners();
      expect(appStartupManager.isWaitingForSeat()).toBe(false);
      manager.watchSessionChanges();
      await yes();
      expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    });
  });

  describe('what runs by schedule', () => {
    const waits = () => authService.isWaitingForNumber();
    const signIn = async () => {
      authService.logout();
      localStorage.clear();
      fetchMock.mockResolvedValueOnce(http(200, { guest: true }));
      await appStartupManager.initialize(seat);
      expect(waits()).toBe(false);
      fetchMock.mockResolvedValueOnce(bound());
      await authService.login({ email: 'one@example.invalid', password: 'fixture' });
      expect(waits()).toBe(true);
      authService.stopPermissionsUpdate();
      fetchMock.mockClear();
    };
    const full = () => http(402, {}, 'SEAT_LIMIT_REACHED');

    it('waits from the moment a saved sign-in is loaded', () => {
      expect(waits()).toBe(false);
      authService.restoreSession(seat.id);
      expect(waits()).toBe(true);
    });

    it('leaves the tries to the start, when that is still trying', async () => {
      await appStartupManager.initialize(seat);
      appStartupManager.keepConnecting();
      await tick();
      expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
    });

    it('waits during an outage, and no longer after a full workspace', async () => {
      await appStartupManager.initialize(seat);
      expect(waits()).toBe(true);
      fetchMock.mockResolvedValueOnce(full()).mockResolvedValueOnce(http(200, { guest: true }));
      await tick();
      expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp', 'identify']);
      expect(waits()).toBe(false);
      expect(authService.isNumberConfirmed()).toBe(false);
    });

    it('goes on at the start of a full workspace', async () => {
      fetchMock.mockResolvedValueOnce(full()).mockResolvedValueOnce(http(200, { guest: true }));
      await appStartupManager.initialize(seat);
      expect(waits()).toBe(false);
    });

    it('waits for the answer to a sign-in, and goes on when the workspace is full', async () => {
      await signIn();
      fetchMock.mockResolvedValueOnce(Response.json({ code: 'SEAT_CONFIRMATION_REQUIRED' }, { status: 409 }));
      await expect(authService.bindWhatsApp(seat as any)).rejects.toMatchObject({ code: 'SEAT_CONFIRMATION_REQUIRED' });
      expect(waits()).toBe(true);
      fetchMock.mockResolvedValueOnce(full());
      await expect(authService.bindWhatsApp(seat as any)).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
      expect(waits()).toBe(false);
      expect(authService.isNumberConfirmed()).toBe(false);
      expect(authService.isAuthenticated()).toBe(true);
    });

    it('a refusal of the sign-in before does not end the wait of a newer one', async () => {
      await signIn();
      let finish!: (value: Response) => void;
      fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
      const old = authService.bindWhatsApp(seat as any).catch(error => error);
      fetchMock.mockResolvedValueOnce(bound());
      await authService.login({ email: 'one@example.invalid', password: 'fixture' });
      finish(full());
      await old;
      expect(waits()).toBe(true);
    });

    it('a sign-in that was not connected is tried again until it is', async () => {
      await signIn();
      vi.mocked(whatsappService.getCurrentUser).mockResolvedValueOnce(null as any);
      appStartupManager.keepConnecting();
      appStartupManager.keepConnecting();
      await tick();
      expect(calls()).toEqual([]);
      await tick();
      expect(calls()).toEqual(['bind-whatsapp']);
      expect(waits()).toBe(true);
      fetchMock.mockResolvedValueOnce(bound());
      await tick();
      expect(authService.isNumberConfirmed()).toBe(true);
      expect(waits()).toBe(false);
      await tick();
      expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
    });

    describe('trying again', () => {
      const ask = () => Response.json({ code: 'SEAT_CONFIRMATION_REQUIRED' }, { status: 409 });
      let events: string[];
      const onOpen = (event: Event) => { const { detail } = event as CustomEvent; events.push(detail.seatQuestion ? 'question' : detail.noticeKey); };
      const onError = (event: Event) => events.push(`error ${(event as CustomEvent).detail.status}`);
      const onPaywall = () => events.push('upgrade');
      beforeEach(() => {
        events = [];
        window.addEventListener('billing:open-auth', onOpen);
        window.addEventListener('api:error', onError);
        window.addEventListener('billing:paywall-required', onPaywall);
      });
      afterEach(() => {
        window.removeEventListener('billing:open-auth', onOpen);
        window.removeEventListener('api:error', onError);
        window.removeEventListener('billing:paywall-required', onPaywall);
      });

      it.each([
        ['a full workspace', full, true, ['upgrade']],
        ['a refused number', () => http(403, {}, 'SEAT_DISABLED'), false, ['authSeatDisabled']],
        ['a refusal without a reason', () => http(403), false, ['authSignInToContinue']],
        ['an ended sign-in', () => http(401), false, ['authSignInToContinue']],
        ['an email that is not verified', () => http(403, {}, 'EMAIL_VERIFICATION_REQUIRED'), true, []],
        ['an error of the server that looks like a refusal', () => http(400), true, ['error 400']],
        ['the question', ask, true, ['question']],
      ])('ends with %s', async (_, answer, signedIn, expected) => {
        await signIn();
        events = [];
        fetchMock.mockImplementation(async (url: string) => url.endsWith('bind-whatsapp') ? answer() : http(200, {}));
        appStartupManager.keepConnecting();
        await tick();
        await tick();
        // The answer about the email also asks for the plan again.
        expect(calls().filter(path => path !== 'subscription')).toEqual(['bind-whatsapp']);
        expect(authService.isAuthenticated()).toBe(signedIn);
        expect(events).toEqual(expected);
      });

      it('goes on silently during an outage', async () => {
        await signIn();
        events = [];
        fetchMock.mockImplementation(async () => http(503));
        appStartupManager.keepConnecting();
        await tick();
        await tick();
        expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
        expect(whatsappService.getCurrentUser).toHaveBeenLastCalledWith(true);
        expect(events).toEqual([]);
      });

      it('goes on after a yes whose answer was missing, and then the start goes on', async () => {
        fetchMock.mockImplementationOnce(async () => ask());
        await appStartupManager.initialize(seat);
        expect(appStartupManager.isWaitingForSeat()).toBe(true);
        await expect(authService.bindWhatsApp(seat as any, 'en', { confirmNewSeat: true })).rejects.toBeInstanceOf(Error);
        appStartupManager.keepConnecting();
        await tick();
        expect(calls()).toHaveLength(3);
        fetchMock.mockResolvedValueOnce(bound());
        await tick();
        expect(authService.isNumberConfirmed()).toBe(true);
        expect(manager.getState().authStatus).toBe('online');
        expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
        expect(manager.needsRestartForSync()).toBe(false);
      });

      it('stops while the question is open', async () => {
        await signIn();
        appStartupManager.keepConnecting();
        appStartupManager.waitForSeat({ externalId: seat.id, phone: '1' });
        await tick();
        expect(calls()).toEqual([]);
      });

      it('waits until nothing is being sent', async () => {
        await signIn();
        const end = beginDispatch();
        const endOther = beginDispatch();
        fetchMock.mockImplementation(async () => bound());
        appStartupManager.keepConnecting();
        await tick();
        end();
        end();
        await tick();
        expect(calls()).toEqual([]);
        endOther();
        await tick();
        expect(authService.isNumberConfirmed()).toBe(true);
      });

      /** The next bind is answered when the test says so. */
      const hold = () => {
        let finish!: (value: Response) => void;
        fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
        return (value: Response) => { finish(value); return vi.advanceTimersByTimeAsync(0); };
      };

      it('does not end what was started during a try', async () => {
        await signIn();
        const answer = hold();
        appStartupManager.keepConnecting();
        await tick();
        const generation = authService.getSessionGeneration();
        const end = beginDispatch();
        await answer(bound());
        expect(authService.getSessionGeneration()).toBe(generation);
        end();
        fetchMock.mockResolvedValueOnce(bound());
        await tick();
        expect(authService.isNumberConfirmed()).toBe(true);
      });

      it.each([
        ['the question', ask, 'question', true],
        ['a refusal', () => http(403, {}, 'SEAT_DISABLED'), 'authSeatDisabled', false],
        ['a full workspace', full, 'upgrade', true],
      ])('takes %s only after what was started during the try has ended', async (_, answer, event, signedIn) => {
        await signIn();
        const send = hold();
        events = [];
        appStartupManager.keepConnecting();
        await tick();
        const generation = authService.getSessionGeneration();
        const permissions = authService.getState().lastPermissions;
        const end = beginDispatch();
        await send(answer());
        await tick();
        expect(authService.getSessionGeneration()).toBe(generation);
        expect(authService.getState().lastPermissions).toBe(permissions);
        expect(waits()).toBe(true);
        expect(calls()).toEqual(['bind-whatsapp']);
        end();
        events = [];
        fetchMock.mockImplementationOnce(async () => answer());
        await tick();
        expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
        expect(events).toEqual([event]);
        expect(authService.isAuthenticated()).toBe(signedIn);
      });

      it('leaves a newer sign-in alone when the old one is refused', async () => {
        await signIn();
        const answer = hold();
        events = [];
        appStartupManager.keepConnecting();
        await tick();
        authService._applyAuthenticatedSession(authService.getState().userAuth as any, false, false);
        await answer(http(403, {}, 'SEAT_DISABLED'));
        await tick();
        expect(authService.isAuthenticated()).toBe(true);
        expect(events).toEqual([]);
        expect(calls()).toEqual(['bind-whatsapp']);
      });

      it.each([
        ['a sign-out', () => authService.logout()], ['the end of the panel', () => manager.cleanupStartupListeners()],
      ])('ends with %s, also during a try and while the number is read', async (_, end) => {
        await signIn();
        appStartupManager.keepConnecting();
        end();
        await tick();
        expect(calls()).toEqual([]);

        await signIn();
        const answer = hold();
        appStartupManager.keepConnecting();
        await tick();
        end();
        await answer(http(503));
        await tick();
        expect(calls()).toEqual(['bind-whatsapp']);

        await signIn();
        let found!: (value: any) => void;
        vi.mocked(whatsappService.getCurrentUser).mockImplementationOnce(() => new Promise(resolve => { found = resolve; }));
        appStartupManager.keepConnecting();
        await tick();
        end();
        found(seat);
        await tick();
        expect(calls()).toEqual([]);
      });
    });
  });

  it('respects the seat limit without retrying or deleting the stored login', async () => {
    fetchMock.mockResolvedValueOnce(http(402, {}, 'SEAT_LIMIT_REACHED'))
      .mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'identify']);
    expect(localStorage.getItem('wa-plus-auth-token')).toBe('access-fixture');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('does not recurse into startup when refresh and bind both reject the token', async () => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user, tenant, expiresAt: 1 }));
    const reauth = vi.fn().mockResolvedValue(false);
    apiClient.setUnauthorizedHandler(reauth);
    fetchMock.mockResolvedValueOnce(http(401)).mockResolvedValueOnce(http(401))
      .mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    expect(reauth).not.toHaveBeenCalled();
    expect(calls()).toEqual(['refresh-token', 'bind-whatsapp', 'identify']);
    expect(authService.isAuthenticated()).toBe(false);
  });

  it('coalesces online events, ignores a response for another seat and keeps the saved account', async () => {
    await appStartupManager.initialize(seat);
    fetchMock.mockResolvedValueOnce(http(200, {
      token: 'wrong-seat', tenant, user: { ...user, externalId: 'two@c.us' }, permissions: {},
    }));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('auth:network-recovered'));
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
    expect(localStorage.getItem('wa-plus-auth-token')).toBe('access-fixture');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('does not grant another WhatsApp account the cached seat permissions', async () => {
    const exp = Math.floor(Date.now() / 1000) + 900;
    const claims = btoa(JSON.stringify({ exp, operations: { messageFunctions: true } }));
    localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify({ entitlementToken: 'a.' + claims + '.b' }));
    await appStartupManager.initialize({ id: 'different@c.us' });
    expect(authService.getState().lastPermissions?.operations.messageFunctions).toBe(false);
    expect(manager.rebuildSyncQueue).not.toHaveBeenCalled();
  });

  it('does not let an old guest response overwrite a newer manual sign-in', async () => {
    localStorage.clear();
    let resolveGuest!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveGuest = resolve; }));
    const guest = authService.identify(seat as any);
    fetchMock.mockResolvedValueOnce(bound());
    await authService.login({ email: 'one@example.invalid', password: 'fixture' });
    resolveGuest(http(200, { guest: true }));
    await expect(guest).rejects.toMatchObject({ name: 'StaleSignInError' });
    expect(authService.isAuthenticated()).toBe(true);
    expect(apiClient.getAuthToken()).toBe('bound-fixture');
  });

  it('clears a rejected session when the API returns after an outage', async () => {
    await appStartupManager.initialize(seat);
    fetchMock.mockResolvedValueOnce(http(401)).mockResolvedValueOnce(http(200, { guest: true }));
    await tick();
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp', 'identify']);
    expect(authService.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('wa-plus-auth-token')).toBeNull();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('rebuilds the queue once when offline identification later returns a session', async () => {
    localStorage.clear();
    await appStartupManager.initialize(seat);
    expect(manager.rebuildSyncQueue).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(bound());
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls()).toEqual(['identify', 'identify']);
    expect(authService.isAuthenticated()).toBe(true);
    expect(manager.rebuildSyncQueue).toHaveBeenCalledOnce();
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(manager.rebuildSyncQueue.mock.invocationCallOrder[0])
      .toBeLessThan(manager.handleOnlineInitialization.mock.invocationCallOrder[0]);
  });

  it.each(['network', 'service unavailable'])('defers binding a stale token on refresh failure (%s)', async kind => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user, tenant, expiresAt: 1 }));
    fetchMock.mockImplementationOnce(() => kind === 'network'
      ? Promise.reject(new TypeError('Failed to fetch')) : http(503, {}, 'UNAVAILABLE'));
    fetchMock.mockResolvedValueOnce(http(401, {}, 'REJECTED'));
    await appStartupManager.initialize(seat);
    expect(calls()).toEqual(['refresh-token']);
    expect(authService.isAuthenticated()).toBe(true);
    expect(localStorage.getItem('wa-plus-auth-token')).toBe('access-fixture');
    fetchMock.mockReset()
      .mockResolvedValueOnce(http(200, { refreshRequired: true, token: 'fresh', expiresAt: 2_000_000_000 }))
      .mockResolvedValueOnce(bound());
    await tick();
    expect(calls()).toEqual(['refresh-token', 'bind-whatsapp']);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh');
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  it('recovers as a guest after an explicit rejection followed by an identify outage', async () => {
    await appStartupManager.initialize(seat);
    fetchMock.mockResolvedValueOnce(http(401, {}, 'INVALID_TOKEN'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await tick();
    expect(authService.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('wa-plus-auth-token')).toBeNull();
    fetchMock.mockResolvedValueOnce(http(200, { guest: true }));
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp', 'identify', 'identify']);
    expect(manager.rebuildSyncQueue).not.toHaveBeenCalled();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('times out an unresponsive seat bind and preserves the session', async () => {
    fetchMock.mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const startup = appStartupManager.initialize(seat);
    await vi.advanceTimersByTimeAsync(15_000);
    await startup;
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(authService.isAuthenticated()).toBe(true);
    expect(calls()).toEqual(['bind-whatsapp']);
  });

  it('discards a late refresh after sign-out without sending a bind', async () => {
    localStorage.setItem('wapro-auth-session', JSON.stringify({ user, tenant, expiresAt: 1 }));
    let finish!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const startup = appStartupManager.initialize(seat);
    authService.logout();
    finish(http(200, { refreshRequired: true, token: 'stale', expiresAt: 2_000_000_000 }));
    await startup;
    await tick();
    expect(calls()).toEqual(['refresh-token']);
    expect(apiClient.getAuthToken()).toBeNull();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('does not install a late startup result or re-arm timers after cleanup', async () => {
    let finish!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const startup = appStartupManager.initialize(seat);
    manager.cleanupStartupListeners();
    finish(bound());
    await startup;
    window.dispatchEvent(new Event('online'));
    await tick();
    expect(calls()).toEqual(['bind-whatsapp']);
    expect(localStorage.getItem('wa-plus-auth-token')).toBe('access-fixture');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it('keeps the normal guest startup path', async () => {
    localStorage.clear();
    fetchMock.mockResolvedValueOnce(http(200, { guest: true }));
    await appStartupManager.initialize(seat);
    expect(calls()).toEqual(['identify']);
    expect(authService.isAuthenticated()).toBe(false);
  });

  it('stops after logout even when a retry was in flight', async () => {
    await appStartupManager.initialize(seat);
    let finish!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('auth:network-recovered'));
    await vi.advanceTimersByTimeAsync(0);
    await tick();
    expect(calls()).toEqual(['bind-whatsapp', 'bind-whatsapp']);
    authService.logout();
    finish(bound());
    await tick();
    expect(authService.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('wa-plus-auth-token')).toBeNull();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(['cleanup', 'another login', 'another WhatsApp account'])('stops retrying after %s', async reason => {
    await appStartupManager.initialize(seat);
    if (reason === 'cleanup') manager.cleanupStartupListeners();
    if (reason === 'another login') {
      fetchMock.mockResolvedValueOnce(http(200, { user: { id: 8 }, token: 'other', permissions: {} }));
      await authService.login({ email: 'other@example.invalid', password: 'fixture' });
    }
    if (reason === 'another WhatsApp account') {
      vi.mocked(whatsappService.getCurrentUser).mockResolvedValue({ id: 'two@c.us' } as any);
    }
    await tick();
    expect(calls()).toEqual(reason === 'another login' ? ['bind-whatsapp', 'login'] : ['bind-whatsapp']);
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });
});
