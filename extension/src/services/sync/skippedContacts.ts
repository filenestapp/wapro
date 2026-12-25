import { getCurrentDatabase } from '../../utils/database';
import type { WAContact } from '../../types/whatsapp';

/**
 * What WhatsApp reported about contacts that the cloud did not get, because a change of them still waited or the cloud had
 * a newer one. The sync then takes over what the cloud has, with the former name. Only in memory: after a start the contacts are
 * read again anyway. By account and WhatsApp number.
 */
const skipped = new Map<string, Map<string, WAContact>>();
const keyOf = (account: string) => `${account}|${getCurrentDatabase()?.name}`;

export function noteSkipped(account: string, contact: WAContact): void {
  const key = keyOf(account);
  if (!skipped.has(key)) skipped.set(key, new Map());
  skipped.get(key)!.set(contact.id, contact);
}

export const skippedOf = (account: string): WAContact[] => [...skipped.get(keyOf(account))?.values() ?? []];

/** WhatsApp has reported the contacts again: the older name must not replace the one that is saved now. */
export function updateSkipped(account: string, contacts: WAContact[]): void {
  const noted = skipped.get(keyOf(account));
  if (noted?.size) for (const contact of contacts) if (noted.has(contact.id)) noted.set(contact.id, contact);
}

/** The cloud has it. Not if it was noted again meanwhile. */
export function forgetSkipped(account: string, contact: WAContact): void {
  const noted = skipped.get(keyOf(account));
  if (noted?.get(contact.id) === contact) noted.delete(contact.id);
}
