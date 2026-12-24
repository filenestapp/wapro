const NOTICE_KEYS: Record<string, string> = {
  SEAT_DISABLED: 'authSeatDisabled',
  WHATSAPP_MISMATCH: 'authWhatsAppMismatch',
};

/** Whether a text explains such a refusal. It is over once the person tries again. */
export const isSeatRefusalKey = (key?: string): boolean => Object.values(NOTICE_KEYS).includes(key ?? '');

/** The text for a bind that was refused because this account cannot use the open WhatsApp number (contract §4.1 item 4). */
export const seatRefusalKey = (error: unknown): string | undefined =>
  NOTICE_KEYS[String((error as { code?: unknown } | null)?.code)];
