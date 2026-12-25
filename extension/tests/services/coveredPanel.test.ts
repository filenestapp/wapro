import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeAllDatabases, db, getCurrentDatabase, initializeDatabase } from '../../src/utils/database';
import * as bridge from '../../src/utils/desktopPanelBridge';
import { groupSyncKey, noteChoicesFailed, noteChoicesRead } from '../../src/utils/groupSync';
import { setConnection, setCover, startTimer } from '../../src/services/access';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { captureBulkSession, captureWorkflowSession } from '../../src/services/bulkDispatchSession';
import { campaignService } from '../../src/services/campaignService';
import { SCHEDULE_MISSED } from '../../src/services/campaignResults';
import { LEFT_AT_KEY } from '../../src/services/account';
import { noteLeft, pauseMissedCampaigns } from '../../src/services/missedCampaigns';
import { sendReady, watchCover } from '../../src/services/panelReady';
import { settingService } from '../../src/services/settingService';
import { websocketService } from '../../src/services/websocketService';
import { whatsappService } from '../../src/services/whatsapp';

const HOUR = 3_600_000;
const permissions = { pages: {}, operations: {} } as any;

beforeEach(async () => {
  await initializeDatabase('covered-panel', { skipDefaults: true });
});
afterEach(async () => {
  setCover(null);
  setConnection('none');
  vi.restoreAllMocks();
  await Promise.all([db.settings.clear(), db.campaigns.clear()]);
});
afterAll(() => closeAllDatabases());

describe('messages of the WhatsApp page', () => {
  const posted = () => vi.mocked(bridge.postMessageToHost).mock.calls.map(([message]) => message as any);
  const say = (data: object) => whatsappService.handleMessage(new MessageEvent('message', { source: window, data }));
  beforeEach(() => { vi.spyOn(bridge, 'postMessageToHost').mockImplementation(() => {}); });

  it.each([
    ['PLUGINS_REQUEST', undefined, 'PLUGINS_RESPONSE'],
    ['KNOWLEDGE_ENTRIES_REQUEST', undefined, 'KNOWLEDGE_ENTRIES_RESPONSE'],
    ['SYNC_TO_PLUGIN', undefined, 'SYNC_TO_PLUGIN_RESPONSE'],
    ['API_REQUEST', 'API_RESPONSE', 'API_RESPONSE'],
    ['GET_CONTACT_DATA_REQUEST', 'CONTACT_DATA_RESPONSE', 'CONTACT_DATA_RESPONSE'],
    ['A_LATER_MESSAGE', 'ITS_ANSWER', 'ITS_ANSWER'],
  ])('refuses %s at once', async (type, response, answer) => {
    setCover('SEAT_DISABLED');
    await say({ type, response, requestId: 'r1', payload: { chatId: '1@c.us' } });
    expect(posted()).toEqual([{
      type: answer, requestId: 'r1',
      payload: { success: false, code: 'NUMBER_NOT_CONFIRMED', reason: 'SEAT_DISABLED', error: expect.any(String), message: expect.any(String) },
    }]);
  });

  it.each(['NEW_MESSAGE_EVENT', 'AUTO_REPLY_STATE_CHANGED'])('drops %s that nobody waits for', async (type) => {
    setCover('SEAT_DISABLED');
    await say({ type, payload: { enabled: true, autoReplyEnabled: true } });
    expect(posted()).toEqual([]);
    expect(await db.settings.toArray()).toEqual([]);
  });

  it('says whether the file of a message may be uploaded, and no if that is not known', async () => {
    const group = '1@g.us';
    const ask = async (payload?: object) => {
      vi.mocked(bridge.postMessageToHost).mockClear();
      await say({ type: 'MAY_UPLOAD_FILE_REQUEST', response: 'API_RESPONSE', requestId: 'r2', payload });
      expect(posted()).toEqual([{ type: 'API_RESPONSE', requestId: 'r2', payload: { allowed: expect.any(Boolean) } }]);
      return posted()[0].payload.allowed;
    };
    expect(await ask({ chatId: '5@c.us', timestamp: 100 })).toBe(true);
    expect(await ask({ chatId: group, timestamp: 100 })).toBe(false);
    await db.settings.put({ key: groupSyncKey(group), value: { on: true, since: 100 } } as any);
    noteChoicesRead(getCurrentDatabase());
    expect(await ask({ chatId: group, timestamp: 100 })).toBe(true);
    expect(await ask({ chatId: group, timestamp: 99 })).toBe(false);
    expect(await ask({ chatId: group })).toBe(false);
    noteChoicesFailed();
    expect(await ask({ chatId: group, timestamp: 100 })).toBe(false);
    noteChoicesRead(getCurrentDatabase());
    vi.spyOn(getCurrentDatabase().settings, 'get').mockRejectedValue(new Error('closed'));
    expect(await ask({ chatId: group, timestamp: 100 })).toBe(false);
  });

  it('answers nothing that it does not know the name of', async () => {
    setCover('SEAT_DISABLED');
    await say({ type: 'A_LATER_MESSAGE', requestId: 'r1', payload: {} });
    expect(posted()).toEqual([]);
  });

  it('still answers for the language', async () => {
    await settingService.setSetting('language', 'pt');
    setCover('SEAT_DISABLED');
    await say({ type: 'GET_LANGUAGE_SETTING_REQUEST', requestId: 'r1', payload: {} });
    expect(posted()).toMatchObject([{ type: 'LANGUAGE_SETTING_RESPONSE', payload: { language: 'pt' } }]);
  });
});

describe('what the WhatsApp page is told', () => {
  let sent: any[];
  beforeEach(async () => {
    sent = [];
    vi.spyOn(whatsappService, 'sendToContent').mockImplementation((_type, payload) => { sent.push(payload); return undefined as any; });
    await settingService.setSetting('autoReplyEnabled', true);
    await settingService.setSetting('callAutoReplySettings', { missed: { enabled: true, message: 'Later' }, rejected: { enabled: false } });
  });

  it('switches everything off when the panel is covered while the settings are read', async () => {
    const ready = sendReady(() => permissions);
    setCover('SEAT_LIMIT_REACHED');
    await ready;
    expect(sent).toMatchObject([{ covered: true, reason: 'SEAT_LIMIT_REACHED', autoReplyEnabled: false, callAutoReplySettings: { missed: { enabled: false } } }]);
  });

  it('is told once for each change, and everything again afterwards', async () => {
    const onUncovered = vi.fn();
    const stop = watchCover(() => permissions, () => true, onUncovered);
    setConnection('waiting');
    setCover('SEAT_LIMIT_REACHED');
    // Another reason is no change for the page.
    setCover('SEAT_DISABLED');
    await vi.waitFor(() => expect(sent).toMatchObject([{ covered: true }]));
    expect(onUncovered).not.toHaveBeenCalled();
    setCover(null);
    await vi.waitFor(() => expect(onUncovered).toHaveBeenCalledOnce());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ covered: false, autoReplyEnabled: true, callAutoReplySettings: { missed: { enabled: true, message: 'Later' } } });
    stop();
    setCover('SEAT_DISABLED');
    await sendReady(() => permissions);
    expect(sent).toHaveLength(3);
  });

  it('is told again when the settings could not be read, but not after the next change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const onUncovered = vi.fn();
    setCover('SEAT_DISABLED');
    const stop = watchCover(() => permissions, () => true, onUncovered);
    try {
      const read = vi.spyOn(settingService, 'getSetting').mockRejectedValue(new Error('closed'));
      const failed = () => vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      setCover(null);
      await failed();
      setCover('SEAT_LIMIT_REACHED');
      await vi.waitFor(() => expect(sent).toMatchObject([{ covered: true }]));
      expect(vi.getTimerCount()).toBe(0);
      setCover(null);
      await failed();
      expect(onUncovered).not.toHaveBeenCalled();
      read.mockRestore();
      vi.advanceTimersByTime(5_000);
      await vi.waitFor(() => expect(onUncovered).toHaveBeenCalledOnce());
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({ covered: false, autoReplyEnabled: true });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it('is not told again by a panel that has stopped watching', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setCover('SEAT_DISABLED');
    const stop = watchCover(() => permissions, () => true, vi.fn());
    try {
      vi.spyOn(settingService, 'getSetting').mockRejectedValue(new Error('closed'));
      setCover(null);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the first message to the start', async () => {
    setCover('SEAT_DISABLED');
    const stop = watchCover(() => permissions, () => false, vi.fn());
    setCover(null);
    await db.settings.toArray();
    expect(sent).toEqual([]);
    stop();
  });

  it('has the calls off when they were never set', async () => {
    await db.settings.clear();
    await sendReady(() => permissions);
    expect(sent[0].callAutoReplySettings).toEqual({ missed: { enabled: false }, rejected: { enabled: false } });
  });
});

it('stops the live connection and the sync at once, notes the time, and does not connect again by itself', async () => {
  const manager = appStartupManager as any;
  manager.watchSessionChanges();
  const disconnect = vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  const stopSync = vi.spyOn(manager, 'stopSync').mockImplementation(() => {});
  const bind = vi.spyOn(authService, 'bindWhatsApp').mockRejectedValue(new Error('not asked'));
  try {
    setCover('CHANGED_ELSEWHERE');
    expect(disconnect).toHaveBeenCalledOnce();
    expect(stopSync).toHaveBeenCalledOnce();
    expect(manager.getState().authStatus).toBe('offline');
    await vi.waitFor(async () => expect(await db.settings.get(LEFT_AT_KEY)).toBeDefined());
    expect(await appStartupManager.renewSignIn({ id: '1@c.us' } as any)).toBe(false);
    expect(bind).not.toHaveBeenCalled();
    setCover(null);
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    manager.cleanupStartupListeners();
  }
});

describe('campaigns whose time passed while the panel was covered', () => {
  const now = Date.now();
  const add = (id: string, hoursAgo: number, status = 'scheduled') =>
    db.campaigns.add({ id, name: id, status, scheduledAt: new Date(now - hoursAgo * HOUR), contactIds: ['1@c.us'], createdAt: new Date(), updatedAt: new Date() } as any);
  const states = async () => Object.fromEntries((await db.campaigns.toArray()).map(({ id, status, failureReason }) => [id, failureReason ?? status]));
  const leftAt = async () => (await db.settings.get(LEFT_AT_KEY))?.value;

  it('are paused when they are more than three hours late', async () => {
    await noteLeft(new Date(now - 72 * HOUR));
    await add('one hour', 1);
    await add('five hours', 5);
    await add('days', 48);
    await add('before the stop', 73);
    await add('to come', -1);
    await add('sent', 5, 'completed');
    await pauseMissedCampaigns(now);
    expect(await states()).toEqual({
      'one hour': 'scheduled', 'five hours': SCHEDULE_MISSED, days: SCHEDULE_MISSED, 'before the stop': SCHEDULE_MISSED, 'to come': 'scheduled', sent: 'completed',
    });
    expect((await campaignService.get('days'))?.status).toBe('paused');
    // The stop is over: a campaign that is late for another reason is sent as before.
    expect(await leftAt()).toBeUndefined();
    await add('later', 10);
    await pauseMissedCampaigns(now);
    expect((await states()).later).toBe('scheduled');
  });

  it('stay as they are when another device has their files, or without a time', async () => {
    await noteLeft(new Date(now - 72 * HOUR));
    await add('files elsewhere', 5);
    await db.campaigns.update('files elsewhere', { messageMedia: [{ name: 'a.png' }] } as any);
    await add('no time', 5);
    await db.campaigns.update('no time', { scheduledAt: undefined });
    await pauseMissedCampaigns(now);
    expect(await states()).toEqual({ 'files elsewhere': 'scheduled', 'no time': 'scheduled' });
  });

  it('count from the first moment of the stop', async () => {
    await noteLeft(new Date(now - 9 * HOUR));
    await noteLeft(new Date(now - HOUR));
    expect(new Date((await leftAt())!).getTime()).toBe(now - 9 * HOUR);
  });

  it('wait for the next time when the panel is covered again meanwhile', async () => {
    await noteLeft(new Date(now - 72 * HOUR));
    await add('a', 5);
    const read = campaignService.get.bind(campaignService);
    vi.spyOn(campaignService, 'get').mockImplementation(async (id) => { setCover('SEAT_DISABLED'); return read(id); });
    await pauseMissedCampaigns(now);
    expect(await states()).toEqual({ a: 'scheduled' });
    expect(await leftAt()).toBeDefined();
  });

  it('count again when the panel is covered at the end', async () => {
    await noteLeft(new Date(now - 72 * HOUR));
    await add('a', 5);
    const update = campaignService.update.bind(campaignService);
    vi.spyOn(campaignService, 'update').mockImplementation(async (...args) => { setCover('SEAT_DISABLED'); return update(...args); });
    await pauseMissedCampaigns(now);
    expect(await states()).toEqual({ a: SCHEDULE_MISSED });
    expect(await leftAt()).toBeDefined();
  });

  it('are left alone when the person has changed them since they were listed', async () => {
    await noteLeft(new Date(now - 72 * HOUR));
    await add('a', 5);
    const read = campaignService.get.bind(campaignService);
    vi.spyOn(campaignService, 'get').mockImplementation(async (id) => {
      await db.campaigns.update(id, { scheduledAt: new Date(now + HOUR) });
      return read(id);
    });
    await pauseMissedCampaigns(now);
    expect(await states()).toEqual({ a: 'scheduled' });
  });
});

describe('what runs by schedule', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['as a visitor', 'none', null, 1, 1],
    ['while the account is connecting', 'connecting', null, 0, 1],
    ['without the server', 'waiting', null, 0, 1],
    ['while the person is asked', 'asked', null, 0, 1],
    ['with a connected account', 'connected', null, 1, 1],
    ['covered', 'waiting', 'SEAT_DISABLED', 0, 0],
    ['covered by another tab', 'connected', 'CHANGED_ELSEWHERE', 0, 0],
  ] as const)('%s', (_, connection, cover, cloudRuns, localRuns) => {
    vi.useFakeTimers();
    const cloud = vi.fn();
    const local = vi.fn();
    const timers = [startTimer('cloud', cloud, 1000), startTimer('local', local, 1000)];
    setConnection(connection);
    setCover(cover);
    vi.advanceTimersByTime(1000);
    expect([cloud.mock.calls.length, local.mock.calls.length]).toEqual([cloudRuns, localRuns]);
    // It goes on by itself.
    setCover(null);
    setConnection('connected');
    vi.advanceTimersByTime(1000);
    expect([cloud.mock.calls.length, local.mock.calls.length]).toEqual([cloudRuns + 1, localRuns + 1]);
    timers.forEach(clearInterval);
  });

  it.each([['a campaign', captureBulkSession], ['a Flow', captureWorkflowSession]])('%s that runs already stops at the next step', (_, capture) => {
    const session = capture();
    expect(session.current()).toBe(true);
    setCover('SEAT_DISABLED');
    expect(session.current()).toBe(false);
    expect(() => session.assertCurrent()).toThrow();
  });
});
