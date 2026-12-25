import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MediaCacheService } from '../../content/services/mediaCacheService';
import { WAProService } from '../../content/services/WAProService';

const wid = (id: string) => ({ _serialized: id, user: id.split('@')[0], server: id.split('@')[1] });
const contact = (id: string, more: object = {}) => ({ id: wid(id), formattedPhone: id, isUser: () => true, isGroup: () => false, ...more });

let blocklist: any[];
let isMainReady: boolean;
let contacts: any[];
let service: any;
const events = new Map<string, (data?: any) => any>();

beforeEach(() => {
  blocklist = [];
  isMainReady = false;
  contacts = [];
  events.clear();
  service = new (WAProService as any)();
  vi.useFakeTimers();
  vi.stubGlobal('WPP', {
    blocklist: { all: () => blocklist },
    conn: { isMainReady: () => isMainReady },
    contact: { list: async () => contacts, get: async (id: string) => contacts.find(item => item.id._serialized === id) },
    chat: { list: async () => [] },
    ev: { on: (name: string, handler: any) => events.set(name, handler) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const state = async (id = 'a@c.us') => (await service.getContact(id)).isContactBlocked;

it('is unknown until the block list is loaded', async () => {
  contacts = [contact('a@c.us'), contact('b@c.us')];
  expect(await state()).toBeUndefined();
  isMainReady = true;
  expect(await state()).toBeUndefined();
  blocklist = [wid('b@c.us')];
  expect(await state()).toBe(false);
  expect(await state('b@c.us')).toBe(true);
  blocklist = []; // the user has unblocked the last one
  expect(await state('b@c.us')).toBe(false);
});

it('is known a while after the start when the user has blocked nobody', async () => {
  contacts = [contact('a@c.us')];
  isMainReady = true;
  expect(await state()).toBeUndefined();
  vi.advanceTimersByTime(10_000);
  expect(await state()).toBeUndefined(); // the list may still be loading
  expect(await service.getBlockedContacts()).toEqual({ ids: [], isSure: false });
  vi.advanceTimersByTime(50_000);
  expect(await state()).toBe(false);
  expect(await service.getBlockedContacts()).toEqual({ ids: [], isSure: true });
});

it('is asked for by the panel, which waits for the list', async () => {
  contacts = [contact('a@c.us')];
  const answer = service.getBlockedContacts();
  await vi.advanceTimersByTimeAsync(2_000);
  blocklist = [wid('a@c.us')];
  await vi.advanceTimersByTimeAsync(500);
  expect(await answer).toEqual({ ids: ['a@c.us'], isSure: true });

  service = new (WAProService as any)();
  blocklist = [];
  const none = service.getBlockedContacts();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await none).toBeNull();
});

it('covers every ID of the same person', async () => {
  contacts = [
    contact('1@lid', { phoneNumber: wid('1@c.us') }),
    contact('2@lid', { formattedPhone: '+2' }), contact('2@c.us', { formattedPhone: '+2' }),
    contact('3@lid', { formattedPhone: 'Unknown number' }), contact('4@lid', { formattedPhone: 'Unknown number' }),
  ];
  blocklist = [wid('1@c.us'), wid('2@lid'), wid('3@lid')];
  expect(new Set((await service.getBlockedContacts()).ids)).toEqual(new Set(['1@c.us', '1@lid', '2@c.us', '2@lid', '3@lid']));
  const all = await service.getAllContacts();
  // Of the two IDs of the second person only one stays in the list.
  expect(all.map((item: any) => [item.id, item.isContactBlocked])).toEqual([
    ['1@lid', true], ['2@c.us', true], ['3@lid', true], ['4@lid', false],
  ]);
});

it.each([
  ['no chat', [], '5@c.us'],
  ['a chat', ['5@lid'], '5@lid'],
  ['two chats', ['5@lid', '5@c.us'], '5@c.us'],
])('keeps the same ID of a person in any order, with %s', async (_name, chats, kept) => {
  (globalThis as any).WPP.chat.list = async () => chats.map(id => ({ id: wid(id) }));
  const ids = ['5@c.us', '5@lid', '4@lid'];
  for (const order of [ids, [...ids].reverse()]) {
    contacts = order.map(id => contact(id, { formattedPhone: '+5' }));
    const all = await service.getAllContacts();
    expect(all.map((item: any) => item.id)).toEqual([kept]);
    expect(all[0].duplicateIds.sort()).toEqual(ids.filter(id => id !== kept).sort());
  }
});

const receive = async (type = 'chat', items: any[] = []) => {
  const posted = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  service.isWAReady = true;
  service.initializeEventListeners();
  await events.get('chat.new_message')!({
    toJSON: () => ({}),
    id: { ...wid('m@c.us') }, type, t: 1, rowId: 1, chat: { id: wid('a@c.us'), notSpam: false, contact: contact('a@c.us') },
    $MsgImpl$p_1: { _models: [{ rowId: 1 }, ...items] },
  });
  return posted.mock.calls.map(([data]: any) => data).find(data => data.type === 'NEW_MESSAGE_EVENT').payload.blocked;
};

it('of a new message is what WhatsApp itself knows', async () => {
  vi.useRealTimers();
  contacts = [contact('a@lid', { formattedPhone: 'a@c.us' }), contact('b@c.us')];
  expect(await receive()).toBeUndefined();
  blocklist = [wid('b@c.us')];
  expect(await receive()).toBe(false); // a stranger, but not blocked
  blocklist = [wid('a@lid')]; // the same person under another ID
  expect(await receive()).toBe(true);
  expect(await state('a@lid')).toBe(true);
});

it('ignores entries without an ID', async () => {
  contacts = [contact('a@c.us')];
  blocklist = [{}, wid('b@c.us')];
  expect(await receive()).toBe(false);
  expect((await service.getBlockedContacts()).ids).toEqual(['b@c.us']);
});

it('keeps the files of an album from being uploaded', async () => {
  vi.useRealTimers();
  const download = vi.spyOn(MediaCacheService.getInstance(), 'downloadMedia').mockResolvedValue({ url: 'https://files/1' } as any);
  const album = [{ toJSON: () => ({}), id: wid('p@c.us'), rowId: 2, type: 'image', viewMode: 'MEDIA_ALBUM', mediaKey: 'k', isMedia: true }];
  await receive('album', album); // not known yet
  blocklist = [wid('a@c.us')];
  await receive('album', album);
  expect(download).not.toHaveBeenCalled();
  blocklist = [wid('b@c.us')];
  await receive('album', album);
  expect(download).toHaveBeenCalledOnce();
});
