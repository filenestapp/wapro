/**
 * What this panel may do at the moment. authService and the start set it, everybody else only reads it.
 * This file imports nothing, so every service can use it.
 */

/**
 * Why the panel shows one page instead of its content. The first four are answers of the server. The others are about an
 * account that does not work with the open database. `CONNECTING`: the server has not connected it to the number yet.
 * `SWITCHING`: it has, and the panel is loaded again. `CHANGED_ELSEWHERE`: only the person can load it again.
 * `NOT_SAVED`: the browser could not save the sign-in, so loading the panel again would not find it.
 */
export type CoverReason = 'SEAT_LIMIT_REACHED' | 'SEAT_DISABLED' | 'WHATSAPP_MISMATCH' | 'WORKSPACE_INACTIVE'
  | 'CONNECTING' | 'SWITCHING' | 'CHANGED_ELSEWHERE' | 'NOT_SAVED';

/** How far a signed-in account is with the open number. `asked`: the person has to answer the question about a seat. */
export type Connection = 'none' | 'connecting' | 'waiting' | 'asked' | 'connected';

/** Sent after `getCover()` or `getConnection()` has changed. */
export const ACCESS_EVENT = 'panel:access-changed';

let cover: CoverReason | null = null;
let connection: Connection = 'none';

function announce(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ACCESS_EVENT));
}

export const getCover = (): CoverReason | null => cover;

export function setCover(reason: CoverReason | null): void {
  if (cover === reason) return;
  cover = reason;
  announce();
}

export const getConnection = (): Connection => connection;

export function setConnection(next: Connection): void {
  if (connection === next) return;
  connection = next;
  announce();
}

/** The account is connected, but not with the open database. The panel is loaded again, or waits for the person. */
export const isLeaving = (): boolean => cover === 'SWITCHING' || cover === 'CHANGED_ELSEWHERE' || cover === 'NOT_SAVED';

/** Requests, events and sync. Without an account they work as far as the server allows it. */
export const mayUseCloud = (): boolean => !cover && (connection === 'none' || connection === 'connected');

/** Everything that works on this device: what runs by schedule, automatic replies and answers to the WhatsApp page. */
export const mayWorkLocally = (): boolean => !cover;

/** What runs by schedule waits until the server has answered whether the account is connected to the number. */
export const isUndecided = (): boolean => connection !== 'none' && connection !== 'connected';

/** Starts a timer that does nothing while its kind of work is not allowed. Every timer of a service starts here. */
export function startTimer(kind: 'cloud' | 'local', run: () => unknown, everyMs: number): ReturnType<typeof setInterval> {
  return setInterval(() => {
    if (kind === 'cloud' ? mayUseCloud() : mayWorkLocally()) run();
  }, everyMs);
}
