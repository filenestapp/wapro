import { describe, expect, it } from 'vitest';
import {
  dateKey,
  durationParts,
  fillDays,
  niceScale,
  percentChange,
  reportRange,
  summarize,
} from '../../src/pages/MessageStats/utils/reportModel';

describe('reportRange', () => {
  it('uses local dates and the period just before', () => {
    const range = reportRange(7, new Date(2026, 11, 15, 0, 30));
    expect(range.start).toBe('2026-12-09');
    expect(range.end).toBe('2026-12-15');
    expect(range.prevStart).toBe('2026-12-02');
    expect(range.prevEnd).toBe('2026-12-08');
    expect(range.dayKeys).toHaveLength(7);
    expect(range.dayKeys[6]).toBe('2026-12-15');
  });

  it('crosses month ends', () => {
    expect(reportRange(30, new Date(2026, 2, 10)).start).toBe('2026-02-09');
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('fillDays and summarize', () => {
  const rows = [
    { date: '2026-12-14', receivedCount: 3, repliedCount: 2, slowResponseCount: 1, avgResponseTime: 60000 },
    { date: '2026-12-14', receivedCount: 1, repliedCount: 0, slowResponseCount: 0, avgResponseTime: 180000 },
    { date: '2026-12-15', receivedCount: 2, repliedCount: 5, slowResponseCount: 0, avgResponseTime: 0 },
  ];

  it('adds rows on the same day and fills empty days with zeros', () => {
    const days = fillDays(rows, ['2026-12-13', '2026-12-14', '2026-12-15']);
    expect(days[0]).toEqual({ date: '2026-12-13', received: 0, sent: 0, slow: 0, avgResponseMs: 0 });
    expect(days[1]).toMatchObject({ received: 4, sent: 2, slow: 1, avgResponseMs: 120000 });
  });

  it('averages reply time only over days that have one', () => {
    const total = summarize(fillDays(rows, ['2026-12-13', '2026-12-14', '2026-12-15']));
    expect(total).toEqual({ received: 6, sent: 7, slow: 1, avgResponseMs: 120000 });
  });
});

describe('formatting helpers', () => {
  it('compares with the previous period', () => {
    expect(percentChange(112, 100)).toBe(12);
    expect(percentChange(5, 0)).toBeNull();
  });

  it('picks a duration unit', () => {
    expect(durationParts(0)).toBeNull();
    expect(durationParts(20000)).toEqual({ unit: 'seconds', value: 20 });
    expect(durationParts(6 * 60000)).toEqual({ unit: 'minutes', value: 6 });
    expect(durationParts(90 * 60000)).toEqual({ unit: 'hours', value: 1.5 });
  });

  it('rounds the axis up to a nice number', () => {
    expect(niceScale(237)).toEqual({ max: 400, ticks: [0, 100, 200, 300, 400] });
    expect(niceScale(0).max).toBe(4);
  });
});
