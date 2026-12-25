import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appStartupManager } from '../../src/services/appStartupManager';
import { StaleSignInError, authService } from '../../src/services/authService';
import { apiClient } from '../../src/services/apiClient';
import { getConnection, getCover } from '../../src/services/access';
import { beginDispatch } from '../../src/services/bulkDispatchSession';
import { cacheSubscriptionSnapshot, getCachedSubscriptionSnapshot } from '../../src/services/billingService';
import * as settings from '../../src/services/syncTimeManager';
import { whatsappService } from '../../src/services/whatsapp';
import { websocketService } from '../../src/services/websocketService';
import {
  readSession, readSignIn, sessionKey, setOpenNumber, signInKey, type StoredSession,
} from '../../src/services/auth/sessionStore';

const manager = appStartupManager as any;
const ONE = { id: '6580001111@c.us', name: 'One' } as any;
const TWO = { id: '6580002222@c.us', name: 'Two' } as any;
const LATER = 2_000_000_000;

const account = (id: number, tenant = 7, token = `token-${id}`) =>
  ({ token, user: { id, role: 'owner' }, tenant: { id: tenant }, expiresAt: LATER, permissions: {} }) as any;
const ok = (data: object) => Response.json({ code: 0, data });
const refuse = (status: number, code: string | number = status, data?: object) => Response.json({ code, data }, { status });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

/** What the server answers for each path, in order. The last answer stays. */
let answers: Record<string, Array<() => Response | Promise<Response>>>;
let calls: Array<{ path: string; token: string | null; body: any }>;
const bindings = () => calls.filter((call) => call.path === 'bind-whatsapp').map((call) => call.token);

const put = (key: string, value: object | null) =>
  (value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key));
/** Another tab writes to the storage: this page gets the event. */
const elsewhere = (key: string, value: object | null) => {
  put(key, value);
  window.dispatchEvent(new StorageEvent('storage', { key }));
};
/** The panel is loaded again: only the storage is left. */
const reload = () => {
  manager.cleanupStartupListeners();
  authService.cleanup();
  authService.logout({ savedElsewhere: true });
  authService._workedFor = null;
  setOpenNumber(null);
};
const signIn = (options?: object) => authService.login({ email: 'ana@example.com', password: 'fixture' }, options);
const stored = (number = ONE.id): StoredSession | null => readSession(number);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(ONE);
  vi.spyOn(manager, 'rebuildSyncQueue').mockResolvedValue(undefined);
  vi.spyOn(manager, 'handleOnlineInitialization').mockResolvedValue(undefined);
  reload();
  localStorage.clear();
  calls = [];
  answers = { identify: [() => ok({ guest: true })] };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.split('/').pop()!;
    const headers = init.headers as Record<string, string>;
    calls.push({ path, token: headers.Authorization?.replace('Bearer ', '') ?? null, body: JSON.parse(String(init.body || 'null')) });
    const queue = answers[path];
    if (!queue) throw new Error(`unexpected request ${path}`);
    return (queue.length > 1 ? queue.shift()! : queue[0])();
  });
});

afterEach(() => {
  reload();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('a sign-in is saved for the open WhatsApp number', () => {
  it('goes back and forth between two numbers without a refusal', async () => {
    put(sessionKey(ONE.id), account(1));
    put(sessionKey(TWO.id), account(2));
    answers['bind-whatsapp'] = [() => ok(account(1)), () => ok(account(2)), () => ok(account(1))];
    for (const [seat, id] of [[ONE, 1], [TWO, 2], [ONE, 1]] as const) {
      await appStartupManager.initialize(seat);
      expect(authService.getUserId()).toBe(id);
      reload();
    }
    expect(bindings()).toEqual(['token-1', 'token-2', 'token-1']);
    expect([stored(ONE.id)?.user.id, stored(TWO.id)?.user.id]).toEqual([1, 2]);
  });

  it('never uses the sign-in of one number for another', async () => {
    put(sessionKey(ONE.id), account(1));
    await appStartupManager.initialize(TWO);
    expect(authService.isAuthenticated()).toBe(false);
    expect(bindings()).toEqual([]);
    expect(stored(ONE.id)?.token).toBe('token-1');
  });

  it('forgets the plan of another workspace and keeps its own', () => {
    put(sessionKey(ONE.id), account(1, 7));
    put(sessionKey(TWO.id), account(2, 8));
    cacheSubscriptionSnapshot({ tenantId: 7, planCode: 'business' } as any);
    authService.restoreSession(ONE.id);
    expect(getCachedSubscriptionSnapshot()?.tenantId).toBe(7);
    authService.restoreSession(TWO.id);
    expect(getCachedSubscriptionSnapshot()).toBeNull();
  });

  it('signs out only the open number', () => {
    put(sessionKey(ONE.id), account(1));
    put(signInKey(ONE.id), { ...account(3), id: 'new' });
    put(sessionKey(TWO.id), account(2));
    authService.restoreSession(ONE.id);
    authService.logout();
    expect([stored(ONE.id), readSignIn(ONE.id)]).toEqual([null, null]);
    expect(stored(TWO.id)?.token).toBe('token-2');
  });

  it('removes the sign-in of earlier versions', () => {
    for (const key of ['wa-plus-auth-token', 'wapro-refresh-token', 'wapro-auth-session']) localStorage.setItem(key, 'old');
    expect(authService.restoreSession(ONE.id)).toBe(false);
    expect(localStorage).toHaveLength(0);
  });
});

describe('a new sign-in', () => {
  beforeEach(() => {
    setOpenNumber(ONE.id);
    answers.login = [() => ok(account(5))];
  });

  it('is saved on its own until it is connected, and may be answered with another seat', async () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    await signIn();
    expect(readSignIn(ONE.id)?.user.id).toBe(5);
    expect(stored()?.user.id).toBe(1);
    answers['bind-whatsapp'] = [() => ok(account(6, 7, 'connected'))];
    await authService.bindWhatsApp(ONE);
    expect(readSignIn(ONE.id)).toBeNull();
    expect(stored()?.token).toBe('connected');
  });

  it('goes on after a reload while connecting is slow, and after it failed for a moment', async () => {
    await signIn();
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise, () => refuse(503),
      () => ok({ ...account(5, 7, 'connected'), user: { id: 5, externalId: ONE.id } })];
    const lost = authService.bindWhatsApp(ONE).catch((error) => error);
    await vi.advanceTimersByTimeAsync(0);
    reload();
    slow.resolve(ok(account(5, 7, 'late')));
    expect(await lost).toBeInstanceOf(StaleSignInError);
    expect(stored()).toBeNull();

    await appStartupManager.initialize(ONE);
    expect(authService.getUserId()).toBe(5);
    expect(readSignIn(ONE.id)?.user.id).toBe(5);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readSignIn(ONE.id)).toBeNull();
    expect(stored()?.token).toBe('connected');
  });

  it('is not saved when it was cancelled before the answer', async () => {
    await expect(signIn({ isCurrent: () => false })).rejects.toThrow(StaleSignInError);
    expect(readSignIn(ONE.id)).toBeNull();
  });

  it('is not brought back by a late connection after a sign-out', async () => {
    await signIn();
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise];
    const pending = authService.bindWhatsApp(ONE).catch((error) => error);
    await vi.advanceTimersByTimeAsync(0);
    authService.logout();
    slow.resolve(ok(account(5)));
    expect(await pending).toBeInstanceOf(StaleSignInError);
    expect([stored(), readSignIn(ONE.id)]).toEqual([null, null]);
  });

  it('is not connected any more when another tab replaced it', async () => {
    await signIn();
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise];
    const pending = authService.bindWhatsApp(ONE).catch((error) => error);
    await vi.advanceTimersByTimeAsync(0);
    elsewhere(signInKey(ONE.id), { ...account(9), id: 'other tab' });
    slow.resolve(ok(account(5)));
    expect(await pending).toBeInstanceOf(StaleSignInError);
    expect(stored()).toBeNull();
    expect(readSignIn(ONE.id)?.user.id).toBe(9);
  });

  it('saves nothing under an empty number', async () => {
    setOpenNumber(null);
    await signIn();
    expect(Object.keys(localStorage).filter((key) => /^wapro_s(ession|ignin)/.test(key))).toEqual([]);
  });

  it('keeps a renewed token of its own and leaves the connected one alone', async () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    await signIn();
    authService._onTokenRefreshed('renewed', LATER + 1);
    expect(readSignIn(ONE.id)).toMatchObject({ token: 'renewed', expiresAt: LATER + 1 });
    expect(stored()?.token).toBe('token-1');
  });

  it('is tried again at the next start when the panel closed between the two writes', async () => {
    put(sessionKey(ONE.id), account(5, 7, 'connected'));
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
    answers['bind-whatsapp'] = [() => ok(account(5, 7, 'again'))];
    await appStartupManager.initialize(ONE);
    expect(readSignIn(ONE.id)).toBeNull();
    expect(stored()?.token).toBe('again');
  });
});

describe('a new sign-in that the server refuses at the start', () => {
  const REFUSALS = [
    ['full', 402, 'SEAT_LIMIT_REACHED'],
    ['disabled', 403, 'SEAT_DISABLED'],
    ['mismatch', 409, 'WHATSAPP_MISMATCH'],
  ] as const;
  let notices: string[];
  const onOpen = (event: Event) => notices.push((event as CustomEvent).detail.noticeKey);
  beforeEach(() => {
    notices = [];
    window.addEventListener('billing:open-auth', onOpen);
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
  });
  afterEach(() => window.removeEventListener('billing:open-auth', onOpen));

  it('returns to the former one when it is over', async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(401), () => ok(account(1))];
    await appStartupManager.initialize(ONE);
    expect(bindings()).toEqual(['token-5', 'token-1']);
    expect(authService.getUserId()).toBe(1);
    expect(authService.isAuthenticated()).toBe(true);
    expect(readSignIn(ONE.id)).toBeNull();
    expect(notices).toEqual(['authSignInAgain']);
    reload();
    await appStartupManager.initialize(ONE);
    expect(bindings().at(-1)).toBe('token-1');
  });

  it('is signed out without a former one when it is over', async () => {
    answers['bind-whatsapp'] = [() => refuse(401)];
    await appStartupManager.initialize(ONE);
    expect(authService.isAuthenticated()).toBe(false);
    expect(readSignIn(ONE.id)).toBeNull();
  });

  it.each(REFUSALS)('is kept, also next to a former one, and a reload asks the server again (%s)', async (_, status, code) => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(status, code)];
    for (const tries of [1, 2]) {
      await appStartupManager.initialize(ONE);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(bindings()).toEqual(Array(tries).fill('token-5'));
      expect(authService.getUserId()).toBe(5);
      expect(getCover()).toBe(code);
      expect(readSignIn(ONE.id)?.user.id).toBe(5);
      expect(stored()?.user.id).toBe(1);
      reload();
    }
    expect(notices).toEqual([]);
  });

  it('goes online with the former one when it ends with a later try', async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(503), () => refuse(401), () => ok(account(1))];
    await appStartupManager.initialize(ONE);
    expect(manager.getState().authStatus).toBe('offline');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(bindings()).toEqual(['token-5', 'token-5', 'token-1']);
    expect(authService.getUserId()).toBe(1);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it('names the account that has to sign in again', async () => {
    const opened: any[] = [];
    const remember = (event: Event) => opened.push((event as CustomEvent).detail.noticeParams);
    window.addEventListener('billing:open-auth', remember);
    put(sessionKey(ONE.id), account(1));
    put(signInKey(ONE.id), { ...account(5), user: { id: 5, email: 'eva@example.com' }, id: 'new' });
    answers['bind-whatsapp'] = [() => refuse(401), () => ok(account(1))];
    await appStartupManager.initialize(ONE);
    window.removeEventListener('billing:open-auth', remember);
    expect(opened).toEqual([{ account: 'eva@example.com' }]);
  });

  it('is kept after a temporary error, also with a former one', async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(503)];
    await appStartupManager.initialize(ONE);
    expect(authService.getUserId()).toBe(5);
    expect(readSignIn(ONE.id)?.id).toBe('new');
    expect(stored()?.user.id).toBe(1);
  });

  it('does not take a newer one of another tab with it', async () => {
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise];
    const start = appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(0);
    elsewhere(signInKey(ONE.id), { ...account(9), id: 'newer' });
    slow.resolve(refuse(401));
    await start;
    expect(readSignIn(ONE.id)?.id).toBe('newer');
  });
});

describe('a refused sign-in', () => {
  const refusedLate = async (change: () => void, next = 1) => {
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise, () => ok(account(next))];
    const start = appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(0);
    change();
    slow.resolve(refuse(401));
    await start;
  };

  it('returns to the former one and leaves a newer sign-in of another tab', async () => {
    put(sessionKey(ONE.id), account(1));
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
    await refusedLate(() => put(signInKey(ONE.id), { ...account(9), id: 'newer' }));
    expect(readSignIn(ONE.id)?.id).toBe('newer');
  });

  it('goes on with the session that another tab has saved meanwhile', async () => {
    put(sessionKey(ONE.id), account(1));
    await refusedLate(() => put(sessionKey(ONE.id), account(9)), 9);
    expect(authService.getUserId()).toBe(9);
    expect(stored()?.user.id).toBe(9);
  });
});

describe('giving up a new sign-in', () => {
  beforeEach(() => {
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
  });

  it('returns to the former account and connects it again', async () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    answers['bind-whatsapp'] = [() => ok(account(1, 7, 'again'))];
    await appStartupManager.giveUpSignIn(ONE);
    expect(bindings()).toEqual(['token-1']);
    expect(authService.getUserId()).toBe(1);
    expect(stored()?.token).toBe('again');
    expect(readSignIn(ONE.id)).toBeNull();
  });

  describe('when the former account cannot be connected', () => {
    let notices: string[];
    const onOpen = (event: Event) => notices.push((event as CustomEvent).detail.noticeKey);
    beforeEach(async () => {
      notices = [];
      window.addEventListener('billing:open-auth', onOpen);
      put(sessionKey(ONE.id), account(1));
      answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED')];
      await appStartupManager.initialize(ONE);
      notices = [];
    });
    afterEach(() => window.removeEventListener('billing:open-auth', onOpen));

    it('tries again after a temporary error', async () => {
      answers['bind-whatsapp'] = [() => refuse(503), () => refuse(503), () => ok({ ...account(1), user: { id: 1, externalId: ONE.id } })];
      await appStartupManager.giveUpSignIn(ONE);
      expect(authService.getUserId()).toBe(1);
      expect(manager.getState().authStatus).toBe('offline');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(bindings()).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(manager.getState().authStatus).toBe('online');
      expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(600_000);
      expect(bindings()).toHaveLength(4);
    });

    it('signs out and says why when it is over', async () => {
      answers['bind-whatsapp'] = [() => refuse(401)];
      await appStartupManager.giveUpSignIn(ONE);
      expect(authService.isAuthenticated()).toBe(false);
      expect(stored()).toBeNull();
      expect(notices).toEqual(['authSignInAgain']);
    });
  });

  it('goes on with the former account in a panel that was online with it', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1))];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    const during: any[] = [];
    const stop = vi.spyOn(manager, 'stopSync');
    answers['bind-whatsapp'] = [() => {
      during.push(manager.getState().authStatus, stop.mock.calls.length);
      return ok(account(1));
    }];
    await appStartupManager.giveUpSignIn(ONE);
    expect(during).toEqual(['offline', 1]);
    expect(authService.getUserId()).toBe(1);
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledTimes(2);
  });

  it('connects the former account again when the network comes back after the no', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1))];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED')];
    await expect(authService.bindWhatsApp(ONE)).rejects.toMatchObject({ code: 'SEAT_CONFIRMATION_REQUIRED' });
    answers['bind-whatsapp'] = [() => refuse(503), () => ok({ ...account(1), user: { id: 1, externalId: ONE.id } })];
    await appStartupManager.giveUpSignIn(ONE);
    expect(manager.getState().authStatus).toBe('offline');
    window.dispatchEvent(new Event('auth:network-recovered'));
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState().authStatus).toBe('online');
    expect(authService.getUserId()).toBe(1);
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledTimes(2);
  });

  it('goes online when the network comes back while the former account is connecting', async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED')];
    await appStartupManager.initialize(ONE);
    const answer = deferred<Response>();
    answers['bind-whatsapp'] = [() => answer.promise, () => ok({ ...account(1), user: { id: 1, externalId: ONE.id } })];
    const done = appStartupManager.giveUpSignIn(ONE);
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('auth:network-recovered'));
    await vi.advanceTimersByTimeAsync(0);
    answer.resolve(ok({ ...account(1), user: { id: 1, externalId: ONE.id } }));
    await done;
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(bindings()).toEqual(['token-5', 'token-1']);
  });

  it.each([['at once', true], ['with the next try', false]])('is not disturbed by the network monitor (connected %s)', async (_, first) => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    const former = () => ok({ ...account(1), user: { id: 1, externalId: ONE.id } });
    answers['bind-whatsapp'] = [former];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    manager.startNetworkMonitoring();
    vi.spyOn(settings, 'isCloudSyncTurnedOn').mockResolvedValue(true);
    await signIn();
    const answer = deferred<Response>();
    answers['bind-whatsapp'] = [() => answer.promise, former];
    const done = appStartupManager.giveUpSignIn(ONE);
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('network:recovered'));
    await vi.advanceTimersByTimeAsync(0);
    answer.resolve(first ? former() : refuse(503));
    await done;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledTimes(2);
    expect(bindings()).toEqual(['token-1', 'token-1', ...(first ? [] : ['token-1'])]);
  });

  it('is tried again as a visitor when the former account is refused and the server fails', async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED')];
    await appStartupManager.initialize(ONE);
    answers['bind-whatsapp'] = [() => refuse(401)];
    answers.identify = [() => refuse(503), () => ok({ guest: true })];
    await appStartupManager.giveUpSignIn(ONE);
    const before = calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.slice(before).map((call) => call.path)).toEqual(['identify']);
  });

  it('does not lose the panel when a sign-in is saved after the start as a visitor', async () => {
    localStorage.clear();
    answers.identify = [() => refuse(503)];
    await appStartupManager.initialize(ONE);
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1))];
    window.dispatchEvent(new Event('auth:network-recovered'));
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it('does not fail loudly when going online fails', async () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    answers['bind-whatsapp'] = [() => ok(account(1))];
    manager.handleOnlineInitialization.mockRejectedValueOnce(new Error('storage'));
    await expect(appStartupManager.giveUpSignIn(ONE)).resolves.toBeUndefined();
  });

  it('keeps a new sign-in whose workspace is full, and nothing runs meanwhile', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1)), () => refuse(402, 'SEAT_LIMIT_REACHED')];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    await expect(authService.bindWhatsApp(ONE)).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
    appStartupManager.keepConnecting();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(bindings()).toHaveLength(2);
    expect(authService.getUserId()).toBe(5);
    expect(stored()?.user.id).toBe(1);
    expect(getCover()).toBe('SEAT_LIMIT_REACHED');
    expect(authService.isWaitingForNumber()).toBe(true);
  });

  it('is also noticed by a later try, when another tab ended the new one', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1))];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    appStartupManager.keepConnecting();
    put(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(authService.getUserId()).toBe(1);
    expect(manager.getState().authStatus).toBe('online');
  });

  it('does not happen because something is being sent when the answer comes', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    const answer = deferred<Response>();
    answers['bind-whatsapp'] = [() => ok(account(1)), () => answer.promise, () => ok(account(5))];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    appStartupManager.keepConnecting();
    await vi.advanceTimersByTimeAsync(30_000);
    const end = beginDispatch();
    answer.resolve(ok(account(5)));
    await vi.advanceTimersByTimeAsync(0);
    end();
    expect(authService.getUserId()).toBe(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(authService.isNumberConfirmed()).toBe(true);
    expect(stored()?.user.id).toBe(5);
  });

  it('happens when a later try finds that it is over', async () => {
    localStorage.clear();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1)), () => refuse(401), () => ok(account(1))];
    answers.login = [() => ok(account(5))];
    await appStartupManager.initialize(ONE);
    await signIn();
    // While WhatsApp shows another number, nothing is connected.
    vi.mocked(whatsappService.getCurrentUser).mockResolvedValueOnce(TWO);
    appStartupManager.keepConnecting();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(bindings()).toEqual(['token-1']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bindings()).toEqual(['token-1', 'token-5', 'token-1']);
    expect(authService.getUserId()).toBe(1);
  });

  it('signs out without a former account', async () => {
    authService.restoreSession(ONE.id);
    await appStartupManager.giveUpSignIn(ONE);
    expect(authService.isAuthenticated()).toBe(false);
    expect(calls).toEqual([]);
    expect(readSignIn(ONE.id)).toBeNull();
  });
});

describe('the seat question at the start', () => {
  it('goes online with the former account after a no', async () => {
    put(sessionKey(ONE.id), account(1));
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED'), () => ok(account(1))];
    await appStartupManager.initialize(ONE);
    expect(manager.isWaitingForSeat()).toBe(true);
    expect(authService.getUserId()).toBe(5);
    await appStartupManager.giveUpSignIn(ONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(authService.getUserId()).toBe(1);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(manager.needsRestartForSync()).toBe(false);
    // The question is over: a later change does not count as its answer.
    await authService.bindWhatsApp(ONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect(manager.needsRestartForSync()).toBe(false);
  });

  it('replaces the former account after a yes', async () => {
    put(sessionKey(ONE.id), account(1));
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED'), () => ok(account(6))];
    await appStartupManager.initialize(ONE);
    await authService.bindWhatsApp(ONE, 'en', { confirmNewSeat: true });
    expect(stored()?.user.id).toBe(6);
    expect(readSignIn(ONE.id)).toBeNull();
    expect(manager.getState().authStatus).toBe('online');
  });
});

describe('two tabs with the same number', () => {
  beforeEach(() => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
  });

  it('are signed out together, and a renewed token does not undo it', () => {
    elsewhere(sessionKey(ONE.id), null);
    expect(authService.isAuthenticated()).toBe(false);
    expect(apiClient.getAuthToken()).toBeNull();
    authService._onTokenRefreshed('renewed', LATER);
    expect(stored()).toBeNull();
  });

  it.each([
    ['a renewed token', () => authService._onTokenRefreshed('renewed', LATER)],
    ['new permissions', () => authService._saveSession()],
  ])('do not write %s over a sign-out or another account before the event arrives', (_, save) => {
    put(sessionKey(ONE.id), account(9));
    save();
    expect(stored()?.user.id).toBe(9);
    put(sessionKey(ONE.id), null);
    save();
    expect(stored()).toBeNull();
  });

  it('do not bring a session back with the answer to a 401', async () => {
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise];
    const pending = authService.bindWhatsApp(ONE).catch((error) => error);
    await vi.advanceTimersByTimeAsync(0);
    put(sessionKey(ONE.id), null);
    slow.resolve(ok(account(1, 7, 'late')));
    expect(await pending).toBeInstanceOf(StaleSignInError);
    expect(stored()).toBeNull();
  });

  it('share a renewed token', () => {
    elsewhere(sessionKey(ONE.id), { ...account(1), token: 'renewed', expiresAt: LATER + 5 });
    expect(apiClient.getAuthToken()).toBe('renewed');
    expect(authService.getState().userAuth).toMatchObject({ token: 'renewed', expiresAt: LATER + 5 });
    authService._saveSession();
    expect(stored()).toMatchObject({ token: 'renewed', expiresAt: LATER + 5 });
  });

  it('do not take over the token of another account', () => {
    elsewhere(sessionKey(ONE.id), account(9));
    expect(apiClient.getAuthToken()).toBe('token-1');
  });

  it('ignore a sign-in that is not connected yet, and other numbers', () => {
    elsewhere(signInKey(ONE.id), { ...account(9), id: 'other tab' });
    elsewhere(sessionKey(TWO.id), null);
    expect(authService.getUserId()).toBe(1);
    expect(apiClient.getAuthToken()).toBe('token-1');
  });

  it('leave a new sign-in alone when the former one is signed out', () => {
    put(signInKey(ONE.id), { ...account(5), id: 'mine' });
    authService.restoreSession(ONE.id);
    elsewhere(sessionKey(ONE.id), null);
    expect(authService.getUserId()).toBe(5);
  });

  it('do not stop a panel that has worked for another number', () => {
    authService._saveConnected();
    authService.restoreSession(TWO.id);
    put(sessionKey(TWO.id), account(3));
    authService.restoreSession(TWO.id);
    elsewhere(sessionKey(TWO.id), account(4));
    expect(getCover()).toBeNull();
  });

  it('keep the next sign-in of the tab that signed out', () => {
    put(signInKey(ONE.id), { ...account(9), id: 'next' });
    elsewhere(sessionKey(ONE.id), null);
    expect(authService.isAuthenticated()).toBe(false);
    expect(readSignIn(ONE.id)?.id).toBe('next');
  });

  it('keep a newer token when the refusal of the older one comes late', async () => {
    const late = deferred<Response>();
    answers['bind-whatsapp'] = [() => ok(account(1)), () => late.promise, () => ok({ ...account(1), token: 'newer' })];
    await appStartupManager.initialize(ONE);
    const renewed = appStartupManager.renewSignIn(ONE);
    await vi.advanceTimersByTimeAsync(0);
    elsewhere(sessionKey(ONE.id), { ...account(1), token: 'newer' });
    late.resolve(refuse(401));
    expect(await renewed).toBe(false);
    expect(stored()?.token).toBe('newer');
    expect(getConnection()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(bindings().at(-1)).toBe('newer');
    expect(getConnection()).toBe('connected');
  });

  it('are signed out when the whole storage is cleared', () => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(authService.isAuthenticated()).toBe(false);
  });
});

describe('a late answer after another tab connected another account', () => {
  const lateAnswer = async (answer: () => Response, change = elsewhere) => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => ok(account(1))];
    await appStartupManager.initialize(ONE);
    const slow = deferred<Response>();
    answers['bind-whatsapp'] = [() => slow.promise, () => ok(account(2, 8))];
    const renewed = appStartupManager.renewSignIn(ONE);
    await vi.advanceTimersByTimeAsync(0);
    change(sessionKey(ONE.id), account(2, 8));
    slow.resolve(answer());
    await renewed;
    await vi.advanceTimersByTimeAsync(0);
  };

  it.each([
    ['yes', () => ok(account(1))],
    ['yes for another number', () => ok({ ...account(1), user: { id: 1, externalId: TWO.id } })],
    ['a full workspace', () => refuse(402, 'SEAT_LIMIT_REACHED')],
    ['a question', () => refuse(409, 'SEAT_CONFIRMATION_REQUIRED', { seatsUsed: 1 })],
    ['a refused token', () => refuse(401)],
    ['no answer for now', () => refuse(503)],
  ])('%s: the panel stays as it is until it is loaded again', async (_, answer) => {
    const upgrade = vi.fn();
    window.addEventListener('billing:paywall-required', upgrade);
    await lateAnswer(answer);
    await vi.advanceTimersByTimeAsync(300_000);
    window.removeEventListener('billing:paywall-required', upgrade);
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    expect(appStartupManager.isWaitingForSeat()).toBe(false);
    expect(upgrade).not.toHaveBeenCalled();
    expect(bindings()).toEqual(['token-1', 'token-1']);
    expect(authService.getUserId()).toBe(1);
    expect(stored()?.user.id).toBe(2);
  });

  it.each([
    ['a full workspace', () => refuse(402, 'SEAT_LIMIT_REACHED')], ['a refused token', () => refuse(401)], ['yes', () => ok(account(1))],
  ])('%s, before the browser has told this tab: the panel has to be loaded again', async (_, answer) => {
    await lateAnswer(answer, put);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    expect(bindings()).toEqual(['token-1', 'token-1']);
    expect(authService.getUserId()).toBe(1);
    expect(stored()?.user.id).toBe(2);
  });

  it('also stops a tab that lost its connection, or whose own new sign-in is refused', async () => {
    await lateAnswer(() => refuse(503), () => {});
    expect(getConnection()).toBe('waiting');
    elsewhere(sessionKey(ONE.id), account(2, 8));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    expect(bindings()).toEqual(['token-1', 'token-1']);

    reload();
    await lateAnswer(() => ok(account(1)), () => {});
    answers.login = [() => ok(account(5))];
    await signIn();
    expect(readSignIn(ONE.id)?.user.id).toBe(5);
    put(sessionKey(ONE.id), account(2, 8));
    await appStartupManager.giveUpSignIn(ONE);
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    // It would come first when the panel is loaded again.
    expect(readSignIn(ONE.id)).toBeNull();
  });
});

describe('an account that waits to be connected while another tab connects another one', () => {
  beforeEach(() => put(sessionKey(ONE.id), account(1)));

  it('goes on with the account that is saved now', async () => {
    answers['bind-whatsapp'] = [() => refuse(503), () => ok(account(2, 8, 'again'))];
    await appStartupManager.initialize(ONE);
    expect(authService.isWaitingForNumber()).toBe(true);
    elsewhere(sessionKey(ONE.id), account(2, 8));
    await vi.advanceTimersByTimeAsync(0);
    expect(bindings()).toEqual(['token-1', 'token-2']);
    expect(authService.getUserId()).toBe(2);
    expect(authService.isWaitingForNumber()).toBe(false);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  it('also when it changes during the start', async () => {
    const late = deferred<Response>();
    answers['bind-whatsapp'] = [() => late.promise, () => ok(account(2, 8, 'again'))];
    const start = appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(0);
    elsewhere(sessionKey(ONE.id), account(2, 8));
    late.resolve(ok(account(1)));
    await start;
    expect(stored()?.user.id).toBe(2);
    expect(bindings()).toEqual(['token-1', 'token-2']);
    expect(manager.getState().authStatus).toBe('online');
  });
});

it('asks a server that does not answer after longer pauses, up to five minutes', async () => {
  put(sessionKey(ONE.id), account(1));
  answers['bind-whatsapp'] = [() => refuse(503)];
  await appStartupManager.initialize(ONE);
  for (const seconds of [30, 60, 120, 240, 300, 300]) {
    const before = bindings().length;
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect(bindings()).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(bindings()).toHaveLength(before + 1);
  }
});

it.each([
  ['the server fails', 503, undefined, 'waiting'],
  ['a seat has become free that has to be asked about', 409, 'SEAT_CONFIRMATION_REQUIRED', 'asked'],
])('works on this device again when after a refusal %s', async (_, status, code, connection) => {
  put(sessionKey(ONE.id), account(1));
  answers['bind-whatsapp'] = [() => refuse(402, 'SEAT_LIMIT_REACHED'), () => refuse(status, code)];
  await appStartupManager.initialize(ONE);
  expect(getCover()).toBe('SEAT_LIMIT_REACHED');
  // The person tries again, not a timer.
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(bindings()).toHaveLength(1);
  await appStartupManager.tryToConnect();
  expect(getCover()).toBeNull();
  expect(getConnection()).toBe(connection);
});

it('stays covered until the server has answered for the next sign-in', async () => {
  put(sessionKey(ONE.id), account(1));
  answers['bind-whatsapp'] = [() => refuse(403, 'SEAT_DISABLED'), () => ok(account(2))];
  answers.login = [() => ok(account(2))];
  await appStartupManager.initialize(ONE);
  await signIn();
  expect(getCover()).toBe('SEAT_DISABLED');
  await authService.bindWhatsApp(ONE);
  expect(getCover()).toBeNull();
});

it('tries again after an answer that does not fit', async () => {
  put(sessionKey(ONE.id), account(1));
  answers['bind-whatsapp'] = [() => ok(account(1, 8)), () => ok(account(1))];
  await appStartupManager.initialize(ONE);
  expect(getConnection()).toBe('waiting');
  expect(stored()?.tenant?.id).toBe(7);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(getConnection()).toBe('connected');
});

it('keeps the question that was asked while a try was on its way', async () => {
  put(sessionKey(ONE.id), account(1));
  const late = deferred<Response>();
  answers['bind-whatsapp'] = [() => refuse(503), () => late.promise];
  await appStartupManager.initialize(ONE);
  const trying = appStartupManager.tryToConnect();
  await vi.advanceTimersByTimeAsync(0);
  appStartupManager.waitForSeat({ externalId: ONE.id, phone: '1' }, true);
  late.resolve(refuse(503));
  await trying;
  expect(getConnection()).toBe('asked');
  expect(appStartupManager.isWaitingForSeat()).toBe(true);
});

describe('a try while the panel is covered', () => {
  beforeEach(async () => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [() => refuse(402, 'SEAT_LIMIT_REACHED')];
    await appStartupManager.initialize(ONE);
  });

  it.each([['accepted', () => ok(account(1)), 'connected'], ['down', () => refuse(503), 'waiting']] as const)(
    'asks the server also while a Flow waits for its next step (%s)', async (_, answer, connection) => {
      const end = beginDispatch();
      try {
        answers['bind-whatsapp'] = [answer];
        await appStartupManager.tryToConnect();
        expect(bindings()).toHaveLength(2);
        expect(getCover()).toBeNull();
        expect(getConnection()).toBe(connection);
        const status = connection === 'connected' ? 'online' : 'offline';
        expect(manager.getState()).toMatchObject({ authStatus: status, networkStatus: status });
      } finally {
        end();
      }
    });

  it('is not made because the network is back', async () => {
    for (const type of ['online', 'auth:network-recovered', 'network:recovered']) window.dispatchEvent(new Event(type));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(bindings()).toHaveLength(1);
  });

  it('opens the upgrade dialog only for a new reason', async () => {
    const opened = vi.fn();
    window.addEventListener('billing:paywall-required', opened);
    try {
      await appStartupManager.tryToConnect();
      await appStartupManager.tryToConnect();
      expect(opened).not.toHaveBeenCalled();
      answers['bind-whatsapp'] = [() => refuse(403, 'SEAT_DISABLED'), () => refuse(402, 'SEAT_LIMIT_REACHED')];
      await appStartupManager.tryToConnect();
      await appStartupManager.tryToConnect();
      expect(opened).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('billing:paywall-required', opened);
    }
  });
});

describe('an answer of the server that is no refusal', () => {
  const page = (type: string, body: string, status = 403) => () => new Response(body, { status, headers: { 'content-type': type } });
  it.each([
    ['a page of a proxy', page('text/html', '<h1>403</h1>')],
    ['JSON without a code', page('application/json', '{"message":"Forbidden"}')],
    ['JSON that is broken', page('application/json', '{')],
    ['500 with 401 in its body', page('application/json', '{"code":401}', 500)],
  ])('%s keeps the sign-in and tries again', async (_, answer) => {
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [answer, () => ok(account(1))];
    await appStartupManager.initialize(ONE);
    expect(getCover()).toBeNull();
    expect(getConnection()).toBe('waiting');
    expect(stored()?.user.id).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getConnection()).toBe('connected');
  });
});

describe('while the panel is starting or going online', () => {
  // The part that comes before the sync, held back.
  let slow: ReturnType<typeof deferred<void>>;
  let starting: Promise<void>;
  const start = async (later = false) => {
    slow = deferred<void>();
    put(sessionKey(ONE.id), account(1));
    answers['bind-whatsapp'] = [...(later ? [() => refuse(503)] : []), () => ok(account(1))];
    if (later) await appStartupManager.initialize(ONE);
    vi.mocked(manager.rebuildSyncQueue).mockReturnValueOnce(slow.promise);
    starting = later ? appStartupManager.tryToConnect() : appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(0);
  };
  const finish = async () => {
    slow.resolve();
    await starting;
    await vi.advanceTimersByTimeAsync(0);
  };

  it.each([false, true])('the same account connects again: sync starts once (later try: %s)', async (later) => {
    await start(later);
    await authService.bindWhatsApp(ONE);
    await finish();
    expect(manager.getState()).toMatchObject({ isInitialized: true, authStatus: 'online' });
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  it.each([false, true])('a refusal: nothing goes online (later try: %s)', async (later) => {
    await start(later);
    answers['bind-whatsapp'] = [() => refuse(403, 'SEAT_DISABLED'), () => ok(account(1))];
    await appStartupManager.renewSignIn(ONE);
    await finish();
    expect(getCover()).toBe('SEAT_DISABLED');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    expect(manager.getState().authStatus).toBe('offline');
    await appStartupManager.tryToConnect();
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  it.each([false, true])('another account in another tab: nothing goes online (later try: %s)', async (later) => {
    await start(later);
    elsewhere(sessionKey(ONE.id), account(2, 8));
    await finish();
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
  });

  it.each([false, true])('a sign-out: the panel is offline (later try: %s)', async (later) => {
    await start(later);
    authService.logout();
    await finish();
    expect(manager.handleOnlineInitialization).not.toHaveBeenCalled();
    expect(manager.getState()).toMatchObject({ isInitialized: true, authStatus: 'offline' });
  });
});

describe('a sign-in while the panel is starting', () => {
  it.each([
    ['goes online once afterwards', 'as a visitor'], ['waits for a restart when the panel started for another account', 'with a saved account'],
  ])('%s (%s)', async (_, start) => {
    const slow = deferred<void>();
    answers.login = [() => ok(account(2))];
    answers['bind-whatsapp'] = [() => ok(account(start === 'as a visitor' ? 2 : 1)), () => ok(account(2))];
    if (start === 'as a visitor') vi.spyOn(manager, 'handleOfflineInitialization').mockReturnValue(slow.promise);
    else {
      put(sessionKey(ONE.id), account(1));
      vi.mocked(manager.rebuildSyncQueue).mockReturnValueOnce(slow.promise);
    }
    const starting = appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(0);
    await signIn();
    await authService.bindWhatsApp(ONE);
    slow.resolve();
    await starting;
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState()).toMatchObject({ isInitialized: true, authStatus: 'online' });
    // Sync for another account than the one of the start needs a restart.
    expect(manager.handleOnlineInitialization).toHaveBeenCalledTimes(start === 'as a visitor' ? 1 : 0);
    expect(appStartupManager.needsRestartForSync()).toBe(start !== 'as a visitor');
  });
});

describe('two tabs with the same sign-in that is not connected yet', () => {
  beforeEach(async () => {
    put(signInKey(ONE.id), { ...account(5), id: 'shared' });
    answers['bind-whatsapp'] = [() => refuse(409, 'SEAT_CONFIRMATION_REQUIRED'), () => ok(account(6, 7, 'again'))];
    await appStartupManager.initialize(ONE);
    calls = [];
  });

  it('both go online after a yes in the other one', async () => {
    elsewhere(sessionKey(ONE.id), account(6));
    expect(calls).toEqual([]);
    elsewhere(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(0);
    expect(bindings()).toEqual(['token-6']);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.isWaitingForSeat()).toBe(false);
  });

  it('goes on with one retry when the server is not there either', async () => {
    reload();
    answers['bind-whatsapp'] = [() => refuse(503)];
    await appStartupManager.initialize(ONE);
    calls = [];
    put(sessionKey(ONE.id), account(6));
    elsewhere(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(0);
    expect(bindings()).toEqual(['token-6']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(bindings()).toEqual(['token-6', 'token-6']);
  });

  it('goes online when the other tab connected it during a retry of this one', async () => {
    reload();
    const late = deferred<Response>();
    const again = () => ok({ ...account(6), user: { id: 6, externalId: ONE.id } });
    answers['bind-whatsapp'] = [() => refuse(503), () => late.promise, () => refuse(503), again];
    await appStartupManager.initialize(ONE);
    await vi.advanceTimersByTimeAsync(30_000);
    put(sessionKey(ONE.id), account(6));
    elsewhere(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(0);
    late.resolve(again());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(manager.getState().authStatus).toBe('online');
    expect(manager.needsRestartForSync()).toBe(false);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
  });

  describe('that this one is connecting at its start', () => {
    let late: ReturnType<typeof deferred<Response>>;
    let connected: ReturnType<typeof deferred<Response>>;
    let start: Promise<void>;
    beforeEach(async () => {
      reload();
      late = deferred<Response>();
      connected = deferred<Response>();
      answers['bind-whatsapp'] = [() => late.promise, () => connected.promise];
      start = appStartupManager.initialize(ONE);
      await vi.advanceTimersByTimeAsync(0);
    });

    it.each(['before', 'after'])('goes online once when the other tab connected it (former answer %s the late one)', async (order) => {
      put(sessionKey(ONE.id), account(6));
      elsewhere(signInKey(ONE.id), null);
      const answer = [() => connected.resolve(ok(account(6))), () => late.resolve(refuse(409, 'SEAT_CONFIRMATION_REQUIRED'))];
      for (const send of order === 'before' ? answer : answer.reverse()) {
        send();
        await vi.advanceTimersByTimeAsync(0);
      }
      await start;
      await vi.advanceTimersByTimeAsync(0);
      expect(manager.getState()).toMatchObject({ authStatus: 'online', isInitialized: true });
      expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    });

    it('goes on as a visitor when the other tab ended it', async () => {
      elsewhere(signInKey(ONE.id), null);
      late.resolve(refuse(401));
      await start;
      expect(authService.isAuthenticated()).toBe(false);
      expect(manager.getState()).toMatchObject({ authStatus: 'offline', isInitialized: true });
    });
  });

  it('stops trying with the shared one when the other tab connected it', async () => {
    reload();
    answers['bind-whatsapp'] = [() => refuse(503), () => ok(account(6))];
    await appStartupManager.initialize(ONE);
    put(sessionKey(ONE.id), account(6));
    elsewhere(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState().authStatus).toBe('online');
  });

  it('both end with a no in the other one', async () => {
    elsewhere(signInKey(ONE.id), null);
    await vi.advanceTimersByTimeAsync(0);
    expect(authService.isAuthenticated()).toBe(false);
    expect(calls).toEqual([]);
  });

  it('stay as they are when something else is saved', () => {
    elsewhere(sessionKey(TWO.id), account(2));
    elsewhere(signInKey(ONE.id), { ...account(5), token: 'renewed', id: 'shared' });
    expect(authService.getUserId()).toBe(5);
    expect(manager.isWaitingForSeat()).toBe(true);
  });

  it('ask the server only for what is saved, and only for its number', async () => {
    await expect(authService.bindWhatsApp(TWO)).rejects.toBeInstanceOf(StaleSignInError);
    put(signInKey(ONE.id), null);
    await expect(authService.bindWhatsApp(ONE, 'en', { confirmNewSeat: true })).rejects.toBeInstanceOf(StaleSignInError);
    expect(calls).toEqual([]);
  });
});

describe('an answer that is not saved', () => {
  it.each([
    ['an account', () => ok(account(8))], ['a visitor', () => ok({ guest: true })], ['nothing', () => refuse(503)],
  ])('is not written over a saved sign-in (%s)', async (_, answer) => {
    put(signInKey(ONE.id), { ...account(5), id: 'new' });
    answers['bind-whatsapp'] = [() => refuse(402, 'SEAT_LIMIT_REACHED')];
    answers.identify = [answer];
    await appStartupManager.initialize(ONE);
    authService._saveSession();
    expect(readSignIn(ONE.id)).toMatchObject({ token: 'token-5', user: { id: 5 } });
  });
});

describe('a renewed token', () => {
  it('keeps the known end when the answer names none', () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    authService._onTokenRefreshed('renewed');
    expect(stored()).toMatchObject({ token: 'renewed', expiresAt: LATER });
  });
});

describe('a storage that refuses to save', () => {
  it('keeps the sign-in in this page, and no former account comes back for it', async () => {
    setOpenNumber(ONE.id);
    answers.login = [() => ok(account(5))];
    answers['bind-whatsapp'] = [() => ok(account(5, 7, 'connected'))];
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await signIn();
    await authService.bindWhatsApp(ONE);
    expect(authService.isAuthenticated()).toBe(true);
    expect(apiClient.getAuthToken()).toBe('connected');
    authService._onTokenRefreshed('renewed', LATER);
    expect(authService.isAuthenticated()).toBe(true);
    vi.mocked(localStorage.setItem).mockRestore();
    authService._saveSession();
    expect((stored() ?? readSignIn(ONE.id))?.token).toBe('renewed');
  });

  it('keeps the new sign-in for the next start when the connected one cannot be saved', async () => {
    setOpenNumber(ONE.id);
    answers.login = [() => ok(account(5))];
    answers['bind-whatsapp'] = [() => ok(account(5, 7, 'connected'))];
    await signIn();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await authService.bindWhatsApp(ONE);
    vi.mocked(localStorage.setItem).mockRestore();
    expect(readSignIn(ONE.id)?.token).toBe('token-5');
  });

  it('leaves no old permissions behind', () => {
    put(sessionKey(ONE.id), account(1));
    authService.restoreSession(ONE.id);
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    authService._saveSession();
    vi.mocked(localStorage.setItem).mockRestore();
    expect(stored()).toBeNull();
    expect(authService.isAuthenticated()).toBe(true);
  });
});
