// Pure helpers for the Today page, kept apart from React so they can be tested.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A reply is "late" after this long. */
export const LATE_AFTER_MS = 30 * MINUTE;

/**
 * How long a customer has been waiting, as a translation key and value.
 * @param {number} timestampSec Unix seconds of the customer's last message.
 * @param {number} nowMs
 */
export function describeWait(timestampSec, nowMs) {
  const waited = Math.max(0, nowMs - timestampSec * 1000);
  const late = waited >= LATE_AFTER_MS;
  if (waited < MINUTE) return { key: 'todayWaitJustNow', value: 0, late };
  if (waited < HOUR) return { key: 'todayWaitMinutes', value: Math.floor(waited / MINUTE), late };
  if (waited < DAY) return { key: 'todayWaitHours', value: Math.floor(waited / HOUR), late };
  return { key: 'todayWaitDays', value: Math.floor(waited / DAY), late };
}

function endOfDay(date) {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end;
}

function startOfDay(date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

/**
 * Open to-dos that are overdue or due today, overdue first, then by due time.
 * @param {Array<{completed?: boolean, dueDate?: string|Date}>} todos
 * @param {Date} now
 */
export function pickTodayTodos(todos, now) {
  const end = endOfDay(now).getTime();
  return (todos || [])
    .filter((todo) => !todo.completed && todo.dueDate && new Date(todo.dueDate).getTime() <= end)
    .map((todo) => {
      const due = new Date(todo.dueDate);
      return { todo, due, overdue: due.getTime() < now.getTime() };
    })
    .sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return a.due.getTime() - b.due.getTime();
    });
}

/**
 * How a to-do's due time reads: overdue by N days, overdue today, or due at a time today.
 */
export function describeDue(due, now) {
  if (due.getTime() >= now.getTime()) {
    return { key: 'todayDueAt', time: formatTime(due), late: false };
  }
  const days = Math.round((startOfDay(now).getTime() - startOfDay(due).getTime()) / DAY);
  if (days >= 1) return { key: 'todayOverdueDays', value: days, late: true };
  return { key: 'todayOverdueAt', time: formatTime(due), late: true };
}

export function formatTime(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function countDone(campaign) {
  const results = campaign.contactResults;
  if (Array.isArray(results) && results.length > 0) {
    const done = new Set();
    for (const r of results) {
      if (r && r.status && r.status !== 'pending') done.add(r.contactId);
    }
    return done.size;
  }
  return (Number(campaign.successCount) || 0) + (Number(campaign.failedCount) || 0);
}

/**
 * Bulk sends that are running or paused, with progress.
 * @param {Array} campaigns
 */
export function activeCampaigns(campaigns) {
  return (campaigns || [])
    .filter((c) => c.status === 'running' || c.status === 'paused')
    .map((c) => {
      const total = Array.isArray(c.contactIds) ? c.contactIds.length : 0;
      const done = Math.min(countDone(c), total);
      return { campaign: c, total, done, percent: total ? Math.round((done / total) * 100) : 0 };
    });
}

function minutesOf(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

/**
 * Whether a time-based reply is in effect at `now`. A range that ends before
 * it starts runs overnight (21:00–09:00); the morning part belongs to the
 * previous day's schedule.
 */
export function isReplyActiveNow(reply, now) {
  if (!reply?.enabled) return false;
  const start = minutesOf(reply.startTime);
  const end = minutesOf(reply.endTime);
  if (start === null || end === null) return false;
  const days = Array.isArray(reply.daysOfWeek) && reply.daysOfWeek.length ? reply.daysOfWeek : [0, 1, 2, 3, 4, 5, 6];
  const minute = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;
  if (start <= end) return days.includes(today) && minute >= start && minute < end;
  if (minute >= start) return days.includes(today);
  if (minute < end) return days.includes(yesterday);
  return false;
}

/** Enabled time-based replies, the ones in effect now first. */
export function enabledReplies(replies, now) {
  return (replies || [])
    .filter((r) => r.enabled)
    .map((reply) => ({ reply, activeNow: isReplyActiveNow(reply, now) }))
    .sort((a, b) => Number(b.activeNow) - Number(a.activeNow));
}

export const DISMISSED_WAITING_STORAGE_KEY = 'wapro_today_dismissed_waiting:';
const DISMISSED_RETENTION_SECONDS = 14 * 24 * 60 * 60;

/**
 * Load `{ [chatId]: dismissedTimestampSec }` from storage safely.
 * @param {Storage | null} storage
 * @param {string} [database] its name: each account has its own list
 */
export function loadDismissedWaiting(storage = typeof localStorage !== 'undefined' ? localStorage : null, database = '') {
  if (!storage) return {};
  try {
    const raw = storage.getItem(DISMISSED_WAITING_STORAGE_KEY + database);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result = {};
    for (const [chatId, ts] of Object.entries(parsed)) {
      const n = Number(ts);
      if (chatId && Number.isFinite(n) && n > 0) result[chatId] = n;
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Persist `{ [chatId]: dismissedTimestampSec }` to storage safely.
 * @param {Record<string, number>} dismissedMap
 * @param {Storage | null} storage
 */
export function saveDismissedWaiting(dismissedMap, storage = typeof localStorage !== 'undefined' ? localStorage : null, database = '') {
  if (!storage) return;
  try {
    storage.setItem(DISMISSED_WAITING_STORAGE_KEY + database, JSON.stringify(dismissedMap || {}));
  } catch {
    // Ignore storage quota or restricted-context errors.
  }
}

/**
 * Record a dismissed waiting chat by its customer's last message timestamp,
 * pruning stale entries older than the retention window.
 */
export function dismissWaitingChat(dismissedMap, chatId, timestampSec, nowSec = Math.floor(Date.now() / 1000)) {
  const next = {};
  for (const [id, ts] of Object.entries(dismissedMap || {})) {
    const n = Number(ts);
    if (Number.isFinite(n) && n > 0 && nowSec - n <= DISMISSED_RETENTION_SECONDS) {
      next[id] = n;
    }
  }
  const ts = Number(timestampSec);
  if (chatId && Number.isFinite(ts) && ts > 0) {
    next[chatId] = ts;
  }
  return next;
}

/**
 * Hide waiting chats that were already dismissed at or after their current message
 * timestamp; automatically surface them again if a newer message arrives.
 */
export function filterDismissedWaiting(chats, dismissedMap) {
  if (!dismissedMap || typeof dismissedMap !== 'object') return chats || [];
  return (chats || []).filter((chat) => {
    const dismissedAt = Number(dismissedMap[chat.chatId]);
    if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return true;
    return Number(chat.timestamp) > dismissedAt;
  });
}
