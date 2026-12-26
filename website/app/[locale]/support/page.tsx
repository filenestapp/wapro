import type {Metadata} from 'next';
import {setRequestLocale} from 'next-intl/server';
import LegalPage, {legalPageMetadata} from '@/components/LegalPage';

export const dynamic = 'force-static';

export async function generateMetadata({params}: {params: Promise<{locale: string}>}): Promise<Metadata> {
  const {locale} = await params;
  return legalPageMetadata(locale, 'support');
}

export default async function SupportPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <LegalPage locale={locale} doc="support" />;
}
