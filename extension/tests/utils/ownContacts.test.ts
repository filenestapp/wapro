import { describe, expect, it } from 'vitest';
import { DefaultCustomData } from '../../src/utils/functions';
import { isForEverybody, isOwnContact, isOwnRecipient } from '../../src/utils/ownContacts';

const contact = (contactInfo: object = {}, customData: object = {}, id = '1001@lid'): any =>
  ({ id, contactInfo: { id, isMyContact: false, hasChat: false, labels: [], preview: null, ...contactInfo }, customData: { ...DefaultCustomData(), ...customData } });

describe('isOwnContact', () => {
  it.each([
    ['a member of a group that was only imported', contact()],
    ['one with a phone number', contact({ phone: '12025550100' }, {}, '12025550100@c.us')],
    ['one with a profile picture and a language', contact({}, { profilePicThumb: 'x', lastProfilePictureUpdate: 1, language: 'es' })],
    ['one without any data', { id: '1001@lid' } as any],
  ])('is not %s', (_, other) => {
    expect(isOwnContact(other)).toBe(false);
    expect(isOwnRecipient(other)).toBe(false);
  });

  it.each([
    ['saved', { isMyContact: true }], ['with a chat', { hasChat: true }], ['with a message in the preview', { preview: { id: 'm' } }],
    ['added by hand', { isManual: true }], ['the user', { isMe: true }], ['pinned', { pin: true }], ['with a label', { labels: ['1'] }],
  ])('is one that is %s', (_, info) => {
    expect(isOwnContact(contact(info))).toBe(true);
    expect(isOwnRecipient(contact(info))).toBe(true);
  });

  it.each([
    { customTags: ['A'] }, { notes: 'x' }, { email: 'a@example.com' }, { linkId: '7' }, { birthday: '2000-01-01' }, { ced: new Date() },
    { aiAssistantEnabled: true }, { lastMessage: { id: 'm' } }, { lastMessageTimestamp: 5 }, { lastSyncMessageId: 'm' },
    { lastSyncedMessageId: 'm' }, { lastSyncedCloudMessageId: 'm' }, { lastStatsMessageId: 'm' },
  ])('is one with %j', customData => {
    expect(isOwnContact(contact({}, customData))).toBe(true);
  });

  it('is a group', () => {
    expect(isOwnContact(contact({}, {}, 'team@g.us'))).toBe(true);
  });

  it.each([{ isContactBlocked: true }, { spam: true, hasChat: true }])('is listed, but gets no message with %j', info => {
    expect(isOwnContact(contact(info))).toBe(true);
    expect(isOwnRecipient(contact(info))).toBe(false);
  });
});

it('a flow that chose customers by a label of WhatsApp is not for everybody', () => {
  expect(isForEverybody({ selectedTags: [] })).toBe(true);
  expect(isForEverybody({ selectedLabels: ['1'] })).toBe(false);
  expect(isForEverybody({ selectedTags: [], wasByLabel: true })).toBe(false);
});
