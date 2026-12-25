import {routing} from '@/i18n/routing';

/**
 * Site path of a page in a locale. English is the default and has no prefix
 * (`/`, `/pricing`); the other locales keep theirs (`/zh`, `/zh/pricing`).
 */
export function localePath(locale: string, path = ''): string {
  const prefix = locale === routing.defaultLocale ? '' : `/${locale}`;
  return `${prefix}${path && `/${path}`}` || '/';
}
