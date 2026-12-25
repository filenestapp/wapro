import { getCurrentDatabase } from '../../utils/database';
import { currentAccount } from '../currentAccount';
import type { WAContact } from '../../types/whatsapp';

/**
 * What WhatsApp reported about contacts that the cloud did not get, because a change of them still waited or the cloud had
 * a newer one. The sync then takes over what the cloud has, with the former name. Only in memory: after a start the contacts are
 * read again anyway. By account and WhatsApp number.
 */
const skipped = new Map<string, Map<string, WAContact>>();
/** Taken when an import or a sync starts: the user can change the account or the number meanwhile. */
export const skippedKey = (): string => `${currentAccount()}|${getCurrentDatabase()?.name}`;

export function noteSkipped(key: string, contact: WAContact): void {
  if (!skipped.has(key)) skipped.set(key, new Map());
  skipped.get(key)!.set(contact.id, contact);
}

export const skippedOf = (key: string): WAContact[] => [...skipped.get(key)?.values() ?? []];

/** WhatsApp has reported the contacts again: the older name must not replace the one that is saved now. */
export function updateSkipped(key: string, contacts: WAContact[]): void {
  const noted = skipped.get(key);
  if (noted?.size) for (const contact of contacts) if (noted.has(contact.id)) noted.set(contact.id, contact);
}

/** The cloud has it. Not if it was noted again meanwhile. */
export function forgetSkipped(key: string, contact: WAContact): void {
  const noted = skipped.get(key);
  if (noted?.get(contact.id) === contact) noted.delete(contact.id);
}
