import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';
import { setCover } from '../../src/services/access';
import { authService } from '../../src/services/authService';
import { areChatsKnown, setChatsKnown, waitForChats } from '../../src/services/chatsKnown';
import { contactService } from '../../src/services/contactService';
import { whatsappService } from '../../src/services/whatsapp';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { workflowService } from '../../src/services/workflowService';
import { translations } from '../../src/i18n/translations';
import { closeAllDatabases, db, switchUserDatabase } from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { DefaultCustomData } from '../../src/utils/functions';

const reported = (id: string, more: object = {}): any => ({
  id, server: id.split('@')[1], serverName: 'Personal', isGroup: false, isMyContact: false, isManual: false, hasChat: false, preview: null, pin: false, spam: false, ...more,
});
const add = (id: string, info: object = {}, customData: object = {}) =>
  db.contacts.add({ id, contactInfo: reported(id, info), customData: { ...DefaultCustomData(), ...customData } } as any);
const info = async (id: string): Promise<any> => (await db.contacts.get(id))!.contactInfo;
let pictures: any;

beforeEach(async () => {
  switchUserDatabase('own-contacts');
  await db.contacts.clear();
  invalidateContactCache();
  setChatsKnown(false);
  pictures = vi.spyOn(whatsappService, 'getProfilePicture').mockResolvedValue('');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await closeAllDatabases();
});

it('keeps what is saved about the chats while WhatsApp cannot list them', async () => {
  const chat = { hasChat: true, preview: { id: 'm1', t: 1 }, pin: true, spam: true };
  await add('1@lid', chat);
  await contactService.syncWhatsAppContacts([reported('1@lid', { hasChat: undefined, name: 'New name' })]);
  expect(await info('1@lid')).toMatchObject({ ...chat, name: 'New name' });

  await contactService.syncWhatsAppContacts([reported('1@lid')]); // the chat was deleted
  expect(await info('1@lid')).toMatchObject({ hasChat: false, preview: null, pin: false, spam: false });
});

it('a contact that was added by hand stays one until there is a chat or it is saved on the phone', async () => {
  for (const id of ['1@c.us', '2@c.us', '3@c.us']) await add(id, { isManual: true });
  await contactService.syncWhatsAppContacts([reported('1@c.us'), reported('2@c.us', { hasChat: true }), reported('3@c.us', { isMyContact: true })]);
  expect((await info('1@c.us')).isManual).toBe(true);
  expect((await info('2@c.us')).isManual).toBe(false);
  expect((await info('3@c.us')).isManual).toBe(false);
});

describe('while WhatsApp still loads the chats after its start', () => {
  const contact = (id: string) => ({ id: { user: id.split('@')[0], server: 'lid', _serialized: id }, isUser: () => true, isGroup: () => false });
  const chat = { id: { _serialized: '1@lid' } };
  const read = async (chats: () => Promise<any[]>, seconds: number) => {
    const service = WAProService.getInstance() as any;
    service.mainReadySince = Date.now() - seconds * 1000;
    vi.stubGlobal('WPP', { contact: { list: async () => [contact('1@lid'), contact('2@lid')] }, chat: { list: chats } });
    return Object.fromEntries((await service.getAllContacts()).map(({ id, hasChat }: any) => [id, hasChat]));
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['a list that may not be complete', async () => [chat], 30, { '1@lid': true, '2@lid': undefined }],
    ['a complete list', async () => [chat], 61, { '1@lid': true, '2@lid': false }],
    ['an empty list', async () => [], 61, { '1@lid': undefined, '2@lid': undefined }],
    ['a list that stays empty', async () => [], 301, { '1@lid': false, '2@lid': false }],
    ['no answer', async () => { throw new Error('Not ready'); }, 999, { '1@lid': undefined, '2@lid': undefined }],
  ])('%s says who has a chat', async (_name, chats, seconds, expected) => {
    expect(await read(chats as any, seconds)).toEqual(expected);
  });

  it('the contacts are read again until the chats are known, and a partial list replaces nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await add('1@lid', { hasChat: true });
      const again = vi.spyOn(whatsappService, 'getAllContacts').mockResolvedValue([reported('1@lid', { hasChat: undefined }), reported('2@lid', { hasChat: true })]);
      await contactService.syncWhatsAppContacts([]);
      expect(areChatsKnown()).toBe(false);
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(async () => expect((await info('2@lid')).hasChat).toBe(true));
      expect((await info('1@lid')).hasChat).toBe(true);
      expect(areChatsKnown()).toBe(false);

      again.mockResolvedValue([reported('1@lid', { hasChat: true }), reported('2@lid', { hasChat: true })]);
      await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(60_000); expect(areChatsKnown()).toBe(true); });

      // Once more after 5 minutes: a slow account may still have been loading them.
      const calls = again.mock.calls.length;
      again.mockResolvedValue([reported('1@lid', { hasChat: true }), reported('2@lid', { hasChat: true }), reported('3@lid', { hasChat: true })]);
      await vi.advanceTimersByTimeAsync(300_000);
      await vi.waitFor(async () => expect((await info('3@lid')).hasChat).toBe(true));
      await vi.advanceTimersByTimeAsync(900_000);
      expect(again).toHaveBeenCalledTimes(calls + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([['signs in', 0, 1], ['signs out', 1, 0]])('they are read again if the user %s meanwhile, and after a cover', async (_name, from, to) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      switchUserDatabase(`own-contacts-sign-in-${from}`);
      const state = authService.getState();
      let userId = from;
      vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId, userAuth: { tenant: { id: 1 }, user: { id: userId } } }) as any);
      vi.spyOn(whatsappService, 'getAllContacts').mockResolvedValue([reported('1@lid', { hasChat: true })]);
      await contactService.syncWhatsAppContacts([]);
      userId = to;
      setCover('CONNECTING');
      await vi.advanceTimersByTimeAsync(31_000);
      expect(whatsappService.getAllContacts).not.toHaveBeenCalled();
      setCover(null);
      await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(10_000); expect(areChatsKnown()).toBe(true); });
      await db.contacts.clear();
    } finally {
      setCover(null);
      vi.useRealTimers();
    }
  });

  it('what is known is about one number', () => {
    setChatsKnown(true);
    expect(areChatsKnown()).toBe(true);
    switchUserDatabase('own-contacts-other');
    expect(areChatsKnown()).toBe(false);
  });

  describe('a flow for everybody', () => {
    const flow = (id: string, config: object) => ({ id, name: id, isDefault: true, action: JSON.stringify(config) });
    const step = (data: object, type = 'message') => ({ workflowGraph: { nodes: [{ id: 'n', type, data }], edges: [] } });
    const flows = [
      flow('all', { customMessage: 'Hi', contactFilters: { selectedTags: [], birthdayDays: 7, minAge: '' } }),
      flow('some', { customMessage: 'Hi', contactFilters: { selectedTags: ['A'] } }),
      flow('step', step({ customMessage: 'Hi', contactFilters: null })),
      flow('linked', step({ workflowId: 'step' }, 'workflow')),
      flow('itself', step({ workflowId: 'itself' }, 'workflow')),
      flow('integration', { actionId: 'a' }),
    ] as any[];
    beforeEach(() => {
      vi.spyOn(hybridDataProvider.actions, 'list').mockResolvedValue(flows);
      vi.spyOn(hybridDataProvider.actions, 'get').mockImplementation(async id => flows.find(other => other.id === id));
    });

    it('is recognised, also in a step and through another flow', async () => {
      const waiting = [];
      for (const each of flows) if (await workflowService.needsChats(each)) waiting.push(each.id);
      expect(waiting).toEqual(['all', 'step', 'linked']);
      setChatsKnown(true);
      expect(await workflowService.needsChats(flows[0])).toBe(false);
    });

    it('sends nothing and says why, and one with a condition does not wait', async () => {
      const run = async (id: string, context = {}) => (await workflowService.executeWorkflow(id, context as any)).message;
      expect(await run('all')).toBe(translations.en.flowChatsLoading);
      expect(await run('linked')).toBe(translations.en.flowChatsLoading);
      expect(await run('some')).toBe(translations.en.flowNoRecipients);
      const automatic = run('all', { automatic: true });
      setTimeout(() => setChatsKnown(true), 100);
      expect(await automatic).toBe(translations.en.flowNoRecipients);
    });

    it('gives up after two minutes if it runs by itself', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      try {
        const known = waitForChats(120_000);
        await vi.advanceTimersByTimeAsync(121_000);
        expect(await known).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stays due until the chats are known, and then runs once', async () => {
      const dueAt = new Date(Date.now() - 3600_000);
      const schedule = { enabled: true, intervalDays: 1, nextRunAt: dueAt };
      await db.actions.clear();
      await db.actions.add({ ...flow('all', { customMessage: 'Hi', contactFilters: null, schedule }), name: 'All' } as any);
      const run = vi.spyOn(workflowService, 'executeWorkflow').mockResolvedValue({ code: 0, data: null, message: '' });
      const check = () => workflowSchedulerService.executeWorkflow({ id: 'all' });
      const stored = async () => JSON.parse((await db.actions.get('all'))!.action as any).schedule;
      await check();
      await check();
      expect(run).not.toHaveBeenCalled();
      expect(await stored()).toEqual(JSON.parse(JSON.stringify(schedule)));
      setChatsKnown(true);
      await check();
      await check();
      expect(run).toHaveBeenCalledOnce();
      expect(new Date((await stored()).nextRunAt).getTime()).toBeGreaterThan(Date.now());
    });
  });
});

describe('a person who is only here because WhatsApp reported them', () => {
  const typed = (name: string) => ({ id: '1@c.us', contactInfo: { id: '1@c.us', name, formattedName: name, isManual: true, isMyContact: true }, customData: { notes: 'Hi', email: '' } }) as any;

  it('becomes an own contact when the user adds them, and keeps the typed name', async () => {
    await add('1@c.us', { name: 'From WhatsApp', pushname: 'Push' });
    await contactService.create(typed('Anna'));
    expect(await db.contacts.get('1@c.us')).toMatchObject({ contactInfo: { name: 'Anna', pushname: 'Push', isManual: true, isMyContact: false }, customData: { notes: 'Hi' } });
    await contactService.syncWhatsAppContacts([reported('1@c.us', { name: 'From WhatsApp' })]);
    expect(await info('1@c.us')).toMatchObject({ name: 'Anna', isManual: true });
  });

  it('keeps the name if only the number was typed', async () => {
    await add('1@c.us', { name: 'From WhatsApp' });
    await contactService.create(typed('+65 8000 1111'));
    expect(await info('1@c.us')).toMatchObject({ name: 'From WhatsApp', isManual: true });
  });

  it('stays added if WhatsApp uses the other ID of the person', async () => {
    await add('1@c.us', { name: 'Anna', isManual: true });
    await add('9@lid');
    await contactService.syncWhatsAppContacts([reported('9@lid', { duplicateIds: ['1@c.us'] })]);
    expect(await info('9@lid')).toMatchObject({ name: 'Anna', isManual: true });
  });
});

it('loads the pictures of the own contacts only, one after the other', async () => {
  const times: number[] = [];
  pictures.mockImplementation(async () => { times.push(Date.now()); return ''; });
  await contactService.syncWhatsAppContacts([
    reported('11@lid', { hasChat: true }), reported('12@lid'), reported('13@c.us', { isMyContact: true }), reported('14@c.us', { isMyContact: true }),
  ]);
  await vi.waitFor(() => expect(pictures).toHaveBeenCalledTimes(3), 3000);
  expect(pictures.mock.calls.map(([id]: [string]) => id).sort()).toEqual(['11@lid', '13@c.us', '14@c.us']);
  expect(times.at(-1)! - times.at(-2)!).toBeGreaterThan(150);
});

it('waits for one picture before it loads the next, and does not save one for another account', async () => {
  let answer: any;
  pictures.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  await contactService.syncWhatsAppContacts([1, 2].map(n => reported(`3${n}@lid`, { hasChat: true })));
  await vi.waitFor(() => expect(pictures).toHaveBeenCalledOnce());
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(pictures).toHaveBeenCalledOnce();
  switchUserDatabase('own-contacts-other');
  await add('31@lid', { hasChat: true });
  answer('https://example.com/a.jpg');
  await new Promise(resolve => setTimeout(resolve, 300));
  expect((await db.contacts.get('31@lid'))!.customData.profilePicThumb).toBeFalsy();
  expect(pictures).toHaveBeenCalledOnce();
  await db.contacts.clear();
});

it('loads no picture for another account', async () => {
  await contactService.syncWhatsAppContacts([1, 2, 3].map(n => reported(`2${n}@lid`, { hasChat: true })));
  await vi.waitFor(() => expect(pictures).toHaveBeenCalled());
  const before = pictures.mock.calls.length;
  switchUserDatabase('own-contacts-other');
  await new Promise(resolve => setTimeout(resolve, 700));
  expect(pictures.mock.calls.length).toBe(before);
});

it('a flow without conditions reaches the own contacts, and one with a condition whoever has it', async () => {
  await add('1@lid', { hasChat: true });
  await add('2@lid');
  await add('3@lid', { isContactBlocked: true });
  await add('4@lid', {}, { customTags: ['A'] });
  await add('5@lid', { hasChat: true, spam: true });
  await add('team@g.us', { serverName: 'Groups', isGroup: true });
  const ids = async (filters: any) => (await workflowService.getRecipients(filters)).map(({ id }) => id);
  expect(await ids(null)).toEqual(['1@lid', '4@lid']);
  expect(await ids({ selectedTags: [] })).toEqual(['1@lid', '4@lid']);
  expect(await ids({ selectedTags: ['A'] })).toEqual(['4@lid']);
});
