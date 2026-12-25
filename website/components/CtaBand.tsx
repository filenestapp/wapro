import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {Chrome, Monitor} from 'lucide-react';
import type {ReactNode} from 'react';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';

/** The closing band every marketing page ends with: both ways to get WA Pro. */
export default function CtaBand({
  locale,
  title,
  body,
  extraLink,
  children,
}: {
  locale: string;
  title: string;
  body: string;
  extraLink?: {href: string; label: string};
  children?: ReactNode;
}) {
  const cta = useTranslations('homeCta');

  return (
    <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-8 lg:pb-28" aria-labelledby="closing-title">
      <div className="relative overflow-hidden rounded-[2rem] bg-grape-600 px-7 py-14 text-white sm:px-12 lg:px-16 lg:py-20">
        <svg viewBox="0 0 40 40" aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-10 h-80 w-80 text-white/[0.07] lg:h-[26rem] lg:w-[26rem]">
          <path d="M8 4h24a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H17l-8.6 6.4c-.9.7-2.2 0-2.2-1.1V31A6 6 0 0 1 2 25V10a6 6 0 0 1 6-6Z" fill="currentColor" />
        </svg>
        <div className="relative">
          <h2 id="closing-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{title}</h2>
          <p className="mt-4 max-w-xl text-lead text-white/80">{body}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn min-h-[3.25rem] bg-white px-7 text-grape-700 hover:bg-grape-50">
              <Chrome className="h-5 w-5" aria-hidden="true" />
              {cta('installExtension')}
            </a>
            <Link href={localePath(locale, 'download')} className="btn min-h-[3.25rem] border border-white/40 px-7 text-white hover:border-white">
              <Monitor className="h-5 w-5" aria-hidden="true" />
              {cta('downloadDesktop')}
            </Link>
            {extraLink && (
              <Link href={extraLink.href} className="px-2 py-3 font-semibold text-white underline decoration-white/40 decoration-2 underline-offset-4 hover:decoration-white sm:ml-2">
                {extraLink.label}
              </Link>
            )}
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
