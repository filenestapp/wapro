const DAY_MS = 86_400_000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (from: Date, to: Date) => Math.round((+startOfDay(to) - +startOfDay(from)) / DAY_MS);
const at = (date: Date, days: number, hour: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour);

export interface TimeChoice {
  key: 'companionToday' | 'companionTomorrow' | 'companionInThreeDays' | 'companionNextMonday';
  due: Date;
}

export function timeChoices(now: Date): TimeChoice[] {
  const today = at(now, 0, 18);
  const choices: TimeChoice[] = [
    { key: 'companionToday', due: today },
    { key: 'companionTomorrow', due: at(now, 1, 10) },
    { key: 'companionInThreeDays', due: at(now, 3, 10) },
    { key: 'companionNextMonday', due: at(now, ((8 - now.getDay()) % 7) || 7, 10) },
  ];
  // Less than half an hour is no reminder any more, and the same time is offered once.
  return choices.filter(({ key, due }, i) => (key !== 'companionToday' || +today - +now >= 30 * 60_000) &&
    !choices.slice(0, i).some(other => +other.due === +due));
}

/** The value of an `<input type="datetime-local">`, in the time of this device. */
export function toLocalInput(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

const LOCALES: Record<string, string> = { zh: 'zh-CN', en: 'en', es: 'es', pt: 'pt-BR', ja: 'ja', ko: 'ko' };

/** "today 18:00", "Friday 10:00" in the next six days, otherwise the date. */
export function describeTime(due: Date, now: Date, language: string, words: { today: string; tomorrow: string }): string {
  const locale = LOCALES[language] || 'en';
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(due);
  const days = daysBetween(now, due);
  if (days === 0) return `${words.today} ${time}`;
  if (days === 1) return `${words.tomorrow} ${time}`;
  if (days > 1 && days < 7) return `${new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(due)} ${time}`;
  const year = due.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return `${new Intl.DateTimeFormat(locale, { year, month: 'short', day: 'numeric' }).format(due)} ${time}`;
}
