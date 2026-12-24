import type { Seat } from '../services/api';

/** The WhatsApp number of a seat, or '' when none is connected. */
export const seatNumber = (seat: Pick<Seat, 'externalId' | 'phone'>): string => {
  if (!seat.externalId) return '';
  const digits = /^(\d+)(?:@c\.us)?$/.exec(seat.externalId)?.[1];
  return digits ? `+${digits}` : seat.phone || seat.externalId;
};

export const seatState = (seat: Pick<Seat, 'status' | 'overLimit' | 'externalId'>) => {
  if (seat.status !== 'active') return 'inactive';
  if (seat.overLimit) return 'over';
  return seat.externalId ? 'active' : 'waiting';
};

export const daysLeft = (expiresAt: string, now = Date.now()): number =>
  Math.max(1, Math.ceil((Date.parse(expiresAt) - now) / 86_400_000));

/** A waiting time in its largest useful unit, rounded up. */
export const waitParts = (seconds: number): { unit: 'seconds' | 'minutes' | 'hours'; count: number } => {
  const wait = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60;
  if (wait < 120) return { unit: 'seconds', count: wait };
  if (wait < 7200) return { unit: 'minutes', count: Math.ceil(wait / 60) };
  return { unit: 'hours', count: Math.ceil(wait / 3600) };
};
