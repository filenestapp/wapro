import { useCallback } from 'react';
import { useIntl } from 'react-intl';
import { errorMessage, serverMessage } from './errorMessage';
import { useT } from './useT';
import chinese from './locales/serverTexts.zh.json';

export const useServerText = () => {
  const { locale } = useIntl();
  return useCallback((text: string) => serverMessage(text, { locale, chinese }), [locale]);
};

/** See errorMessage. */
export const useErrorText = () => {
  const { locale } = useIntl();
  const t = useT();
  return useCallback((error: unknown, fallbackId: string) => errorMessage(error, fallbackId, { locale, t, chinese }), [locale, t]);
};
