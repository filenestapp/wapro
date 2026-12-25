import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {localePath} from '@/lib/locale-path';

// nginx answers unknown addresses with this page and status 404 (docker/default.conf).
export const dynamic = 'force-static';

export async function generateMetadata({params}: {params: Promise<{locale: string}>}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'notFound'});
  return {title: t('metaTitle'), robots: {index: false, follow: true}, alternates: {canonical: null, languages: {}}};
}

export default async function PageNotFound({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <NotFoundContent locale={locale} />;
}

function NotFoundContent({locale}: {locale: string}) {
  const t = useTranslations('notFound');
  const nav = useTranslations('nav');

  return (
    <section className="mx-auto max-w-3xl px-5 py-24 sm:px-8 lg:py-32">
      <h1 className="text-h2 font-bold tracking-[-0.03em]">{t('title')}</h1>
      <p className="mt-5 text-lead text-ink-soft">{t('body')}</p>
      <ul className="mt-6 flex flex-wrap gap-2">
        {(['features', 'pricing', 'plugins', 'download'] as const).map((page) => (
          <li key={page}>
            <Link href={localePath(locale, page)} className="btn-secondary btn-sm">
              {nav(page)}
            </Link>
          </li>
        ))}
      </ul>
      <Link href={localePath(locale)} className="btn-primary mt-10">
        {t('home')}
      </Link>
    </section>
  );
}
