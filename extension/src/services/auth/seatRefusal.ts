import type { CoverReason } from '../access';

const REFUSALS: Record<string, { status: number; reason: CoverReason }> = {
  SEAT_LIMIT_REACHED: { status: 402, reason: 'SEAT_LIMIT_REACHED' },
  SEAT_DISABLED: { status: 403, reason: 'SEAT_DISABLED' },
  WHATSAPP_MISMATCH: { status: 409, reason: 'WHATSAPP_MISMATCH' },
  // An inactive workspace has no name of its own.
  403: { status: 403, reason: 'WORKSPACE_INACTIVE' },
};

/**
 * What a failed bind means (contract §4.1 item 4). `ended`: the sign-in is over. `asked`: the person has to answer
 * first. A reason: this account cannot be used with the number now. Everything else may be an error of the server or of
 * the network, so it is `temporary` and tried again. Only the HTTP status counts, not a number in the body.
 */
export function bindResult(error: unknown): 'ended' | 'asked' | 'temporary' | CoverReason {
  const { status, code, withoutCode } = (error ?? {}) as { status?: number; code?: string | number; withoutCode?: boolean };
  if (status === 401) return 'ended';
  if (code === 'SEAT_CONFIRMATION_REQUIRED') return 'asked';
  // Not every 403 comes from the server itself.
  const refusal = withoutCode ? undefined : REFUSALS[String(code)];
  return refusal && refusal.status === status ? refusal.reason : 'temporary';
}

/** Opens the sign-in form, with the reason if it is needed. */
export const openSignIn = (noticeKey?: string, noticeParams?: Record<string, string>): void => {
  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode: 'login', noticeKey, ...(noticeParams && { noticeParams }) } }));
};

export interface SeatQuestion {
  /** The number that would take the seat, as WhatsApp names it. */
  externalId: string;
  phone: string;
  seatsUsed?: number;
  seatLimit?: number;
}

/** What to ask the person when a bind would take one more free seat (contract §4.1 item 4). Nothing was bound. */
export function seatQuestion(error: unknown, user: { id: string; phone?: string }): SeatQuestion | undefined {
  const { code, data } = (error ?? {}) as { code?: unknown; data?: { seatsUsed?: number; seatLimit?: number } };
  if (code !== 'SEAT_CONFIRMATION_REQUIRED') return undefined;
  return { externalId: user.id, phone: user.phone || user.id.split('@')[0], seatsUsed: data?.seatsUsed, seatLimit: data?.seatLimit };
}

/** Opens the question for a session that is signed in already. */
export const askForSeat = (question: SeatQuestion): void => {
  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode: 'login', seatQuestion: question } }));
};
