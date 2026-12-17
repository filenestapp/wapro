'use client';

import { useEffect, useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import i18n from '@/lib/i18n';

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const syncHtmlLang = (lng?: string) => {
      if (typeof document !== 'undefined') {
        const resolved = (lng || i18n.resolvedLanguage || i18n.language || 'en').split('-')[0];
        document.documentElement.lang = resolved === 'zh' ? 'zh' : 'en';
      }
    };

    if (i18n.isInitialized) {
      setReady(true);
      syncHtmlLang();
    } else {
      i18n.on('initialized', () => {
        setReady(true);
        syncHtmlLang();
      });
    }

    i18n.on('languageChanged', syncHtmlLang);
    return () => {
      i18n.off('languageChanged', syncHtmlLang);
    };
  }, []);

  if (!ready) {
    return <>{children}</>;
  }

  return (
    <I18nextProvider i18n={i18n}>
      {children}
    </I18nextProvider>
  );
}

export function useI18n() {
  const { t, i18n } = useTranslation();
  return {
    t,
    i18n,
    changeLanguage: (lang: string) => i18n?.changeLanguage?.(lang) || Promise.resolve()
  };
}
