import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';
import { setCover } from '../../src/services/access';
import { authService } from '../../src/services/authService';
import { areChatsKnown, setChatsKnown, waitForChats } from '../../src/services/chatsKnown';
import { contactService } from '../../src/services/contactService';
import { whatsappService } from '../../src/services/whatsapp';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { createSendCampaignMessage } from '../../src/services/sendCampaignMessage';
import * as contactDuplicates from '../../src/services/contactDuplicates';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { workflowService } from '../../src/services/workflowService';
import { createEmptyWorkflowGraph, insertNodeBeforeEnd } from '../../src/pages/Workflows/utils/workflowGraph';
import { translations } from '../../src/i18n/translations';
import { closeAllDatabases, db, switchUserDatabase } from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { savedPairs } from '../../src/utils/contactPairs';
import { DefaultCustomData } from '../../src/utils/functions';

const reported = (id: string, more: object = {}): any => ({
  id, server: id.split('@')[1], serverName: 'Personal', isGroup: false, isMyContact: false, isManual: false, hasChat: false, preview: null, pin: false, spam: false, ...more,
});
const add = (id: string, info: object = {}, customData: object = {}) =>
  db.contacts.add({ id, contactInfo: reported(id, info), customData: { ...DefaultCustomData(), ...customData } } as any);
const info = async (id: string): Promise<any> => (await db.contacts.get(id))!.contactInfo;
let pictures: any;

beforeEach(async () => {
  switchUserDatabase('own-contacts'); // the last reading of a number is done once, so some tests use another one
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

  // Soon after the start the chat may still be missing. After the last reading it was deleted.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    vi.spyOn(whatsappService, 'getAllContacts').mockResolvedValue([reported('1@lid')]);
    await contactService.syncWhatsAppContacts([reported('1@lid')]);
    await contactService.syncWhatsAppContacts([reported('1@lid')]);
    expect(areChatsKnown()).toBe(true);
    expect(await info('1@lid')).toMatchObject(chat);
    await vi.advanceTimersByTimeAsync(300_000);
    await vi.waitFor(async () => expect(await info('1@lid')).toMatchObject({ hasChat: false, preview: null, pin: false, spam: false }));
  } finally {
    vi.useRealTimers();
  }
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
      switchUserDatabase('own-contacts-read-again');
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

      // Again after 5 minutes: a slow account may still have been loading them.
      const calls = again.mock.calls.length;
      again.mockResolvedValue([reported('1@lid', { hasChat: undefined }), reported('2@lid', { hasChat: true })]);
      await vi.advanceTimersByTimeAsync(300_000);
      await vi.waitFor(() => expect(again).toHaveBeenCalledTimes(calls + 1));
      again.mockResolvedValue([reported('1@lid', { hasChat: true }), reported('2@lid', { hasChat: true }), reported('3@lid', { hasChat: true })]);
      await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(50_000); expect((await info('3@lid')).hasChat).toBe(true); });
      expect(again).toHaveBeenCalledTimes(calls + 2);
      // It is over when the number of chats was the same twice.
      await vi.waitFor(async () => { await vi.advanceTimersByTimeAsync(50_000); expect(again).toHaveBeenCalledTimes(calls + 3); });
      await new Promise(resolve => setImmediate(resolve));
      for (let i = 0; i < 20; i++) { await vi.advanceTimersByTimeAsync(60_000); await new Promise(resolve => setImmediate(resolve)); }
      expect(again).toHaveBeenCalledTimes(calls + 3);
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
    const graph = createEmptyWorkflowGraph();
    const step = (data: object, type = 'message', isLinked = true) => {
      const node = { id: 'n', type, position: { x: 0, y: 0 }, data };
      return { workflowGraph: isLinked ? insertNodeBeforeEnd(graph, node) : { ...graph, nodes: [...graph.nodes, node] } };
    };
    const flows = [
      flow('all', { customMessage: 'Hi', contactFilters: { selectedTags: [], birthdayDays: 7, minAge: '' } }),
      flow('some', { customMessage: 'Hi', contactFilters: { selectedTags: ['A'] } }),
      flow('step', step({ customMessage: 'Hi', contactFilters: null })),
      flow('linked', step({ workflowId: 'step' }, 'workflow')),
      flow('itself', step({ workflowId: 'itself' }, 'workflow')),
      flow('loose step', step({ customMessage: 'Hi', contactFilters: null }, 'message', false)),
      flow('broken', { workflowGraph: { nodes: [], edges: [] } }),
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
  await add('12@lid');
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

it('a contact is not saved again when nothing has changed', async () => {
  const chat = { hasChat: true, preview: { id: 'm1', t: 1, body: 'Hi' } };
  await contactService.syncWhatsAppContacts([reported('1@lid', chat)]);
  const { syncedCount } = await contactService.syncWhatsAppContacts([reported('1@lid', { ...chat, preview: { ...chat.preview } })]);
  expect(syncedCount).toBe(0);
  expect((await contactService.syncWhatsAppContacts([reported('1@lid', { ...chat, preview: { ...chat.preview, t: 2 } })])).syncedCount).toBe(1);
});

it('a flow reaches a person with two saved IDs once, however many there are', async () => {
  const people = Array.from({ length: 25 }, (_, n) => n + 100);
  for (const n of people) {
    await add(`${n}@lid`, { hasChat: true, duplicateIds: [`${n}0@c.us`] });
    await add(`${n}0@c.us`, { hasChat: true }, { customTags: ['A'] });
  }
  await add('7@lid', { hasChat: true, duplicateIds: ['70@c.us'] });
  await add('70@c.us', { hasChat: true, isContactBlocked: true });
  const ids = async (filters: any) => (await workflowService.getRecipients(filters)).map(({ id }) => id).sort();
  expect(await ids(null)).toEqual(people.map(n => `${n}@lid`));
  // Only one of the two has the tag.
  expect(await ids({ selectedTags: ['A'] })).toEqual(people.map(n => `${n}0@c.us`));
});

describe('the last readings', () => {
  const read = async (minutes: number) => {
    for (let i = 0; i < minutes * 2; i++) {
      await vi.advanceTimersByTimeAsync(30_000);
      for (let j = 0; j < 5; j++) await new Promise(resolve => setImmediate(resolve));
    }
  };
  let again: any;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    again = vi.spyOn(whatsappService, 'getAllContacts');
  });
  afterEach(() => { vi.useRealTimers(); });

  it('end after some times if there are new chats every time, and then nobody loses the chat', async () => {
    switchUserDatabase('own-contacts-busy');
    await add('1@lid', { hasChat: true });
    let chats = 0;
    again.mockImplementation(async () => [reported('1@lid'), ...Array.from({ length: ++chats }, (_, n) => reported(`5${n}@lid`, { hasChat: true }))]);
    await contactService.syncWhatsAppContacts([reported('1@lid')]);
    expect(areChatsKnown()).toBe(true);
    await read(29);
    expect(again).toHaveBeenCalledTimes(5);
    await read(60);
    expect(again).toHaveBeenCalledTimes(6);
    expect(areChatsKnown()).toBe(true);
    expect((await info('1@lid')).hasChat).toBe(true);
  });

  it('do not end while WhatsApp cannot list the chats', async () => {
    switchUserDatabase('own-contacts-unlisted');
    await add('1@lid', { hasChat: true });
    await contactService.syncWhatsAppContacts([reported('1@lid')]);
    again.mockResolvedValue([reported('1@lid', { hasChat: undefined })]);
    await read(16);
    expect(again).toHaveBeenCalledTimes(3);
    again.mockResolvedValue([reported('1@lid')]);
    await read(5);
    // The first complete list says nothing yet, the second one does.
    expect((await info('1@lid')).hasChat).toBe(true);
    await read(5);
    expect((await info('1@lid')).hasChat).toBe(false);
    await read(30);
    expect(again).toHaveBeenCalledTimes(5);
  });

  it('go on after an error, and the panel starts also if they cannot', async () => {
    switchUserDatabase('own-contacts-error');
    await contactService.syncWhatsAppContacts([reported('1@lid')]);
    again.mockRejectedValue(new Error('No answer'));
    await read(11);
    expect(again).toHaveBeenCalledTimes(2);
    again.mockResolvedValue([reported('1@lid')]);
    await read(30);
    expect(again).toHaveBeenCalledTimes(3);
    vi.spyOn(globalThis, 'clearTimeout').mockImplementationOnce(() => { throw new Error('Closed'); });
    expect(() => contactService.readAgainLater()).not.toThrow();
  });

  it('are not over if what they found could not be saved, and do not load unchanged contacts again', async () => {
    switchUserDatabase('own-contacts-not-saved');
    const list = (hasChat: boolean) => [reported('1@lid', { hasChat }), reported('2@lid', { hasChat: true, preview: { id: 'm1', t: 1 } })];
    await add('1@lid', { hasChat: true });
    const messages = vi.spyOn(chatListSyncManager, 'syncContactMessages').mockResolvedValue({ messages: [], messageCount: 0 } as any);
    again.mockResolvedValue(list(false));
    await contactService.syncWhatsAppContacts(list(false));
    await read(1);
    messages.mockClear();
    const save = vi.spyOn(hybridDataProvider.contacts, 'syncWhatsAppContacts').mockRejectedValueOnce(new Error('Full'));
    await read(4);
    expect(save).toHaveBeenCalledTimes(1);
    expect((await info('1@lid')).hasChat).toBe(true);
    await read(5);
    expect((await info('1@lid')).hasChat).toBe(false);
    await read(1);
    expect(messages).not.toHaveBeenCalled();
  });

  it('separate a number that has a new owner from the contact of the former one', async () => {
    switchUserDatabase('own-contacts-new-owner');
    await add('1@lid', { hasChat: true, duplicateIds: ['10@c.us'] }); // not reported any more
    await add('2@lid', { hasChat: true, duplicateIds: ['20@c.us'] }); // nor is this one, but WhatsApp does not say who has the number
    await add('20@c.us', { hasChat: true });
    await add('30@c.us', { hasChat: true }); // still the other ID of 3@lid
    await add('40@c.us', { hasChat: true, duplicateIds: ['4@lid'] }); // WhatsApp does not know the number of 4@lid yet
    const list = [
      reported('10@c.us', { hasChat: true, duplicateIds: [] }), reported('3@lid', { hasChat: true, duplicateIds: ['30@c.us'] }),
      reported('4@lid', { hasChat: true, duplicateIds: [] }),
    ];
    again.mockResolvedValue(list);
    await contactService.syncWhatsAppContacts(list);
    const ids = async () => (await workflowService.getRecipients(null)).map(({ id }) => id).sort();
    // As soon as WhatsApp has reported the number by itself.
    expect(await ids()).toEqual(['10@c.us', '1@lid', '2@lid', '3@lid', '40@c.us']);
    expect((await info('1@lid')).duplicateIds).toEqual(['10@c.us']);
    // Not before the readings are over.
    again.mockResolvedValue([...list, reported('30@c.us', { hasChat: true, duplicateIds: [] })]);
    await read(6);
    expect((await info('1@lid')).duplicateIds).toEqual(['10@c.us']);
    again.mockResolvedValue([...list, reported('8@c.us', { hasChat: true, duplicateIds: [] })]);
    await read(5);
    expect((await info('1@lid')).duplicateIds).toEqual([]);
    expect((await info('2@lid')).duplicateIds).toEqual(['20@c.us']);
    expect((await info('40@c.us')).duplicateIds).toEqual(['4@lid']);
  });

  it('know that a number has a new owner also if that person was not imported', async () => {
    switchUserDatabase('own-contacts-new-stranger');
    await add('1@lid', { hasChat: true, duplicateIds: ['10@c.us'] });
    const list = [reported('10@c.us', { duplicateIds: [] }), reported('2@lid', { hasChat: true })];
    await contactService.syncWhatsAppContacts(list);
    expect(await db.contacts.get('10@c.us')).toBeUndefined();
    // Added by hand afterwards
    const saved = [...await db.contacts.toArray(), { id: '10@c.us', contactInfo: reported('10@c.us', { isManual: true }) }] as any;
    expect([...savedPairs(saved).duplicates]).toEqual([]);
    again.mockResolvedValue(list);
    // The import of the others is no reading of the chats: the last reading is still the first complete one that agrees.
    await contactService.importOthers();
    await db.contacts.delete('10@c.us');
    invalidateContactCache();
    await read(6);
    expect((await info('1@lid')).duplicateIds).toEqual([]);
  });

  it('say nothing about the pairs of another WhatsApp number, or while the list may not be complete', async () => {
    const recipients = async () => (await workflowService.getRecipients(null)).map(({ id }) => id);
    const addPair = async () => {
      await add('1@lid', { hasChat: true, duplicateIds: ['10@c.us'] });
      await add('10@c.us', { hasChat: true });
    };
    switchUserDatabase('own-contacts-early');
    await addPair();
    await contactService.syncWhatsAppContacts([reported('10@c.us', { hasChat: true }), reported('2@lid', { hasChat: undefined })]);
    expect(await recipients()).toEqual(['1@lid']);
    await contactService.syncWhatsAppContacts([reported('10@c.us', { hasChat: true })]);
    expect((await recipients()).sort()).toEqual(['10@c.us', '1@lid']);
    switchUserDatabase('own-contacts-other-pairs');
    await addPair();
    expect(await recipients()).toEqual(['1@lid']);
  });

  it('keep the new number of a contact that had another one before', async () => {
    switchUserDatabase('own-contacts-new-number');
    vi.spyOn(contactDuplicates, 'removeDuplicates').mockResolvedValue();
    const list = (number: string) => [
      reported('1@lid', { hasChat: true, duplicateIds: [number] }), reported('10@c.us', { hasChat: true, duplicateIds: [] }),
    ];
    await contactService.syncWhatsAppContacts(list('12@c.us'));
    await db.contacts.update('1@lid', { 'contactInfo.duplicateIds': ['10@c.us'] } as any); // changed just before the last reading
    invalidateContactCache();
    again.mockResolvedValue(list('11@c.us'));
    await read(6);
    expect((await info('1@lid')).duplicateIds).toEqual(['11@c.us']);
  });
});

it('a message has what only the other ID of the person has, and is not sent if that one is blocked', async () => {
  await add('1@lid', { hasChat: true, name: '', phone: '1', duplicateIds: ['10@c.us'] });
  await add('10@c.us', { name: 'Ann', phone: '10', formattedPhone: '+10' }, { email: 'ann@example.com' });
  const request = vi.spyOn(whatsappService, 'request').mockResolvedValue({ messageSendResult: 'OK' } as any);
  const sender = createSendCampaignMessage({ id: 'c', contactIds: ['1@lid'], messageContent: 'Hi' } as any);
  await sender.sendWhatsAppMessage('1@lid', '{name} {phone} {email}');
  expect(request).toHaveBeenCalledWith('SEND_MESSAGE', { contactId: '1@lid', message: 'Ann +10 ann@example.com' });
  expect((await info('1@lid')).name).toBe('');
  await db.contacts.update('10@c.us', { 'contactInfo.isContactBlocked': true } as any);
  invalidateContactCache();
  await expect(sender.sendWhatsAppMessage('1@lid', 'Hi')).rejects.toThrow('blocked');
  expect(request).toHaveBeenCalledTimes(1);
});

it('the import adds only new people that the user has anything to do with, and the others when asked', async () => {
  await add('1@lid');
  await contactService.syncWhatsAppContacts([
    reported('1@lid', { name: 'New name' }), reported('2@lid'), reported('3@lid', { hasChat: true }), reported('4@lid', { hasChat: undefined }),
    reported('5@c.us', { isMyContact: true }), reported('6@lid', { isContactBlocked: true }), reported('team@g.us', { isGroup: true }),
  ]);
  const ids = async () => (await db.contacts.toCollection().primaryKeys()).sort();
  expect(await ids()).toEqual(['1@lid', '3@lid', '5@c.us', '6@lid', 'team@g.us']);
  expect((await info('1@lid')).name).toBe('New name');
  expect(contactService.notImported().length).toBe(2);

  switchUserDatabase('own-contacts-other');
  expect(contactService.notImported().length).toBe(0);
  await contactService.importOthers();
  switchUserDatabase('own-contacts');
  expect(await ids()).toHaveLength(5);

  await contactService.importOthers();
  expect(await ids()).toHaveLength(7);
  expect(contactService.notImported().length).toBe(0);
});

it('the import of the others leaves out who was saved since, and changes nothing about them', async () => {
  switchUserDatabase('own-contacts-since');
  await db.contacts.clear();
  invalidateContactCache();
  const ids = () => contactService.notImported(saved).map(({ id }) => id);
  let saved: any[] = [];
  await contactService.syncWhatsAppContacts([
    reported('1@lid', { name: 'Old' }), reported('2@lid'), reported('3@lid', { duplicateIds: ['30@c.us'] }), reported('4@lid'),
  ]);
  expect(ids()).toEqual(['1@lid', '2@lid', '3@lid', '4@lid']);
  // One is blocked and writes, one is added with the number.
  await add('1@lid', { name: 'New', isContactBlocked: true, hasChat: true });
  await add('30@c.us', { isManual: true });
  await add('40@c.us', { isManual: true, duplicateIds: ['4@lid'] });
  invalidateContactCache();
  saved = await db.contacts.toArray();
  expect(ids()).toEqual(['2@lid']);
  await contactService.importOthers();
  expect(await info('1@lid')).toMatchObject({ name: 'New', isContactBlocked: true, hasChat: true });
  expect(await db.contacts.get('2@lid')).toBeTruthy();
  expect(contactService.notImported()).toEqual([]);

  // Also if nobody is left to add.
  await contactService.syncWhatsAppContacts([reported('5@lid')]);
  await add('5@lid', { isContactBlocked: true });
  invalidateContactCache();
  await contactService.importOthers();
  expect((await info('5@lid')).isContactBlocked).toBe(true);
  expect(contactService.notImported()).toEqual([]);
});

it('the import of the others stops if the account changes while the saved contacts are read', async () => {
  await contactService.syncWhatsAppContacts([reported('1@lid')]);
  const list = hybridDataProvider.contacts.list.bind(hybridDataProvider.contacts);
  const save = vi.spyOn(hybridDataProvider.contacts, 'syncWhatsAppContacts');
  vi.spyOn(hybridDataProvider.contacts, 'list').mockImplementationOnce(async (...args: any[]) => {
    const saved = await (list as any)(...args);
    switchUserDatabase('own-contacts-other');
    return saved;
  });
  await contactService.importOthers();
  expect(save).not.toHaveBeenCalled();
  expect(await db.contacts.count()).toBe(0);
});

it('the import of the others says nothing about the chats or about who was reported', async () => {
  switchUserDatabase('own-contacts-others-only');
  await db.contacts.clear();
  invalidateContactCache();
  await add('1@lid', { hasChat: true, duplicateIds: ['10@c.us'] });
  await contactService.syncWhatsAppContacts([reported('10@c.us', { duplicateIds: [] }), reported('2@lid')]);
  setChatsKnown(false);
  await contactService.importOthers();
  expect(areChatsKnown()).toBe(false);
  // WhatsApp reported the number by itself, so it is another person, also after an import that it was not part of.
  await contactService.syncWhatsAppContacts([reported('10@c.us', { duplicateIds: [] }), reported('3@lid')]);
  await contactService.importOthers();
  const { duplicates } = savedPairs(await db.contacts.toArray());
  expect([...duplicates]).toEqual([]);
});
