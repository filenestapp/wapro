// Pure helpers for the Contacts page, kept apart from React so they can be tested.

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Contract end date (customData.ced) as a translation key plus values.
 * Urgent when overdue or within 7 days.
 */
export function describeContract(ced, now = new Date()) {
  if (!ced) return null;
  const end = new Date(ced);
  if (Number.isNaN(end.getTime())) return null;
  const days = Math.round((startOfDay(end).getTime() - startOfDay(now).getTime()) / DAY);
  const date = end.toISOString().slice(0, 10);
  if (days < 0) return { key: 'ctContractOverdue', days: -days, date, urgent: true };
  if (days === 0) return { key: 'ctContractToday', days: 0, date, urgent: true };
  return { key: 'ctContractIn', days, date, urgent: days <= 7 };
}

/** WhatsApp ids appear as strings or as { _serialized } objects. */
export function idOf(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value._serialized || '';
}

/** Calls with this contact, newest first. */
export function callsFor(logs, contactId, limit = 5) {
  return (logs || [])
    .filter((log) => idOf(log.remote) === contactId)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);
}

/** Open to-dos that mention this contact, soonest due first; undated last. */
export function todosFor(todos, contactId) {
  return (todos || [])
    .filter((todo) => !todo.completed && Array.isArray(todo.contactIds) && todo.contactIds.includes(contactId))
    .sort((a, b) => {
      const ad = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
      const bd = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
      return ad - bd;
    });
}

/** Number of filters in the "More filters" menu that are switched on. */
export function countActiveFilters(filters) {
  let count = 0;
  if (filters.selectedLabel != null) count += 1;
  if (filters.birthdayFilter) count += 1;
  if (filters.enableCedFilter) count += 1;
  if (filters.showManualOnly) count += 1;
  if (filters.showSpamOnly) count += 1;
  if (filters.showSelectedOnly) count += 1;
  return count;
}

export function initialOf(name) {
  const trimmed = String(name || '').trim().replace(/^\+/, '');
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : '?';
}

const AVATAR_TONES = [
  'bg-[#FDE7D9] text-[#8A3B12]',
  'bg-[#E0F2FE] text-[#075985]',
  'bg-[#F3F0FF] text-[#4A2BC9]',
  'bg-[#FEF3C7] text-[#92400E]',
  'bg-[#DCFCE7] text-[#166534]',
];

export function avatarTone(name) {
  let sum = 0;
  for (const ch of String(name || '')) sum = (sum + ch.charCodeAt(0)) % 997;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

/** Key used to hand selected contacts to the bulk-send page. */
export const BULK_PRESELECT_KEY = 'bulkPreselectContactIds';
