import { describe, it, expect } from 'vitest';
import { formatCallDuration, outcomeKey } from '../../src/pages/CallLogs/utils/callFormat';

describe('callFormat', () => {
  it('formats durations as m:ss or h:mm:ss', () => {
    expect(formatCallDuration(0)).toBe('0:00');
    expect(formatCallDuration(65)).toBe('1:05');
    expect(formatCallDuration(3725)).toBe('1:02:05');
    expect(formatCallDuration(59.6)).toBe('1:00');
  });

  it('returns empty for missing or invalid durations', () => {
    expect(formatCallDuration(undefined)).toBe('');
    expect(formatCallDuration(null)).toBe('');
    expect(formatCallDuration(-3)).toBe('');
    expect(formatCallDuration(Number.NaN)).toBe('');
  });

  it('maps WhatsApp call outcomes to translation keys regardless of case or separators', () => {
    expect(outcomeKey('Missed')).toBe('callOutcomeMissed');
    expect(outcomeKey('ACCEPTED_ELSEWHERE')).toBe('callOutcomeAcceptedElsewhere');
    expect(outcomeKey('acceptedelsewhere')).toBe('callOutcomeAcceptedElsewhere');
    expect(outcomeKey('busy')).toBe('callOutcomeBusy');
    expect(outcomeKey('something new')).toBe('callOutcomeUnknown');
    expect(outcomeKey(undefined)).toBe('');
  });
});
