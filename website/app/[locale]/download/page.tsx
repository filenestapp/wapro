import type {Metadata} from 'next';
import {getTranslations} from 'next-intl/server';
import {Suspense} from 'react';
import DownloadPageClient from './DownloadPageClient';
import {createPageMetadata} from '@/lib/seo';

export const dynamic = 'force-static';

export async function generateMetadata({
  params,
}: {
  params: Promise<{locale: string}>;
}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'download'});
  return createPageMetadata({
    locale,
    path: 'download',
    localized: true,
    title: t('metadataTitle'),
    description: t('metadataDescription'),
  });
}

export default function DownloadPage() {
  return (
    <Suspense>
      <DownloadPageClient />
    </Suspense>
  );
}
