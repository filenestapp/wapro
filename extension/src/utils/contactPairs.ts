import { getRecipientSafetyFlags } from '../pages/BulkMessage/utils/recipientSafety';
import type { DbContact, WAContact } from '../types/whatsapp';
import { getCurrentDatabase } from './database';

type AnyContact = Pick<DbContact, 'id'> & Partial<DbContact>;

const isFilled = (value: unknown) => (Array.isArray(value) ? value.length > 0 : !!value);

/** The IDs of the last list of WhatsApp that was saved, and the database that it is about. */
let reported: { database?: string; ids: Set<string> } | undefined;
export const noteReported = (ids: string[]): void => { reported = { database: getCurrentDatabase()?.name, ids: new Set(ids) }; };

/**
 * A number can get a new owner: WhatsApp then reports it by itself, and not any more the contact that lists it. An ID
 * without a number says nothing, WhatsApp may only not know its number yet.
 */
export const isOldLink = (id: string, other: string, now?: Set<string>): boolean => !!now?.has(other) && other.endsWith('@c.us') && !now.has(id);

/** A person has one ID with the phone number and one without it. */
export const areTwoKinds = (a: string, b: string) => [a, b].map(id => id.split('@')[1]).sort().join() === 'c.us,lid';

/**
 * WhatsApp reports one contact of a person, with the other ID as its duplicate. Both can be saved: they are joined later,
 * or never if there are too many. Returns the other contact's ID for both, only where one ID clearly belongs to one other.
 * Until WhatsApp has reported its contacts, a saved pair counts, so that nobody gets a message twice.
 */
export function savedPairs(contacts: AnyContact[]): { otherOf: Map<string, string>; duplicates: Set<string> } {
  const infos = new Map(contacts.map(({ id, contactInfo }) => [id, contactInfo]));
  // The first is the one that WhatsApp reported. Each can list the other, if the chat was moved to the other ID.
  const pairs = new Map<string, [string, string]>();
  const count = new Map<string, number>();
  const now = reported && reported.database === getCurrentDatabase()?.name ? reported.ids : undefined;
  for (const { id, contactInfo } of contacts) {
    for (const other of contactInfo?.duplicateIds ?? []) {
      if (isOldLink(id, other, now)) continue;
      const key = [id, other].sort().join();
      if (!pairs.has(key)) for (const each of [id, other]) count.set(each, (count.get(each) ?? 0) + 1);
      if (!pairs.has(key) || (contactInfo?.hasChat && !infos.get(other)?.hasChat)) pairs.set(key, [id, other]);
    }
  }
  const sure = [...pairs.values()].filter(([id, other]) =>
    infos.has(other) && areTwoKinds(id, other) && count.get(id) === 1 && count.get(other) === 1);
  return {
    otherOf: new Map(sure.flatMap(([id, other]) => [[id, other], [other, id]])),
    duplicates: new Set(sure.map(([, other]) => other)),
  };
}

/**
 * The contacts with each person once, so that nobody gets a message twice. `all`: where the pairs are looked up.
 * `chosen`: IDs that are selected already. A person with one of them is listed with that one, also if a filter leaves it out.
 */
export function onePerPerson<T extends AnyContact>(contacts: T[], all: T[] = contacts, chosen: Iterable<string> = []): T[] {
  const { otherOf, duplicates } = savedPairs(all);
  if (!duplicates.size) return contacts;
  const ids = new Set(contacts.map(({ id }) => id));
  const selected = new Set(chosen);
  const byId = new Map(all.map(contact => [contact.id, contact]));
  const listed = new Map<string, T>();
  for (const contact of contacts) {
    const other = otherOf.get(contact.id);
    if (other && selected.has(other) && !selected.has(contact.id)) listed.set(other, byId.get(other)!);
    else if (!other || selected.has(contact.id) || !duplicates.has(contact.id) || !ids.has(other)) listed.set(contact.id, contact);
  }
  return [...listed.values()];
}

/** The other saved contact of the same person. */
export function otherContact<T extends AnyContact>(id: string, all: T[]): T | undefined {
  const other = savedPairs(all).otherOf.get(id);
  return other ? all.find(contact => contact.id === other) : undefined;
}

/** Who gets no message: the contacts that are blocked or marked as spam, also under the person's other ID. With the contact that is. */
export function refusedContacts<T extends AnyContact>(all: T[]): Map<string, T> {
  const { otherOf } = savedPairs(all);
  const refused = new Map(all.filter(contact => getRecipientSafetyFlags(contact).isHardBlocked).map(contact => [contact.id, contact]));
  for (const [id, contact] of [...refused]) {
    const other = otherOf.get(id);
    if (other && !refused.has(other)) refused.set(other, contact);
  }
  return refused;
}

const NAMES = ['verifiedName', 'name', 'pushname', 'shortName', 'notifyName'] as const;
/** A number is not a name. */
const hasName = (info?: Partial<WAContact>) => NAMES.some(field => /[^\d\s()+.-]/.test(info?.[field] ?? ''));

/** A copy of the contact for writing a message, with what only the person's other contact has: the name, the number, the email and the like. */
export function withDetailsOf<T extends AnyContact>(contact: T, other?: AnyContact): T {
  if (!other || !contact) return contact;
  const { contactInfo: info, customData } = contact;
  const names = !hasName(info) && hasName(other.contactInfo) ? Object.fromEntries(NAMES.map(field => [field, other.contactInfo?.[field]])) : {};
  // Without a known number, the ID of the kind that has none is saved as the number.
  const phone = contact.id.endsWith('@lid') && (!info?.phone || info.phone === contact.id.split('@')[0])
    ? { phone: other.contactInfo?.phone, formattedPhone: other.contactInfo?.formattedPhone } : {};
  const missing = Object.entries(other.customData ?? {}).filter(([field, value]) => isFilled(value) && !isFilled((customData as any)?.[field]));
  return { ...contact, contactInfo: { ...info, ...names, ...phone }, customData: { ...customData, ...Object.fromEntries(missing) } };
}
