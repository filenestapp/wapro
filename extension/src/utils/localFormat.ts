import { getCurrentLanguage } from '../i18n/currentLanguage';

/** The locale for dates and numbers: the language on the screen, with the region of the browser when it fits. */
export const currentLocale = (): string => {
  const language = getCurrentLanguage();
  const preferred = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language];
  return preferred.find(locale => locale?.split('-')[0].toLowerCase() === language)
    // Without a region Portuguese is the one of Brazil, and Chinese the simplified one, as the texts are.
    ?? language;
};

type When = Date | string | number | null | undefined;

const format = (value: When, options: Intl.DateTimeFormatOptions): string => {
  // new Date(null) is a day in 1970.
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(currentLocale(), options);
};

const DAY: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };

/** Date and time. A missing or invalid date is an empty text. Other parts can be chosen with `options`. */
export const formatDateTime = (value: When, options: Intl.DateTimeFormatOptions = { ...DAY, ...TIME }): string =>
  format(value, options);

export const formatDate = (value: When, options: Intl.DateTimeFormatOptions = DAY): string => format(value, options);

export const formatNumber = (value: number): string => value.toLocaleString(currentLocale());
