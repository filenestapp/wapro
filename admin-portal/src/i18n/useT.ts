import { useCallback, useMemo } from 'react';
import { useIntl } from 'react-intl';

type Values = Record<string, string | number>;

/** Short form of intl.formatMessage for page texts: t('contacts.title'). */
export const useT = () => {
  const intl = useIntl();
  return useCallback((id: string, values?: Values) => intl.formatMessage({ id }, values), [intl]);
};

const parse = (value?: string | null): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Dates and numbers in the chosen language. A missing or broken date gives a dash. */
export const useFormat = () => {
  const intl = useIntl();
  return useMemo(() => ({
    date: (value?: string | null) => {
      const date = parse(value);
      return date ? intl.formatDate(date, { year: 'numeric', month: 'short', day: 'numeric' }) : '-';
    },
    dateTime: (value?: string | null) => {
      const date = parse(value);
      return date
        ? intl.formatDate(date, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : '-';
    },
    number: (value?: number | null) => intl.formatNumber(value ?? 0),
  }), [intl]);
};
