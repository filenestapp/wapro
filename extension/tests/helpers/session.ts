import { readSession, sessionKey, setOpenNumber, type StoredSession } from '../../src/services/auth/sessionStore';

/** Saves a connected sign-in for a WhatsApp number and opens the panel with that number. */
export function saveSession(session: Partial<StoredSession> & { user: any; tenant?: any }, number = '6580001111@c.us'): void {
  setOpenNumber(number);
  localStorage.setItem(sessionKey(number), JSON.stringify({ token: 'saved', expiresAt: 0, ...session }));
}

export const savedToken = (number: string) => readSession(number)?.token ?? null;
