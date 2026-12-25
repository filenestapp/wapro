import type {Metadata} from 'next';
import {routing} from '@/i18n/routing';
import {localePath} from '@/lib/locale-path';
import {mediaUrl} from '@/lib/media';

export const SITE_ORIGIN = 'https://wapro.ai';
export const CHROME_WEB_STORE_URL =
  'https://chromewebstore.google.com/detail/wa-pro-whatsapp-productiv/loeknhodgogopdodpkdpbghhpohaeicn';
export const SITE_LOCALES = ['en', 'zh', 'es', 'pt'] as const;

export function localizedPageUrl(locale: string, path = ''): string {
  // The home page of a prefixed locale keeps its trailing slash (`/zh/`).
  const home = locale === routing.defaultLocale ? '/' : `/${locale}/`;
  return `${SITE_ORIGIN}${path ? localePath(locale, path) : home}`;
}

export function localizedPageAlternates(path = ''): Record<string, string> {
  return {
    ...Object.fromEntries(
      SITE_LOCALES.map((locale) => [locale, localizedPageUrl(locale, path)]),
    ),
    'x-default': localizedPageUrl('en', path),
  };
}

/** The picture that is shown with a shared link. */
export function shareImage(locale: string) {
  return {
    url: mediaUrl(locale, 'preview.jpg'),
    width: 1200,
    height: 630,
    alt: 'WA Pro beside a chat in WhatsApp Web',
  };
}

type PageMetadataInput = {
  locale: string;
  path: string;
  title: string;
  description: string;
  localized?: boolean;
};

export function createPageMetadata({
  locale,
  path,
  title,
  description,
  localized = false,
}: PageMetadataInput): Metadata {
  const pageUrl = localizedPageUrl(locale, path);

  return {
    title,
    description,
    alternates: localized
      ? {canonical: pageUrl, languages: localizedPageAlternates(path)}
      : {canonical: pageUrl},
    robots: {
      index: locale === 'en' || localized,
      follow: true,
    },
    openGraph: {
      title,
      description,
      type: 'website',
      url: pageUrl,
      siteName: 'Wapro.ai',
      locale,
      images: [shareImage(locale)],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [shareImage(locale).url],
    },
  };
}
