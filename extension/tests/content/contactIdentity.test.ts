import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';

const wid = (id: string) => ({ _serialized: id, user: id.split('@')[0], server: id.split('@')[1] });
const contact = (id: string, more: object = {}) => ({ id: wid(id), formattedPhone: '+65 ∙∙∙∙ ∙∙12', isUser: () => true, isGroup: () => false, ...more });

let contacts: any[];
let chats: string[];
let blocklist: string[];
let cache: any;
let service: any;

beforeEach(() => {
  [contacts, chats, blocklist, cache] = [[], [], ['0@c.us'], undefined];
  service = new (WAProService as any)();
  vi.stubGlobal('WPP', {
    blocklist: { all: () => blocklist.map(wid) },
    contact: { list: async () => contacts, get: async (id: string) => contacts.find(item => item.id._serialized === id) },
    chat: { list: async () => chats.map(id => ({ id: wid(id) })) },
    get whatsapp() { return cache && { lidPnCache: cache }; },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The reported contacts with their duplicates. */
const reported = async () => Object.fromEntries((await service.getAllContacts()).map(({ id, duplicateIds }: any) => [id, duplicateIds]));

describe('people whose number WhatsApp hides', () => {
  it.each(['+65 ∙∙∙∙ ∙∙12', 'Unknown user', 'Unknown number', '未知用户', 'Usuario desconocido', '+65 8123 4567', ''])('are not one person because of the shown text "%s"', async formattedPhone => {
    contacts = Array.from({ length: 12 }, (_, i) => contact(`${i + 1}@lid`, { formattedPhone }));
    contacts.push(contact('6581234567@c.us', { formattedPhone }));
    chats = ['1@lid'];
    expect(await reported()).toEqual(Object.fromEntries(contacts.map(({ id }) => [id._serialized, []])));
  });

  it('are not blocked because another one is', async () => {
    contacts = [contact('1@lid'), contact('2@lid')];
    blocklist = ['1@lid'];
    expect((await service.getBlockedContacts()).ids).toEqual(['1@lid']);
    expect((await service.getContact('2@lid')).isContactBlocked).toBe(false);
  });

  it('have the number of their ID as phone, never the shown text', async () => {
    contacts = [contact('1@lid', { phoneNumber: { _serialized: '' } })];
    expect((await service.getContact('1@lid')).phone).toBe('1');
  });
});

describe('one person with two IDs', () => {
  it.each([
    ['the number of the contact', { phoneNumber: wid('5@c.us') }, {}, undefined],
    ['the hidden ID of the contact', {}, { lid: wid('9@lid') }, undefined],
    ['the number of the ID', {}, {}, { getPhoneNumber: ({ _serialized }: any) => (_serialized === '9@lid' ? wid('5@c.us') : null) }],
    ['the ID of the number', {}, {}, { getCurrentLid: ({ _serialized }: any) => (_serialized === '5@c.us' ? wid('9@lid') : null) }],
  ])('is one contact in any order if WhatsApp knows %s', async (_name, hidden, number, known) => {
    cache = known;
    const all = [contact('9@lid', hidden), contact('5@c.us', number), contact('8@lid')];
    for (const [active, kept, other] of [[[], '5@c.us', '9@lid'], [['9@lid'], '9@lid', '5@c.us'], [['5@c.us'], '5@c.us', '9@lid']] as const) {
      chats = [...active];
      for (contacts of [all, [...all].reverse()]) expect(await reported()).toEqual({ [kept]: [other], '8@lid': [] });
    }
  });

  it('stays two contacts as long as both have a chat', async () => {
    contacts = [contact('9@lid', { phoneNumber: wid('5@c.us') }), contact('5@c.us')];
    chats = ['9@lid', '5@c.us'];
    expect(await reported()).toEqual({ '9@lid': [], '5@c.us': [] });
  });

  it('has no duplicate if WhatsApp reports only one of the IDs', async () => {
    contacts = [contact('9@lid', { phoneNumber: wid('5@c.us') })];
    expect(await reported()).toEqual({ '9@lid': [] });
  });

  it.each([
    ['two hidden IDs have the same number', [contact('8@lid', { phoneNumber: wid('5@c.us') })], undefined],
    ['the number has another hidden ID now', [], { getCurrentLid: () => wid('8@lid') }],
    ['the hidden ID has another number now', [], { getPhoneNumber: () => wid('6@c.us') }],
  ])('is not assumed if %s', async (_name, more, known) => {
    cache = known;
    contacts = [contact('9@lid', { phoneNumber: wid('5@c.us') }), contact('5@c.us'), ...more];
    expect(await reported()).toEqual(Object.fromEntries(contacts.map(({ id }) => [id._serialized, []])));
  });

  it('is blocked under both IDs, also if only WhatsApp knows that they belong together', async () => {
    cache = { getPhoneNumber: ({ _serialized }: any) => (_serialized === '9@lid' ? wid('5@c.us') : null) };
    contacts = [contact('9@lid'), contact('8@lid')];
    blocklist = ['5@c.us'];
    expect((await service.getBlockedContacts()).ids).toEqual(['5@c.us', '9@lid']);
    expect((await service.getContact('9@lid')).isContactBlocked).toBe(true);
  });

  it('is not assumed for two IDs of the same kind', async () => {
    contacts = [contact('8@lid', { phoneNumber: wid('9@lid') }), contact('9@lid'), contact('5@c.us', { lid: wid('6@c.us') }), contact('6@c.us')];
    expect(await reported()).toEqual({ '8@lid': [], '9@lid': [], '5@c.us': [], '6@c.us': [] });
  });

  it('is blocked over every link, also if it is not clear which IDs belong together', async () => {
    contacts = [contact('8@lid', { phoneNumber: wid('5@c.us') }), contact('9@lid', { phoneNumber: wid('5@c.us') }), contact('5@c.us'), contact('7@lid', { phoneNumber: wid('6@c.us') })];
    for (const id of ['5@c.us', '8@lid', '9@lid']) {
      blocklist = [id];
      expect((await service.getBlockedContacts()).ids.sort()).toEqual(['5@c.us', '8@lid', '9@lid']);
      for (const { id: other } of contacts) expect((await service.getContact(other._serialized)).isContactBlocked).toBe(other._serialized !== '7@lid');
      expect((await service.getAllContacts()).filter((item: any) => item.isContactBlocked)).toHaveLength(3);
    }
  });

  it('is blocked if the contact itself says so, also before the block list is loaded', async () => {
    contacts = [contact('9@lid', { isContactBlocked: true }), contact('8@lid')];
    blocklist = [];
    expect((await service.getAllContacts()).map((item: any) => item.isContactBlocked)).toEqual([true, undefined]);
  });

  it('is blocked under its other ID too if only the contact itself says so', async () => {
    contacts = [contact('9@lid', { isContactBlocked: true, phoneNumber: wid('5@c.us') }), contact('5@c.us'), contact('7@lid', { isContactBlocked: true }), contact('8@lid', { phoneNumber: wid('6@c.us') })];
    expect((await service.getBlockedContacts()).ids.filter((id: string) => id !== '0@c.us').sort()).toEqual(['5@c.us', '7@lid', '9@lid']);
    expect((await service.getContact('5@c.us')).isContactBlocked).toBe(true);
  });

  it('is blocked under both IDs if both are blocked and WhatsApp has no link', async () => {
    contacts = [contact('5@c.us'), contact('9@lid')];
    blocklist = ['5@c.us', '9@lid'];
    expect((await service.getAllContacts()).map((item: any) => item.isContactBlocked)).toEqual([true, true]);
    expect((await service.getBlockedContacts()).unsure).toEqual([]);
  });

  it('is not blocked because of another number that is shown for an ID with a number', async () => {
    contacts = [contact('5@c.us', { formattedPhone: '+6' }), contact('6@c.us')];
    blocklist = ['6@c.us'];
    expect((await service.getAllContacts()).map((item: any) => item.isContactBlocked)).toEqual([false, true]);
  });

  it('is blocked over links that lead on from each other', async () => {
    cache = { getPhoneNumber: ({ _serialized }: any) => (['8@lid', '9@lid'].includes(_serialized) ? wid('5@c.us') : null) };
    contacts = [contact('8@lid'), contact('9@lid'), contact('7@lid')];
    blocklist = ['8@lid'];
    expect((await service.getBlockedContacts()).ids.sort()).toEqual(['5@c.us', '8@lid', '9@lid']);
  });

  it('is found by the blocked ID that WhatsApp does not report as a contact', async () => {
    cache = { getCurrentLid: ({ _serialized }: any) => (_serialized === '5@c.us' ? wid('9@lid') : null) };
    contacts = [contact('9@lid')];
    blocklist = ['5@c.us'];
    expect((await service.getContact('9@lid')).isContactBlocked).toBe(true);
  });

  it.each([
    ['5@c.us', '+65 (81) 23-45.67'],
    ['9@lid', '+65 (81) 23-45.67'],
    ['5@c.us', '\u202a+65\u00a08123\u20114567\u202c'],
    ['5@c.us', '\u2066+65 8123\u20134567\u2069'],
  ])('is blocked as %s without the cache if the number is shown in full as "%s", but is not joined', async (blockedId, formattedPhone) => {
    contacts = [contact('9@lid', { formattedPhone }), contact('6581234567@c.us', { formattedPhone: '+65 8123 4567' }), contact('8@lid'), contact('7@lid', { formattedPhone: 'Unknown user' })];
    blocklist = [blockedId.replace('5@c.us', '6581234567@c.us')];
    const answer = await service.getBlockedContacts();
    expect([answer.ids.sort(), answer.unsure]).toEqual([['6581234567@c.us', '9@lid'], []]);
    expect(Object.values(await reported())).toEqual([[], [], [], []]);
  });

  it('is not blocked because of a shown number if WhatsApp links another one', async () => {
    contacts = [contact('9@lid', { formattedPhone: '+5', phoneNumber: wid('6@c.us') })];
    blocklist = ['5@c.us'];
    expect((await service.getContact('9@lid')).isContactBlocked).toBe(false);
  });

  describe('is neither blocked nor not blocked', () => {
    const failing = { getPhoneNumber: () => { throw new Error('Not ready'); } };
    it.each([
      ['as long as WhatsApp cannot be asked for the number', undefined, '5@c.us', undefined],
      ['if the question fails', failing, '5@c.us', undefined],
      ['but not blocked if WhatsApp has answered', { getPhoneNumber: () => null }, '5@c.us', false],
      ['but not blocked if only IDs without a number are blocked', undefined, '8@lid', false],
    ])('%s', async (_name, known, blockedId, expected) => {
      cache = known;
      contacts = [contact('9@lid')];
      blocklist = [blockedId];
      expect((await service.getContact('9@lid')).isContactBlocked).toBe(expected);
      expect((await service.getAllContacts())[0].isContactBlocked).toBe(expected);
      expect((await service.getBlockedContacts()).unsure).toEqual(expected === undefined ? ['9@lid'] : []);
    });

    it('the other way round for a contact with the number', async () => {
      contacts = [contact('5@c.us')];
      blocklist = ['9@lid'];
      expect((await service.getContact('5@c.us')).isContactBlocked).toBeUndefined();
      blocklist = ['6@c.us'];
      expect((await service.getContact('5@c.us')).isContactBlocked).toBe(false);
    });
  });

  it('is reported although WhatsApp fails to answer', async () => {
    cache = { getPhoneNumber: () => { throw new Error('Not ready'); } };
    contacts = [contact('9@lid', { phoneNumber: wid('5@c.us') }), contact('5@c.us')];
    expect(await reported()).toEqual({ '5@c.us': ['9@lid'] });
  });
});
