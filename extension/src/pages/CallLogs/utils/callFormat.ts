// Plain-language formatting for the Calls page.

const OUTCOME_KEYS: Record<string, string> = {
  missed: 'callOutcomeMissed',
  completed: 'callOutcomeCompleted',
  rejected: 'callOutcomeRejected',
  acceptedelsewhere: 'callOutcomeAcceptedElsewhere',
  connected: 'callOutcomeConnected',
  accepted: 'callOutcomeConnected',
  canceled: 'callOutcomeCancelled',
  cancelled: 'callOutcomeCancelled',
  failed: 'callOutcomeFailed',
  unavailable: 'callOutcomeUnavailable',
  busy: 'callOutcomeBusy',
  abandoned: 'callOutcomeAbandoned',
  ongoing: 'callOutcomeOngoing',
  upcoming: 'callOutcomeUpcoming',
  silenced: 'callOutcomeSilenced',
  silencedbydnd: 'callOutcomeSilenced',
  silencedunknowncaller: 'callOutcomeSilenced',
};

/** Translation key for a WhatsApp call outcome, or '' when there is none. */
export function outcomeKey(outcome?: string | null): string {
  const value = String(outcome || '').toLowerCase().replace(/[\s_-]/g, '');
  return value && (Object.prototype.hasOwnProperty.call(OUTCOME_KEYS, value) ? OUTCOME_KEYS[value] : 'callOutcomeUnknown');
}

/** 65 -> "1:05", 3725 -> "1:02:05". Empty for missing or negative values. */
export function formatCallDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(Number(seconds)) || Number(seconds) < 0) return '';
  const total = Math.round(Number(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
