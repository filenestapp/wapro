import React, { useMemo } from 'react';
import { IntlProvider as ReactIntlProvider } from 'react-intl';

import en from './locales/en.json';
import zh from './locales/zh.json';

const messages: Record<string, Record<string, string>> = {
  en,
  zh,
};

interface IntlProviderProps {
  locale: string;
  children: React.ReactNode;
}

export const IntlProvider: React.FC<IntlProviderProps> = ({ locale, children }) => {
  const normalized = locale.startsWith('zh') ? 'zh' : 'en';
  const value = useMemo(() => messages[normalized] || messages.en, [normalized]);

  return (
    <ReactIntlProvider locale={normalized} messages={value} defaultLocale="en">
      {children}
    </ReactIntlProvider>
  );
};
