import type {Metadata} from 'next';

export const SITE_ORIGIN = 'https://wapro.ai';
export const SITE_OG_IMAGE = '/demo/wa-pro-whatsapp-demo-poster.png';
export const CHROME_WEB_STORE_URL =
  'https://chromewebstore.google.com/detail/wa-pro-whatsapp-productiv/loeknhodgogopdodpkdpbghhpohaeicn';
export const SITE_LOCALES = ['en', 'zh', 'es', 'pt'] as const;

export function localizedPageUrl(locale: string, path = ''): string {
  return `${SITE_ORIGIN}/${locale}/${path}`;
}

export function localizedPageAlternates(path = ''): Record<string, string> {
  return {
    ...Object.fromEntries(
      SITE_LOCALES.map((locale) => [locale, localizedPageUrl(locale, path)]),
    ),
    'x-default': localizedPageUrl('en', path),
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
  const imageAlt = 'WA Pro productivity tools shown inside WhatsApp Web';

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
      images: [{
        url: SITE_OG_IMAGE,
        width: 1600,
        height: 900,
        alt: imageAlt,
      }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [SITE_OG_IMAGE],
    },
  };
}
