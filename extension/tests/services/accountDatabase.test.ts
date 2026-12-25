import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnection, getCover, setCover } from '../../src/services/access';
import {
  AccountDatabaseError, claimDatabase, closeOpenDatabase, databaseOwner, isDatabaseOf, leaveAccountDatabase, openDatabaseFor, waitsForOwner,
} from '../../src/services/accountDatabase';
import { switchAccount } from '../../src/services/accountSwitch';
import { appStartupManager } from '../../src/services/appStartupManager';
import { readSession, readSignIn, sessionKey, setOpenNumber, signInKey } from '../../src/services/auth/sessionStore';
import { authService } from '../../src/services/authService';
import { beginDispatch } from '../../src/services/bulkDispatchSession';
import { changingAccount } from '../../src/services/currentAccount';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, LEFT_AT_KEY, STARTED_EMPTY_KEY, onAccountRenamed } from '../../src/services/account';
import { sendReady, watchCover } from '../../src/services/panelReady';
import { websocketService } from '../../src/services/websocketService';
import { keepDraft, leaveDraft, readDrafts } from '../../src/services/companionDrafts';
import { whatsappService } from '../../src/services/whatsapp';
import { planSettingsSync } from '../../src/services/sync/settingsSyncManager';
import { db, dbUtils, getCurrentDatabase } from '../../src/utils/database';

const manager = appStartupManager as any;
const ONE = { id: '6580001111@c.us', name: 'One' } as any;
const FIRST = 'WAProDatabase-6580001111@c.us';
const account = (id: number, tenant = 7) =>
  ({ token: `token-${id}`, user: { id, role: 'owner', email: `${id}@example.com` }, tenant: { id: tenant }, expiresAt: 2_000_000_000, permissions: {} }) as any;
const ok = (data: object) => Response.json({ code: 0, data });
const refuse = (status: number, code: string | number = status) => Response.json({ code }, { status });

let answers: Record<string, () => Response | Promise<Response>>;
let tokens: string[];
let coverWhileAsked: unknown[];
const reload = vi.fn();
const name = () => getCurrentDatabase().name;
const setting = async (key: string) => (await db.settings.get(key))?.value;
const signIn = (id: number) => {
  answers.login = () => ok(account(id));
  return authService.login({ email: 'ana@example.com', password: 'fixture' });
};

/** The page is loaded again: what is saved stays, and the panel starts. */
const start = async () => {
  manager.cleanupStartupListeners();
  authService.cleanup();
  authService.logout({ savedElsewhere: true });
  authService._workedFor = null;
  setOpenNumber(null);
  await closeOpenDatabase().catch(() => {});
  await openDatabaseFor(ONE.id);
  await appStartupManager.initialize(ONE);
};

beforeEach(async () => {
  vi.stubGlobal('location', { ...window.location, reload });
  reload.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  tokens = [];
  coverWhileAsked = [];
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(ONE);
  vi.spyOn(manager, 'handleOnlineInitialization').mockResolvedValue(undefined);
  answers = { identify: () => ok({ guest: true }), 'bind-whatsapp': () => ok(account(Number(tokens.at(-1)!.split('-')[1]))) };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.split('/').pop()!;
    if (path === 'bind-whatsapp') {
      tokens.push((init.headers as Record<string, string>).Authorization.replace('Bearer ', ''));
      coverWhileAsked.push(getCover());
    }
    if (!answers[path]) throw new Error(`unexpected request ${path}`);
    return answers[path]();
  });
});
afterEach(async () => {
  manager.cleanupStartupListeners();
  authService.logout({ savedElsewhere: true });
  authService.cleanup();
  await closeOpenDatabase().catch(() => {});
  for (const database of await Dexie.getDatabaseNames()) await Dexie.delete(database);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the database of an account', () => {
  it('is the first one of the number for the first account, with what is in it already', async () => {
    await start();
    await db.contacts.put({ id: 'c1' } as any);
    expect([name(), databaseOwner()]).toEqual([FIRST, undefined]);
    await signIn(1);
    expect(getCover()).toBeNull();
    await authService.bindWhatsApp(ONE);
    expect([name(), databaseOwner(), await setting(LAST_ACCOUNT_KEY)]).toEqual([FIRST, '7:1', '7:1']);
    expect(await db.contacts.count()).toBe(1);
    expect(reload).not.toHaveBeenCalled();
    await start();
    expect([name(), databaseOwner(), getCover()]).toEqual([FIRST, '7:1', null]);
    expect(tokens).toEqual(['token-1', 'token-1']);
  });

  it('depends on the user and the workspace, not on a session', async () => {
    for (const [id, tenant, expected] of [[1, 7, FIRST], [2, 7, `${FIRST}-7-2`], [1, 8, `${FIRST}-8-1`], [1, 7, FIRST]] as const) {
      localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(id, tenant)));
      answers['bind-whatsapp'] = () => ok(account(id, tenant));
      await start();
      expect([name(), databaseOwner(), getCover()]).toEqual([expected, `${tenant}:${id}`, null]);
      expect(isDatabaseOf(ONE.id)).toBe(true);
      expect(isDatabaseOf('658000111@c.us')).toBe(false);
      authService.logout();
      await start();
      expect([name(), databaseOwner(), authService.isAuthenticated()]).toEqual([expected, `${tenant}:${id}`, false]);
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it('is the first one when nobody is signed in and the last account is not known', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    await db.settings.delete(LAST_ACCOUNT_KEY);
    authService.logout();
    await start();
    expect([name(), databaseOwner()]).toEqual([FIRST, '7:1']);
  });

  it('is empty at first, except for the language and the look', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    await db.contacts.put({ id: 'c1' } as any);
    await db.settings.bulkPut([{ key: 'language', value: 'pt' }, { key: 'theme', value: 'dark' }, { key: 'autoReplyEnabled', value: true }, { key: 'cloudContactsLastSync', value: 'then' }] as any);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await start();
    expect(await db.contacts.count()).toBe(0);
    expect(await Promise.all(['language', 'theme', 'autoReplyEnabled', 'cloudContactsLastSync'].map(setting))).toEqual(['pt', 'dark', undefined, undefined]);
    await db.settings.put({ key: 'language', value: 'es' } as any);
    await start();
    expect(await setting('language')).toBe('es');
  });

  it('says once that it starts empty, but not the first one', async () => {
    await start();
    expect(waitsForOwner()).toBe(true);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    expect([waitsForOwner(), await setting(STARTED_EMPTY_KEY)]).toEqual([false, undefined]);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await start();
    expect([waitsForOwner(), await setting(STARTED_EMPTY_KEY)]).toEqual([false, true]);
    await start();
    expect(await setting(STARTED_EMPTY_KEY)).toBe(true);
    await db.settings.delete(STARTED_EMPTY_KEY);
    await start();
    expect(await setting(STARTED_EMPTY_KEY)).toBeUndefined();
  });

  it('has only its own unsaved notes of the chat companion', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    await keepDraft('c1', 'typed by the first');
    await leaveDraft('c2', 'left by the first');
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await start();
    expect(await readDrafts()).toEqual({ typing: {}, left: {} });
    await keepDraft('c1', 'typed by the second');
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    expect(await readDrafts()).toEqual({ typing: { c1: 'typed by the first' }, left: { c2: 'left by the first' } });
  });

  it('uploads nothing that was copied, until the person changes it', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    await db.settings.bulkPut([{ key: 'language', value: 'pt' }, { key: 'theme', value: 'dark' }] as any);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await start();
    const plan = async (cloud: object[]) => planSettingsSync(cloud as any, await db.settings.toArray());
    await db.settings.put({ key: LEFT_AT_KEY, value: 'x' } as any);
    const uploads = async (cloud: object[] = []) => (await plan(cloud)).toUpload.map(({ key }) => key);
    const all = await uploads();
    for (const key of ['language', 'theme', DATABASE_OWNER_KEY, LAST_ACCOUNT_KEY, LEFT_AT_KEY, STARTED_EMPTY_KEY]) expect(all).not.toContain(key);
    // An older choice of the account in the cloud wins.
    const older = [{ key: 'language', value: 'es', updatedAt: new Date(0) }, { key: 'theme', value: 'light', updatedAt: new Date(0) }];
    expect((await plan(older)).toDownload).toEqual(older);
    await dbUtils.setSetting('language', 'zh');
    expect(await uploads(older)).toContain('language');
    expect(await uploads(older)).not.toContain('theme');
    await dbUtils.bulkUpsertSettings([older[1]]);
    expect(await db.settings.get('theme')).not.toHaveProperty('copied');
  });

  it('keeps the first changes when the server answers with another seat of the workspace', async () => {
    await start();
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await signIn(1);
    await keepDraft('c1', 'typed before the answer');
    await syncQueue.addToQueue({ id: 'q', operation: vi.fn(), operationType: 'update', entityType: 'contact', entityId: 'c1', timestamp: 1, refused: true }, { payload: { notes: 'x' } });
    await db.syncQueue.add({ ...(await db.syncQueue.toArray())[0], id: 'other', account: '7:3' });
    const { queue } = syncQueue as any;
    const elsewhere = { ...queue.find((item: any) => item.id === 'q'), id: 'elsewhere', database: {} };
    queue.push(elsewhere);
    // The last one is being saved while the server answers.
    const late = (id: string, entityId: string) => syncQueue.addToQueue(
      { id, operation: vi.fn(), operationType: 'update', entityType: 'contact', entityId, timestamp: 2, refused: true, account: '7:1', database: getCurrentDatabase() }, { payload: { notes: 'y' } },
    );
    const save = (syncQueue as any).saveQueueToDatabase.bind(syncQueue);
    let goOn!: () => void;
    const saving = vi.spyOn(syncQueue as any, 'saveQueueToDatabase').mockImplementationOnce(async (...args: any[]) => {
      const row = { ...args[0] };
      await new Promise<void>(resolve => { goOn = resolve; });
      await save(row, args[1]);
    });
    const during = late('during', 'c2');
    await vi.waitFor(() => expect(saving).toHaveBeenCalled());
    answers['bind-whatsapp'] = () => ok(account(9));
    await appStartupManager.tryToConnect();
    goOn();
    await during;
    await late('after', 'c3');
    expect(databaseOwner()).toBe('7:9');
    expect((await readDrafts()).typing).toEqual({ c1: 'typed before the answer' });
    const ids = ['after', 'during', 'q'];
    expect((await db.syncQueue.toArray()).map(row => [row.id, row.account])).toEqual(ids.map(id => [id, '7:9']));
    expect((syncQueue as any).queue.filter((item: any) => ids.includes(item.id) && item.account === '7:9')).toHaveLength(3);
    expect(elsewhere.account).toBe('7:1');
  });

  it('can be left when it does not open', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await start();
    await closeOpenDatabase();
    const open = Dexie.prototype.open;
    const broken = vi.spyOn(Dexie.prototype, 'open').mockImplementation(function (this: Dexie) {
      return this.name.endsWith('-7-2') ? Dexie.Promise.reject(new Error('disk')) as any : open.call(this);
    });
    await expect(openDatabaseFor(ONE.id)).rejects.toThrow(AccountDatabaseError);
    localStorage.setItem(signInKey(ONE.id), JSON.stringify({ ...account(2), id: 's' }));
    sessionStorage.setItem('wapro_reloaded_for:7:2', '1');
    await leaveAccountDatabase(ONE.id);
    broken.mockRestore();
    expect([readSession(ONE.id), readSignIn(ONE.id), sessionStorage.length]).toEqual([null, null, 0]);
    await openDatabaseFor(ONE.id);
    expect([name(), databaseOwner()]).toEqual([FIRST, '7:1']);
  });

  it('is taken once, also when two tabs want it', async () => {
    await start();
    // The other tab was faster.
    await db.settings.put({ key: DATABASE_OWNER_KEY, value: '7:2' } as any);
    const renamed = vi.fn();
    onAccountRenamed(renamed);
    expect(await claimDatabase(ONE.id, '7:1', '7:5')).toBe(false);
    expect(renamed).not.toHaveBeenCalled();
    expect([databaseOwner(), await setting(DATABASE_OWNER_KEY)]).toEqual(['7:2', '7:2']);
    await expect(claimDatabase('6580002222@c.us', '7:2')).rejects.toThrow('another WhatsApp number');
  });

  it('is taken without the waiting changes of others', async () => {
    await start();
    const change = { operationType: 'update', entityType: 'contact', entityId: 'c1', timestamp: 1, retryCount: 0 };
    await db.syncQueue.bulkAdd([{ ...change, id: 'a', account: '7:1' }, { ...change, id: 'b', account: '7:2' }, { ...change, id: 'c' }] as any);
    expect(await claimDatabase(ONE.id, '7:1')).toBe(true);
    expect((await db.syncQueue.toArray()).map(({ id }) => id)).toEqual(['a']);
  });

  it('is not changed while the page is open', async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    await openDatabaseFor(ONE.id);
    expect(name()).toBe(FIRST);
  });
});

describe('another account signs in', () => {
  beforeEach(async () => {
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    await start();
    tokens = [];
    coverWhileAsked = [];
  });
  const campaign = (id: string, fields = {}) => ({
    id, name: id, status: 'running', runId: 'r', contactIds: ['1@c.us'], messageContent: 'Hi', contactResults: {}, ...fields,
  }) as any;

  it('the panel is covered before the server is asked, ends its work and is loaded again with the database of the account', async () => {
    await db.campaigns.bulkPut([campaign('sent'), campaign('done', { status: 'completed' })]);
    for (const key of ['bulkPreselectContactIds', 'selectedTemplateId', 'aiAnalysisSelectedContact', 'birthdayFilter', 'selectedTodoDate']) sessionStorage.setItem(key, 'x');
    await signIn(2);
    expect(getCover()).toBe('CONNECTING');
    await appStartupManager.tryToConnect();
    expect(coverWhileAsked).toEqual(['CONNECTING']);
    expect(getCover()).toBe('SWITCHING');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect((await db.campaigns.toArray()).map(({ id, status }) => [id, status])).toEqual([['done', 'completed'], ['sent', 'paused']]);
    expect(await setting(LEFT_AT_KEY)).toBeTruthy();
    expect(await setting(LAST_ACCOUNT_KEY)).toBe('7:2');
    expect(Object.keys(sessionStorage)).toEqual(['wapro_reloaded_for:7:2']);
    expect(manager.handleOnlineInitialization).toHaveBeenCalledOnce();
    expect([readSession(ONE.id)?.user.id, readSignIn(ONE.id)]).toEqual([2, null]);
    await start();
    expect([name(), getCover(), getConnection()]).toEqual([`${FIRST}-7-2`, null, 'connected']);
    expect(sessionStorage).toHaveLength(0);
  });

  it('the WhatsApp page hears that the panel is covered before it is loaded again, and afterwards that it is not', async () => {
    const send = vi.spyOn(whatsappService, 'sendToContent').mockReturnValue(undefined as any);
    const heard = () => send.mock.calls.filter(([type]) => type === 'APP_READY').map(([, data]: any) => data.covered);
    const permissions = () => ({}) as any;
    const stop = watchCover(permissions, () => true, () => {});
    await signIn(2);
    await appStartupManager.tryToConnect();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    stop();
    expect(heard()).toEqual([true]);
    await start();
    await sendReady(permissions);
    expect(heard()).toEqual([true, false]);
  });

  it('a change that is made while the panel ends belongs to the open database', async () => {
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any);
    await signIn(2);
    await appStartupManager.tryToConnect();
    expect(authService.getUserId()).toBe(2);
    expect(changingAccount()).toBe('7:1');
    await db.contacts.put({ id: 'c1', contactInfo: { id: 'c1' }, customData: {} } as any);
    await hybridDataProvider.contacts.update('c1', { notes: 'Mine' } as any);
    expect((await db.syncQueue.toArray()).map(item => item.account)).toEqual(['7:1']);
    await syncQueue.clearQueue();
  });

  it('waits up to five seconds for the answer to a message', async () => {
    const ended = beginDispatch();
    setCover('SWITCHING');
    let done = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    try {
      void switchAccount().then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(4_900);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
    } finally {
      vi.useRealTimers();
      ended();
    }
    await vi.waitFor(() => expect(done).toBe(true));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('goes on as soon as the answer is there, and has saved when the work ended', async () => {
    manager.cleanupStartupListeners();
    const ended = beginDispatch();
    setCover('SWITCHING');
    const done = switchAccount();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(reload).not.toHaveBeenCalled();
    ended();
    await done;
    expect(reload).toHaveBeenCalledOnce();
    expect(await setting(LEFT_AT_KEY)).toBeTruthy();
  });

  it.each([['no answer', 503, 503], ['a question about the seat', 409, 'SEAT_CONFIRMATION_REQUIRED']])('the panel stays covered while there is %s, and the earlier sign-in can go on', async (_, status, code) => {
    await signIn(2);
    answers['bind-whatsapp'] = () => refuse(status as number, code);
    await appStartupManager.tryToConnect();
    expect(getCover()).toBe('CONNECTING');
    expect(getConnection()).toBe(status === 503 ? 'waiting' : 'asked');
    await start();
    // The start is covered as well.
    expect([name(), getCover()]).toEqual([FIRST, 'CONNECTING']);
    answers['bind-whatsapp'] = () => ok(account(1));
    await appStartupManager.giveUpSignIn(ONE);
    expect([getCover(), authService.getUserId(), readSignIn(ONE.id)]).toEqual([null, 1, null]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('is tried again by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      await signIn(2);
      answers['bind-whatsapp'] = () => refuse(503);
      await appStartupManager.tryToConnect();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(tokens).toEqual(['token-2', 'token-2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is covered from the opening of the database', async () => {
    localStorage.setItem(signInKey(ONE.id), JSON.stringify({ ...account(2), id: 'new' }));
    authService.logout({ savedElsewhere: true });
    await closeOpenDatabase();
    await openDatabaseFor(ONE.id);
    expect(getCover()).toBe('CONNECTING');
  });

  it('is not covered when the seat that answers owns the database', async () => {
    await signIn(5);
    expect(getCover()).toBe('CONNECTING');
    answers['bind-whatsapp'] = () => ok(account(1));
    await appStartupManager.tryToConnect();
    expect([getCover(), getConnection()]).toEqual([null, 'connected']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a sign-in with the earlier account ends the cover', async () => {
    await signIn(2);
    await signIn(1);
    expect(getCover()).toBeNull();
  });

  it('in another tab: this one ends its work and is loaded again by itself, but only once', async () => {
    const elsewhere = (id: number) => {
      localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(id)));
      window.dispatchEvent(new StorageEvent('storage', { key: sessionKey(ONE.id) }));
    };
    elsewhere(2);
    expect(getCover()).toBe('SWITCHING');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    // It did not help.
    await switchAccount();
    expect(reload).toHaveBeenCalledOnce();
    expect(getCover()).toBe('CHANGED_ELSEWHERE');
    await appStartupManager.tryToConnect();
    expect(tokens).toEqual([]);
  });

  it.each([[1, null, 0], [2, 'SWITCHING', 1]])('in another tab while this one is signed out: account %i', async (id, cover, reloads) => {
    authService.logout();
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(id)));
    window.dispatchEvent(new StorageEvent('storage', { key: 'another-key' }));
    expect(getCover()).toBeNull();
    window.dispatchEvent(new StorageEvent('storage', { key: sessionKey(ONE.id) }));
    expect(getCover()).toBe(cover);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(reload).toHaveBeenCalledTimes(reloads);
  });
});

describe('another tab connects the first account of the database', () => {
  beforeEach(async () => { await start(); });
  /** The other tab has the same database. This page only gets the event. */
  const firstElsewhere = async () => {
    await db.settings.put({ key: DATABASE_OWNER_KEY, value: '7:1' } as any);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
    window.dispatchEvent(new StorageEvent('storage', { key: sessionKey(ONE.id) }));
  };

  it('changes made here belong to that account', async () => {
    expect(databaseOwner()).toBeUndefined();
    await firstElsewhere();
    await vi.waitFor(() => expect(databaseOwner()).toBe('7:1'));
    expect([changingAccount(), getCover()]).toEqual(['7:1', null]);
  });

  it('a sign-in here is covered from the beginning, also while the server fails, and even without the event', async () => {
    await db.settings.put({ key: DATABASE_OWNER_KEY, value: '7:1' } as any);
    await signIn(2);
    expect(getCover()).toBe('CONNECTING');
    answers['bind-whatsapp'] = () => refuse(503);
    await appStartupManager.tryToConnect();
    expect([coverWhileAsked, getCover(), changingAccount()]).toEqual([['CONNECTING'], 'CONNECTING', '7:1']);
  });

  it('a sign-in here that is not connected yet is covered then', async () => {
    await signIn(2);
    expect(getCover()).toBeNull();
    await firstElsewhere();
    await vi.waitFor(() => expect(getCover()).toBe('CONNECTING'));
  });

  it('before the start of this one has read the saved sign-in', async () => {
    authService.logout();
    await db.settings.put({ key: DATABASE_OWNER_KEY, value: '7:1' } as any);
    localStorage.setItem(signInKey(ONE.id), JSON.stringify({ ...account(2), id: 's' }));
    coverWhileAsked = [];
    manager.cleanupStartupListeners();
    await appStartupManager.initialize(ONE);
    expect(coverWhileAsked).toEqual(['CONNECTING']);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('and then a second one: this tab is loaded again', async () => {
    await db.settings.put({ key: DATABASE_OWNER_KEY, value: '7:1' } as any);
    localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(2)));
    window.dispatchEvent(new StorageEvent('storage', { key: sessionKey(ONE.id) }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(getCover()).toBe('SWITCHING');
  });
});

it.each(['a new sign-in', 'another seat'])('%s that could not be saved can be left, and nothing is loaded again', async (what) => {
  localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
  await start();
  if (what === 'another seat') answers['bind-whatsapp'] = () => ok(account(9));
  else await signIn(2);
  const save = vi.mocked(localStorage.setItem).getMockImplementation()!;
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    if (key === sessionKey(ONE.id)) throw new Error('full');
    save(key, value);
  });
  if (what === 'another seat') await authService.bindWhatsApp(ONE);
  else await appStartupManager.tryToConnect();
  expect(getCover()).toBe('NOT_SAVED');
  tokens = [];
  await appStartupManager.tryToConnect();
  expect(tokens).toEqual([]);
  await switchAccount();
  expect(reload).not.toHaveBeenCalled();
  authService.logout();
  vi.mocked(localStorage.setItem).mockImplementation(save);
  expect([getCover(), readSignIn(ONE.id), databaseOwner()]).toEqual([null, null, '7:1']);
});

it('the cover of a number ends when the panel opens another number', async () => {
  localStorage.setItem(sessionKey(ONE.id), JSON.stringify(account(1)));
  await start();
  localStorage.setItem(signInKey(ONE.id), JSON.stringify({ ...account(2), id: 's' }));
  await closeOpenDatabase();
  await openDatabaseFor(ONE.id);
  expect(getCover()).toBe('CONNECTING');
  const broken = vi.spyOn(Dexie.prototype, 'open').mockImplementation(() => Dexie.Promise.reject(new Error('disk')) as any);
  await expect(openDatabaseFor('6580002222@c.us')).rejects.toThrow('disk');
  expect(getCover()).toBe('CONNECTING');
  broken.mockRestore();
  await openDatabaseFor('6580002222@c.us');
  expect(getCover()).toBeNull();
});

it('nothing else asks for a database by a WhatsApp number', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.(ts|tsx|js|jsx)$/.test(file));
  const uses = files.filter(file => /getDatabaseForUser|initializeDatabase|switchUserDatabase|closeUserDatabase/.test(readFileSync(join('src', file), 'utf8')));
  expect(uses.sort()).toEqual([join('services', 'accountDatabase.ts'), join('utils', 'database.ts')]);
});
