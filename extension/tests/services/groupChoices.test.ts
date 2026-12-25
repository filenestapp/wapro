import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remoteDataProvider } from '../../src/services/dataProviders/remoteProvider';
import { authService } from '../../src/services/authService';
import * as syncTime from '../../src/services/syncTimeManager';
import { syncUserSettings } from '../../src/services/sync/settingsSyncManager';
import { closeAllDatabases, dbUtils, switchUserDatabase } from '../../src/utils/database';
import { CHOICES_WAIT_MS, forgetChoices, groupSyncKey, uploadsFrom } from '../../src/utils/groupSync';

const group = '1@g.us';
const since = 1_766_000_000;
const key = groupSyncKey(group);
let list: ReturnType<typeof vi.spyOn>;
const inCloud = (value: object, updatedAt = '2099-01-01T00:00:00Z') => ({ key, value, updatedAt: new Date(updatedAt) });

beforeEach(async () => {
  switchUserDatabase(`group-choices-${Math.random()}`);
  forgetChoices();
  await dbUtils.setSetting(key, { on: true, since });
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(syncTime, 'isCloudSyncEnabled').mockResolvedValue(true);
  list = vi.spyOn(remoteDataProvider.settings, 'list').mockResolvedValue([] as any);
  vi.spyOn(remoteDataProvider.settings, 'set').mockImplementation(async (name: string, value: any) => ({ key: name, value, updatedAt: new Date() }) as any);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await closeAllDatabases();
});

it('a group is uploaded after a settings sync, without another request', async () => {
  await syncUserSettings();
  expect(await uploadsFrom(group)).toBe(since);
  expect(list).toHaveBeenCalledTimes(1);
});

it('without one the settings are read first, once for all who ask', async () => {
  expect(await Promise.all([uploadsFrom(group), uploadsFrom(group), uploadsFrom('2@g.us'), uploadsFrom('5@c.us')])).toEqual([since, since, null, 0]);
  expect(list).toHaveBeenCalledTimes(1);
});

it('a group follows the newest choice', async () => {
  list.mockResolvedValue([inCloud({ on: false })] as any);
  expect(await uploadsFrom(group)).toBeNull();
  expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
});

it('no request is made for people and for groups that are off here', async () => {
  expect(await uploadsFrom('5@c.us')).toBe(0);
  expect(await uploadsFrom('2@g.us')).toBeNull();
  expect(list).not.toHaveBeenCalled();
});

it('the groups do not depend on other settings', async () => {
  vi.mocked(remoteDataProvider.settings.set).mockRejectedValue(new Error('400'));
  list.mockResolvedValue([inCloud({ on: true, since: since + 5 })] as any);
  await dbUtils.setSetting('someSetting', 'x');
  await expect(syncUserSettings()).rejects.toThrow('400');
  expect(await uploadsFrom(group)).toBe(since + 5);
});

it('after a failure the choices are read again a while later', async () => {
  list.mockRejectedValueOnce(new Error('503'));
  expect(await uploadsFrom(group)).toBeNull();
  expect(await uploadsFrom(group)).toBeNull();
  expect(list).toHaveBeenCalledTimes(1);

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(Date.now() + 61_000);
  let late: (settings: unknown) => void = () => {};
  list.mockReturnValueOnce(new Promise(resolve => { late = resolve; }) as any);
  const first = uploadsFrom(group);
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  await vi.advanceTimersByTimeAsync(CHOICES_WAIT_MS);
  expect(await first).toBeNull();

  // The next try sends its own request.
  vi.setSystemTime(Date.now() + 61_000);
  expect(await uploadsFrom(group)).toBe(since);
  expect(list).toHaveBeenCalledTimes(3);
  late([inCloud({ on: true, since: 1 })]);
  await vi.advanceTimersByTimeAsync(10);
  expect(await dbUtils.getSetting(key, null)).toEqual({ on: true, since });
});

it.each([
  ['nobody is signed in', () => vi.mocked(authService.isAuthenticated).mockReturnValue(false)],
  ['the cloud sync is off', () => vi.mocked(syncTime.isCloudSyncEnabled).mockResolvedValue(false)],
])('nothing is asked while %s, and afterwards at once', async (_name, stop) => {
  stop();
  expect(await uploadsFrom(group)).toBeNull();
  expect(list).not.toHaveBeenCalled();
  vi.mocked(authService.isAuthenticated).mockReturnValue(true);
  vi.mocked(syncTime.isCloudSyncEnabled).mockResolvedValue(true);
  expect(await uploadsFrom(group)).toBe(since);
});

it('reading the choices leaves all other settings alone, here and in the cloud', async () => {
  await dbUtils.setSetting('mine', 'here');
  await dbUtils.setSetting('both', 'here');
  list.mockResolvedValue([{ ...inCloud({}), key: 'both', value: 'cloud' }, { ...inCloud({}), key: 'theirs', value: 'cloud' }] as any);
  expect(await uploadsFrom(group)).toBe(since);
  expect(remoteDataProvider.settings.set).not.toHaveBeenCalled();
  expect([await dbUtils.getSetting('both', null), await dbUtils.getSetting('theirs', null)]).toEqual(['here', null]);
});

it('each account has its own choices', async () => {
  let answer: (settings: unknown) => void = () => {};
  list.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }) as any);
  const run = syncUserSettings();
  switchUserDatabase(`group-choices-${Math.random()}`);
  await dbUtils.setSetting(key, { on: false });
  answer([inCloud({ on: true, since })]);
  await expect(run).rejects.toThrow('account');
  expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });

  // The same while only the groups are read.
  await dbUtils.setSetting(key, { on: true, since });
  list.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }) as any);
  const read = uploadsFrom(group);
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  switchUserDatabase(`group-choices-${Math.random()}`);
  await dbUtils.setSetting(key, { on: false });
  answer([inCloud({ on: true, since: since + 5 })]);
  expect(await read).toBeNull();
  expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
});

describe('the last choice of the user counts during a settings sync', () => {
  const set = () => vi.mocked(remoteDataProvider.settings.set);
  const sentFor = (name: string) => set().mock.calls.filter(([sent]) => sent === name).map(([, value]) => value);

  it('at its start', async () => {
    list.mockImplementation(async () => {
      await dbUtils.setSetting(key, { on: false });
      return [inCloud({ on: true, since: since + 5 })];
    });
    await syncUserSettings();
    expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
  });

  it('before the upload', async () => {
    await dbUtils.setSetting('aSetting', 'x');
    set().mockImplementation(async (name: string, value: any) => {
      if (name === 'aSetting') await dbUtils.setSetting(key, { on: false });
      return { key: name, value, updatedAt: new Date() } as any;
    });
    await syncUserSettings();
    expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
    expect(sentFor(key)).toEqual([]);
  });

  it('during the upload', async () => {
    set().mockImplementationOnce(async (name: string, value: any) => {
      await dbUtils.setSetting(key, { on: false });
      return { key: name, value, updatedAt: new Date() } as any;
    });
    await syncUserSettings();
    expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
    expect(sentFor(key)).toEqual([{ on: true, since }, { on: false }]);
  });

  it('and after a failed one', async () => {
    const inFuture = new Date(Date.now() + 60_000); // the clock of the server is ahead
    set().mockImplementationOnce(async (name: string, value: any) => {
      await dbUtils.setSetting(key, { on: false });
      return { key: name, value, updatedAt: inFuture } as any;
    }).mockRejectedValueOnce(new Error('503'));
    await expect(syncUserSettings()).rejects.toThrow('503');
    set().mockClear();
    list.mockResolvedValue([{ key, value: { on: true, since }, updatedAt: inFuture }] as any);
    await syncUserSettings();
    expect(await dbUtils.getSetting(key, null)).toEqual({ on: false });
    expect(sentFor(key)).toEqual([{ on: false }]);
  });
});
