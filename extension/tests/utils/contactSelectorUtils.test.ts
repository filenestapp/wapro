import { describe, expect, it } from 'vitest';
import {
  getContactDisplayName,
  getContactPhone,
  isGroupContact,
  isPersonalContact,
  matchesContactSelectorQuery,
} from '../../src/utils/contactSelectorUtils';

describe('contactSelectorUtils', () => {
  const scootContact = {
    id: '6596557982@c.us',
    contactInfo: {
      id: '6596557982@c.us',
      displayName: 'Scoot',
      formattedPhone: '+65 9655 7982',
      phone: '6596557982',
      server: 'c.us',
      serverName: 'Personal',
    },
    customData: {},
  };

  it('matches contacts by displayName', () => {
    expect(matchesContactSelectorQuery(scootContact, 'Scoot')).toBe(true);
    expect(matchesContactSelectorQuery(scootContact, 'sco')).toBe(true);
  });

  it('matches formatted phone numbers by normalized digits', () => {
    expect(matchesContactSelectorQuery(scootContact, '9655 7982')).toBe(true);
    expect(matchesContactSelectorQuery(scootContact, '+65 9655-7982')).toBe(true);
    expect(matchesContactSelectorQuery(scootContact, '6596557982')).toBe(true);
  });

  it('classifies personal contacts the same way as Contacts page server groups', () => {
    expect(isPersonalContact(scootContact)).toBe(true);
    expect(isPersonalContact({ ...scootContact, id: '0@c.us' })).toBe(false);
    expect(isPersonalContact({ id: '263019636490321@lid', contactInfo: { server: 'lid', serverName: 'Personal' } })).toBe(true);
  });

  it('classifies groups from contactInfo or chat id', () => {
    expect(isGroupContact({ id: '120363111@g.us', contactInfo: {} })).toBe(true);
    expect(isGroupContact({ id: 'abc@c.us', contactInfo: { isGroup: true } })).toBe(true);
    expect(isPersonalContact({ id: '120363111@g.us', contactInfo: { serverName: 'Groups' } })).toBe(false);
  });

  it('returns robust display and phone fallbacks', () => {
    expect(getContactDisplayName(scootContact)).toBe('Scoot');
    expect(getContactPhone({ id: '6596557982@c.us', contactInfo: { formattedPhone: '+65 9655 7982' } })).toBe('6596557982');
  });
});
