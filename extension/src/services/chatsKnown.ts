import { getCurrentDatabase } from '../utils/database';

/**
 * Whether WhatsApp has reported all chats of the open number. Right after its start the list is empty or not complete.
 * Until then a customer can look like somebody without any contact.
 */

/** Sent after `areChatsKnown()` has changed. */
export const CHATS_KNOWN_EVENT = 'contacts:chats-known';

let knownFor: string | undefined;

const openDatabase = () => getCurrentDatabase()?.name;

export const areChatsKnown = (): boolean => knownFor !== undefined && knownFor === openDatabase();

export function setChatsKnown(isKnown: boolean): void {
  if (areChatsKnown() === isKnown) return;
  knownFor = isKnown ? openDatabase() : undefined;
  window.dispatchEvent(new Event(CHATS_KNOWN_EVENT));
}

/** Waits until the chats are known, but no longer than `ms`. Returns whether they are. */
export async function waitForChats(ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!areChatsKnown() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 1000));
  return areChatsKnown();
}
