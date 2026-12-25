const NOTICE_KEYS: Record<string, string> = {
  SEAT_DISABLED: 'authSeatDisabled',
  WHATSAPP_MISMATCH: 'authWhatsAppMismatch',
};

/** Whether a text tells why the former sign-in ended. It is over once the person tries again. */
export const isRefusalKey = (key?: string): boolean => [...Object.values(NOTICE_KEYS), 'authSignInAgain', 'authNoFreeSeat', 'authSeatsFull'].includes(key ?? '');

/** The text for a bind that was refused because this account cannot use the open WhatsApp number (contract §4.1 item 4). */
export const seatRefusalKey = (error: unknown): string | undefined =>
  NOTICE_KEYS[String((error as { code?: unknown } | null)?.code)];

// A missing response (including a browser abort) is not a credential rejection.
export function isTemporaryBindFailure(error: unknown): boolean {
  const failure = error as { status?: number; code?: string | number } | null;
  if (failure?.code === 'SEAT_LIMIT_REACHED' || failure?.code === 'EMAIL_VERIFICATION_REQUIRED') return false;
  const status = failure?.status ?? Number(failure?.code);
  // Only a definitive client rejection should enter the existing denial path.
  return !(status >= 400 && status < 500) || status === 408 || status === 429;
}

/** Opens the sign-in form with the reason why it is needed. */
export const openSignIn = (noticeKey: string, noticeParams?: Record<string, string>): void => {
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
