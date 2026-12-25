const NOTICE_KEYS: Record<string, string> = {
  SEAT_DISABLED: 'authSeatDisabled',
  WHATSAPP_MISMATCH: 'authWhatsAppMismatch',
};

/** Whether a text explains such a refusal. It is over once the person tries again. */
export const isSeatRefusalKey = (key?: string): boolean => Object.values(NOTICE_KEYS).includes(key ?? '');

/** The text for a bind that was refused because this account cannot use the open WhatsApp number (contract §4.1 item 4). */
export const seatRefusalKey = (error: unknown): string | undefined =>
  NOTICE_KEYS[String((error as { code?: unknown } | null)?.code)];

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
