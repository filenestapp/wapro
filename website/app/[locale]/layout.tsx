import {NextIntlClientProvider} from 'next-intl';
import {getMessages, getTranslations, setRequestLocale} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {routing} from '@/i18n/routing';
// Fonts are bundled into the static export instead of loaded from Google Fonts,
// which is blocked or slow in mainland China.
import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource-variable/onest/wght.css';
import '../globals.css';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import type {Metadata} from 'next';
import {
  CHROME_WEB_STORE_URL,
  localizedPageAlternates,
  localizedPageUrl,
  SITE_OG_IMAGE,
  SITE_ORIGIN,
} from '@/lib/seo';

const siteStructuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_ORIGIN}/#organization`,
      name: 'Wapro.ai',
      url: localizedPageUrl('en'),
      sameAs: [CHROME_WEB_STORE_URL],
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_ORIGIN}/#website`,
      name: 'Wapro.ai',
      url: localizedPageUrl('en'),
      publisher: {'@id': `${SITE_ORIGIN}/#organization`},
    },
  ],
};

// Force static export
export const dynamic = 'force-static';

export function generateStaticParams() {
  // English is served by the (en) group, without a prefix.
  return routing.locales
    .filter((locale) => locale !== routing.defaultLocale)
    .map((locale) => ({locale}));
}

export async function generateMetadata({
  params
}: {
  params: Promise<{locale: string}>;
}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'metadata'});

  return {
    metadataBase: new URL(SITE_ORIGIN),
    title: t('title'),
    description: t('description'),
    keywords: t('keywords'),
    authors: [{name: 'Wapro.ai'}],
    alternates: {
      canonical: localizedPageUrl(locale),
      languages: localizedPageAlternates(),
    },
    openGraph: {
      title: t('title'),
      description: t('description'),
      type: 'website',
      locale: locale,
      siteName: 'Wapro.ai',
      url: localizedPageUrl(locale),
      images: [{
        url: SITE_OG_IMAGE,
        width: 1600,
        height: 900,
        alt: 'WA Pro productivity tools shown inside WhatsApp Web',
      }],
    },
    twitter: {
      card: 'summary_large_image',
      title: t('title'),
      description: t('description'),
      images: [SITE_OG_IMAGE],
    },
    // The homepage is translated into every locale, so every locale is indexed.
    robots: {
      index: true,
      follow: true,
    },
  };
}

export default async function LocaleLayout({
  children,
  params
}: {
  children: React.ReactNode;
  params: Promise<{locale: string}>;
}) {
  const {locale} = await params;

  // Ensure that the incoming `locale` is valid
  if (!routing.locales.includes(locale as any)) {
    notFound();
  }

  // Static export has no middleware, so tell next-intl which locale this
  // render is for; server components below read it.
  setRequestLocale(locale);

  // Providing all messages to the client
  // side is the easiest way to get started
  const messages = await getMessages({locale});

  return (
    <html lang={locale}>
      <body className="antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-semibold">
          {locale === 'zh' ? '跳到正文' : locale === 'es' ? 'Ir al contenido' : locale === 'pt' ? 'Ir para o conteúdo' : 'Skip to content'}
        </a>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{__html: JSON.stringify(siteStructuredData)}}
        />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Header />
          <main id="main" className="min-h-screen">
            {children}
          </main>
          <Footer />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
