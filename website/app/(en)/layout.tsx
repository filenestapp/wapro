import type {ReactNode} from 'react';
import {routing} from '@/i18n/routing';
import LocaleLayout, {generateMetadata as localeMetadata} from '../[locale]/layout';

// English, the default locale, is served without a prefix. The pages in this
// group render the [locale] pages with the locale fixed to English.
const params = Promise.resolve({locale: routing.defaultLocale});

export const dynamic = 'force-static';

export function generateMetadata() {
  return localeMetadata({params});
}

export default function EnglishLayout({children}: {children: ReactNode}) {
  return <LocaleLayout params={params}>{children}</LocaleLayout>;
}
