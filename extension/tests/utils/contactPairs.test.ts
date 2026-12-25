import { expect, it } from 'vitest';
import { onePerPerson, refusedContacts, withDetailsOf } from '../../src/utils/contactPairs';

const contact = (id: string, ...duplicateIds: string[]) => ({ id, contactInfo: { id, duplicateIds } }) as any;
const kept = (...contacts: any[]) => onePerPerson(contacts).map(({ id }) => id);

it('keeps the contact that WhatsApp uses for a person', () => {
  expect(kept(contact('1@c.us'), contact('2@lid', '1@c.us'), contact('3@lid'))).toEqual(['2@lid', '3@lid']);
  expect(kept(contact('2@lid', '1@c.us'))).toEqual(['2@lid']);
});

it('keeps both if it is not clear that they are one person', () => {
  const unclear = [
    [contact('1@c.us'), contact('2@lid', '1@c.us'), contact('3@lid', '1@c.us')], // two people list one ID
    [contact('1@c.us'), contact('3@c.us'), contact('2@lid', '1@c.us', '3@c.us')], // one lists two
    [contact('1@c.us'), contact('2@c.us', '1@c.us')], // two phone numbers
  ];
  for (const contacts of unclear) expect(kept(...contacts)).toEqual(contacts.map(({ id }) => id));
});

it('keeps the one with the chat if each lists the other', () => {
  const withChat = { id: '2@lid', contactInfo: { id: '2@lid', hasChat: true, duplicateIds: ['1@c.us'] } };
  expect(kept(contact('1@c.us', '2@lid'), withChat)).toEqual(['2@lid']);
  expect(kept(withChat, contact('1@c.us', '2@lid'))).toEqual(['2@lid']);
  expect(kept(contact('1@c.us', '2@lid'), contact('2@lid', '1@c.us'))).toHaveLength(1);
});

it('leaves out the second one only if the first is in the list too', () => {
  const [first, second] = [contact('2@lid', '1@c.us'), contact('1@c.us')];
  expect(onePerPerson([second], [first, second])).toEqual([second]);
});

it('lists a person who is selected already with the selected ID, also if a filter has found only the other one', () => {
  const [first, second] = [contact('2@lid', '1@c.us'), contact('1@c.us')];
  const all = [first, second, contact('3@lid')];
  expect(onePerPerson(all, all, ['1@c.us']).map(({ id }) => id)).toEqual(['1@c.us', '3@lid']);
  expect(onePerPerson([first], all, ['1@c.us'])).toEqual([second]);
  expect(onePerPerson([second], all, ['2@lid'])).toEqual([first]);
});

it('refuses a person if one of the two IDs is blocked or spam', () => {
  const blocked = { id: '1@c.us', contactInfo: { id: '1@c.us', isContactBlocked: true } } as any;
  const spam = { id: '4@lid', contactInfo: { id: '4@lid', spam: true, duplicateIds: ['3@c.us'] } } as any;
  const refused = refusedContacts([contact('2@lid', '1@c.us'), blocked, contact('3@c.us'), spam, contact('5@lid')]);
  expect([...refused.keys()].sort()).toEqual(['1@c.us', '2@lid', '3@c.us', '4@lid']);
  expect(refused.get('2@lid')).toBe(blocked);
});

it('takes the name, the number and the email from the other ID only where they are missing', () => {
  const lid = { id: '99@lid', contactInfo: { name: '', phone: '99', formattedPhone: '' }, customData: { email: '', notes: 'Here' } } as any;
  const other = { id: '1555@c.us', contactInfo: { pushname: 'Ann', phone: '1555', formattedPhone: '+1 555' }, customData: { email: 'ann@example.com', notes: 'There' } } as any;
  expect(withDetailsOf(lid, other)).toMatchObject({ id: '99@lid', contactInfo: { pushname: 'Ann', phone: '1555', formattedPhone: '+1 555' }, customData: { email: 'ann@example.com', notes: 'Here' } });
  expect(lid.contactInfo.phone).toBe('99');
  const known = { ...lid, contactInfo: { name: 'Bea', phone: '1666', formattedPhone: '+1 666' } };
  expect(withDetailsOf(known, other).contactInfo).toEqual(known.contactInfo);
  expect(withDetailsOf(known)).toBe(known);
});
