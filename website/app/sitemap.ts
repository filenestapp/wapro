import type {MetadataRoute} from 'next';
import {routing} from '@/i18n/routing';
import {localizedPageAlternates, localizedPageUrl} from '@/lib/seo';

export const dynamic = 'force-static';

const publicPages = ['', 'features', 'pricing', 'plugins', 'download', 'privacy', 'terms', 'refunds', 'support'];

// Pages translated into every locale. Every public page is translated today;
// drop a path from this set if a page ever ships in English only.
const translatedPages = new Set(publicPages);

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPages.flatMap((path) => {
    const translated = translatedPages.has(path);
    const locales = translated ? routing.locales : ['en'];
    return locales.map((locale) => ({
      url: localizedPageUrl(locale, path),
      ...(translated && {
        alternates: {languages: localizedPageAlternates(path)},
      }),
    }));
  });
}
