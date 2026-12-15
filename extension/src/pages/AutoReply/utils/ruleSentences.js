// Turns stored automation settings into "when …, then …" sentences.
// Each describer returns { when, then } strings ready to show.

const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];

const sameDays = (days, expected) =>
  days.length === expected.length && expected.every((day) => days.includes(day));

// Monday-first order reads more naturally than Sunday-first.
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const describeDays = (daysOfWeek, t) => {
  const days = Array.isArray(daysOfWeek) ? [...new Set(daysOfWeek)] : [];
  if (days.length === 0) return t('arNoDays');
  if (days.length === 7) return t('arEveryDay');
  if (sameDays(days, WEEKDAYS)) return t('arWeekdays');
  if (sameDays(days, WEEKEND)) return t('arWeekend');
  return DISPLAY_ORDER.filter((day) => days.includes(day))
    .map((day) => t(`arDay${day}`))
    .join(t('arListSeparator'));
};

export const quote = (text, t, max = 40) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const short = clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  return t('arQuoted', { text: short });
};

export const timeRuleSentence = (rule, t) => ({
  when: t('arWhenTime', {
    days: describeDays(rule.daysOfWeek, t),
    start: rule.startTime,
    end: rule.endTime,
  }),
  then: t('arThenReply', { text: quote(rule.message, t) }),
});

export const callRuleSentence = (kind, settings, t) => ({
  when: t(kind === 'missed' ? 'arWhenMissedCall' : 'arWhenRejectedCall'),
  then: settings?.source === 'custom'
    ? (settings.customMessage?.trim()
      ? t('arThenReply', { text: quote(settings.customMessage, t) })
      : t('arThenReplyEmpty'))
    : t('arThenAiReply'),
});

export const forwardRuleSentence = (rule, nameOf, t) => {
  const source = nameOf(rule.sourceChatId);
  const keyword = (rule.matchers || []).map((matcher) => matcher?.containsText?.trim()).find(Boolean);
  return {
    when: keyword
      ? t('arWhenForwardKeyword', { chat: source, text: quote(keyword, t, 20) })
      : t('arWhenForward', { chat: source }),
    then: t('arThenForward', { chat: nameOf(rule.targetChatId) }),
  };
};

export const describeInterval = (schedule, t) => {
  const parts = [];
  if (schedule?.intervalDays) parts.push(t('arDays', { count: schedule.intervalDays }));
  if (schedule?.intervalHours) parts.push(t('arHours', { count: schedule.intervalHours }));
  if (schedule?.intervalMinutes) parts.push(t('arMinutes', { count: schedule.intervalMinutes }));
  return parts.join(' ');
};

export const scheduledFlowSentence = (workflow, schedule, t) => ({
  when: t('arWhenEvery', { interval: describeInterval(schedule, t) }),
  then: t('arThenRunFlow', { name: workflow.name || t('lbUntitled') }),
});

/** True when the rule window has a start and end and at least one day. */
export const isTimeRuleComplete = (rule) =>
  Boolean(rule?.startTime && rule?.endTime && rule?.message?.trim() && rule?.daysOfWeek?.length);
