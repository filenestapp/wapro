// Pure helpers for the Reports page. Stats rows are keyed by local date
// (YYYY-MM-DD), the same way messageStatsService writes them.

export const dateKey = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addDays = (date, days) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

/** The last `days` days ending today, and the same length just before it. */
export const reportRange = (days, now = new Date()) => {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = addDays(today, -(days - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));
  const dayKeys = Array.from({ length: days }, (_, i) => dateKey(addDays(start, i)));
  return {
    start: dateKey(start),
    end: dateKey(today),
    prevStart: dateKey(prevStart),
    prevEnd: dateKey(prevEnd),
    dayKeys,
  };
};

/**
 * Adds up rows per date (several contacts can share a date) and returns one
 * entry for every day in `dayKeys`, with zeros for days without messages.
 */
export const fillDays = (rows, dayKeys) => {
  const byDate = new Map();
  (rows || []).forEach((row) => {
    const day = byDate.get(row.date) || { received: 0, sent: 0, slow: 0, responseTotal: 0, responseDays: 0 };
    day.received += row.receivedCount || 0;
    day.sent += row.repliedCount || 0;
    day.slow += row.slowResponseCount || 0;
    if (row.avgResponseTime > 0) {
      day.responseTotal += row.avgResponseTime;
      day.responseDays += 1;
    }
    byDate.set(row.date, day);
  });
  return dayKeys.map((date) => {
    const day = byDate.get(date);
    return {
      date,
      received: day?.received || 0,
      sent: day?.sent || 0,
      slow: day?.slow || 0,
      avgResponseMs: day?.responseDays ? day.responseTotal / day.responseDays : 0,
    };
  });
};

/** Totals for a list of filled days. Reply time is the mean of days that have one. */
export const summarize = (days) => {
  const withTime = days.filter((day) => day.avgResponseMs > 0);
  return {
    received: days.reduce((sum, day) => sum + day.received, 0),
    sent: days.reduce((sum, day) => sum + day.sent, 0),
    slow: days.reduce((sum, day) => sum + day.slow, 0),
    avgResponseMs: withTime.length
      ? withTime.reduce((sum, day) => sum + day.avgResponseMs, 0) / withTime.length
      : 0,
  };
};

/** Whole-number percent change, or null when there is nothing to compare with. */
export const percentChange = (current, previous) => {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
};

/** Splits milliseconds into the largest sensible unit for display. */
export const durationParts = (ms) => {
  if (!ms || ms < 0) return null;
  const minutes = ms / 60000;
  if (minutes < 1) return { unit: 'seconds', value: Math.max(1, Math.round(ms / 1000)) };
  if (minutes < 60) return { unit: 'minutes', value: Math.round(minutes) };
  return { unit: 'hours', value: Math.round((minutes / 60) * 10) / 10 };
};

/** A round axis maximum at or above `value`, and its tick values. */
export const niceScale = (value, tickCount = 4) => {
  if (!value || value <= 0) return { max: tickCount, ticks: Array.from({ length: tickCount + 1 }, (_, i) => i) };
  const rough = value / tickCount;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough);
  const max = step * tickCount;
  return { max, ticks: Array.from({ length: tickCount + 1 }, (_, i) => Math.round(i * step * 100) / 100) };
};
