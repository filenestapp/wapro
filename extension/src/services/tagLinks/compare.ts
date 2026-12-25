import type { DbContact } from '../../types/whatsapp';

/** All sets hold contact IDs. */
export interface Sides {
  /** Has the tag here. */
  tagged: Set<string>;
  /** Has the label in WhatsApp. */
  labelled: Set<string>;
  /** Had both after the last comparison. */
  members: Set<string>;
  /** Has a chat. WhatsApp cannot label anybody else. */
  withChat: Set<string>;
}

export interface Changes {
  label: string[];
  unlabel: string[];
  tag: string[];
  untag: string[];
  /** The members until the changes are made. */
  members: Set<string>;
}

/**
 * What to change so that a tag and its label have the same people. Whoever differs from the last comparison was changed
 * on that side, so that side wins. Before the first one there are no members, so everybody on one side is added to the
 * other.
 */
export function compare({ tagged, labelled, members, withChat }: Sides): Changes {
  const changes: Changes = { label: [], unlabel: [], tag: [], untag: [], members: new Set() };
  for (const id of new Set([...tagged, ...labelled, ...members])) {
    const isTagged = tagged.has(id);
    const isLabelled = labelled.has(id);
    const wasMember = members.has(id);
    if (isTagged && isLabelled) {
      changes.members.add(id);
    } else if (isTagged) {
      // Without a chat nobody took the label away: it went with the chat.
      if (!withChat.has(id)) continue;
      changes[wasMember ? 'untag' : 'label'].push(id);
      if (wasMember) changes.members.add(id);
    } else if (isLabelled) {
      changes[wasMember ? 'unlabel' : 'tag'].push(id);
      if (wasMember) changes.members.add(id);
    }
  }
  return changes;
}

/**
 * A chat belongs to the contact with exactly the same ID, or to the one with the only other ID that WhatsApp itself links
 * with it. If both IDs have a contact of their own, they stay two.
 */
export function contactsByChat(contacts: DbContact[], linked: Record<string, string> = {}): Map<string, string> {
  const contactOf = new Map(contacts.map(({ id }) => [id, id]));
  const others = Object.entries(linked).filter(([id, other]) => !contactOf.has(id) && contactOf.has(other));
  others.forEach(([id, other]) => contactOf.set(id, other));
  return contactOf;
}

/** Groups and channels have labels too, but no contact. */
export const isPerson = (chat: string): boolean => /@(c\.us|lid)$/.test(chat);

/** Two names that look the same are the same. */
export const sameName = (a: string, b: string): boolean => a.trim().normalize('NFC') === b.trim().normalize('NFC');

/** Many people lose the tag at once. That can be a mistake in WhatsApp, so the person decides. */
export const isMassRemoval = (removed: number, members: number, isLabelEmpty: boolean): boolean =>
  (removed > 5 && removed > members / 3) || (isLabelEmpty && removed >= 3);
