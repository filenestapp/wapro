import type { ExtensionPermissionSet } from '../../config/extensionPermissions';

/**
 * The saved sign-ins, one per WhatsApp number, each written in one piece.
 *
 * `wapro_session:<number>` is a sign-in that the server has connected to the number.
 * `wapro_signin:<number>` is a new one that is not connected yet. It replaces the other one only then,
 * so a sign-in that is refused can be given up.
 */
export interface StoredSession {
  token: string;
  refreshToken?: string;
  user: { id: number };
  tenant?: { id: number };
  expiresAt: number;
  permissions?: ExtensionPermissionSet;
}

/** The ID tells a sign-in from a later one with the same number. */
export type StoredSignIn = StoredSession & { id: string };

export const sessionKey = (number: string) => `wapro_session:${number}`;
export const signInKey = (number: string) => `wapro_signin:${number}`;

/** Sent when another tab has ended or connected the new sign-in that this page also uses. */
export const SIGN_IN_LOST_EVENT = 'auth:sign-in-lost';

/** Sent when another tab has connected another account, so this page cannot go on. */
export const ACCOUNT_REPLACED_EVENT = 'auth:account-replaced';

/** Sent once the panel knows its WhatsApp number. */
export const NUMBER_KNOWN_EVENT = 'auth:number-known';

let openNumber: string | null = null;

/** The WhatsApp number of this panel, for example "6580001111@c.us", or null before it is known. */
export const getOpenNumber = (): string | null => openNumber;

export function setOpenNumber(number: string | null): void {
  if (number === openNumber) return;
  openNumber = number;
  window.dispatchEvent(new Event(NUMBER_KNOWN_EVENT));
}

function read<T extends StoredSession>(key: string): T | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value?.token && value.user?.id ? value : null;
  } catch {
    return null;
  }
}

export const readSession = (number: string) => read<StoredSession>(sessionKey(number));
export const readSignIn = (number: string) => read<StoredSignIn>(signInKey(number));

export function remove(key: string): void {
  try { localStorage.removeItem(key); } catch { /* Storage unavailable. */ }
}

/**
 * Returns whether it was saved. A failed write leaves nothing, so that an old role cannot come back. Other tabs are
 * signed out by that on purpose: what they have may be over as well, and this tab could not tell them.
 */
export function write(key: string, value: StoredSession | StoredSignIn): boolean {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    remove(key);
    return false;
  }
}

export const sameAccount = (a: Pick<StoredSession, 'user' | 'tenant'>, b: Pick<StoredSession, 'user' | 'tenant'>): boolean =>
  a.user?.id === b.user?.id && a.tenant?.id === b.tenant?.id;

/** The account that is saved for the number of this panel. */
export const savedAccount = (): StoredSession | null =>
  openNumber ? readSignIn(openNumber) ?? readSession(openNumber) : null;
