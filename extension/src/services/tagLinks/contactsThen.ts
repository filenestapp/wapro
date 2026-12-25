import type { DbContact } from '../../types/whatsapp';
import { BEING_SENT } from '../sync/deletedHere';

/**
 * How the contacts were at the last comparison of this device. An edit of a person raises the version by one, here and in the
 * cloud, and a contact that is deleted and saved again gets another `created` here or two versions more.
 * `unsent`: the edit of this device that still had to reach the cloud, as `waitingSince` names it. The cloud can count
 * several edits of this device as one and is then behind, so its version does not show what others did.
 */
export interface ContactsThen {
  /** Another one after every change, so that a tag that was left out of a comparison does not rely on it. */
  id: string;
  contacts: Record<string, { version: number; created: number; tags?: string[]; unsent?: string }>;
}

/** Keeps those who are gone, because they can be saved again. */
export function noteContacts(contacts: DbContact[], then: ContactsThen | null, unsentOf: (id: string) => string | undefined): ContactsThen {
  const now = { ...then?.contacts };
  for (const { id, version, createdAt, customData } of contacts) {
    const tags = customData?.customTags ?? [];
    const unsent = unsentOf(id);
    now[id] = {
      version: version ?? 1, created: createdAt ? new Date(createdAt).getTime() : 0, ...(tags.length > 0 && { tags }), ...(unsent && { unsent }),
    };
  }
  const isSame = then && JSON.stringify(then.contacts) === JSON.stringify(now);
  return { id: isSame ? then.id : crypto.randomUUID(), contacts: now };
}

/** What a comparison itself has changed is no news at the next one. */
export function noteEdit({ contacts }: ContactsThen, id: string, tags: string[] = []): void {
  const former = contacts[id];
  if (former) contacts[id] = { version: former.version + 1, created: former.created, ...(tags.length > 0 && { tags }) };
}

/** Nobody has ever edited it, and it was not deleted and saved again, also not with the `other` ID of the same person. */
export function isUnedited(id: string, then: ContactsThen | null, now: ContactsThen, other?: string): boolean {
  const [former, present] = [then?.contacts[id], now.contacts[id]];
  return present?.version === 1 && (!former || former.created === present.created) && !(other && then?.contacts[other]);
}

/** It was not deleted and saved again in between. */
export function isSameContact(id: string, then: ContactsThen | null, now: ContactsThen): boolean {
  const [former, present] = [then?.contacts[id], now.contacts[id]];
  if (!former || !present) return false;
  // As long as the same edit waits, the cloud does not replace the contact, so a higher version is an edit of this device.
  if (former.unsent && (former.unsent !== present.unsent || former.unsent === BEING_SENT)) return false;
  return former.created === present.created && present.version >= former.version && present.version <= former.version + 1;
}

/**
 * Whether it surely has not had the tag since. It has no tag now, so with one edit in between nobody can have given it and
 * taken it off again.
 */
export function neverHadTag(id: string, tag: string, then: ContactsThen | null, now: ContactsThen): boolean {
  return isSameContact(id, then, now) && !then!.contacts[id].tags?.includes(tag);
}
