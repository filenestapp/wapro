import {getTranslations} from 'next-intl/server';
import type {Metadata} from 'next';
import Link from 'next/link';
import {localePath} from '@/lib/locale-path';
import {createPageMetadata} from '@/lib/seo';
import CompanyDetails from './CompanyDetails';

export type LegalDoc = 'privacy' | 'terms' | 'refunds' | 'support';

type LegalSection = {
  id: string;
  title: string;
  intro?: string;
  content: string | string[];
  closing?: string;
};

type LegalHighlight = {
  title: string;
  text: string;
};

export async function legalPageMetadata(locale: string, doc: LegalDoc): Promise<Metadata> {
  const t = await getTranslations({locale, namespace: `legal.${doc}`});
  return createPageMetadata({
    locale,
    path: doc,
    localized: true,
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

/**
 * Shared layout for legal pages: a readable single column,
 * every section open, and a contents list beside it on wide screens.
 * Text comes from the `legal` namespace of each locale's messages; section ids
 * are the same in every locale so anchor links survive a language switch.
 */
export default async function LegalPage({locale, doc}: {locale: string; doc: LegalDoc}) {
  const t = await getTranslations({locale, namespace: `legal.${doc}`});
  const common = await getTranslations({locale, namespace: 'legal.common'});
  const highlights = t.raw('highlights') as LegalHighlight[];
  const sections = t.raw('sections') as LegalSection[];
  const footnote = t.has('footnote') ? t('footnote') : '';
  const translationNote = common('translationNote');

  return (
    <div className="mx-auto max-w-6xl px-5 pb-24 pt-16 sm:px-8 lg:pb-32 lg:pt-24">
      <header className="max-w-3xl">
        <h1 className="text-h1 font-bold tracking-[-0.035em]">{t('title')}</h1>
        <p className="mt-6 text-lead text-ink-soft">{t('summary')}</p>
        <p className="mt-4 text-[0.9375rem] text-ink-mute">{t('updated')}</p>
      </header>

      <div className="mt-14 grid gap-12 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-16">
        <nav aria-label={common('onThisPage')} className="hidden lg:block">
          <div className="sticky top-28">
            <p className="text-sm font-semibold text-ink">{common('onThisPage')}</p>
            <ol className="mt-3 space-y-1 border-l border-line">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="-ml-px block border-l-2 border-transparent py-1.5 pl-4 text-[0.9375rem] text-ink-soft hover:border-grape-600 hover:text-ink"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        </nav>

        <div className="max-w-3xl">
          <section aria-labelledby="in-short" className="rounded-[1.5rem] bg-paper p-6 sm:p-8">
            <h2 id="in-short" className="text-[1.375rem] font-bold">{common('inShort')}</h2>
            <ul className="mt-5 space-y-4">
              {highlights.map(({title, text}) => (
                <li key={title} className="flex gap-3">
                  <span className="mt-[0.6rem] h-2 w-2 shrink-0 rounded-full bg-grape-600" aria-hidden="true" />
                  <p>
                    <span className="font-semibold">{title}.</span>{' '}
                    <span className="text-ink-soft">{text}</span>
                  </p>
                </li>
              ))}
            </ul>
          </section>

          {sections.map((section, index) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="mt-12 scroll-mt-28">
              <h2 id={`${section.id}-title`} className="text-[1.5rem] font-bold leading-tight tracking-[-0.015em]">
                {section.title}
              </h2>
              {section.intro && <p className="mt-4 text-ink-soft">{section.intro}</p>}
              {Array.isArray(section.content) ? (
                <ul className="mt-4 space-y-3">
                  {section.content.map((item) => (
                    <li key={item} className="flex gap-3 text-ink-soft">
                      <span className="mt-[0.7rem] h-1.5 w-1.5 shrink-0 rounded-full bg-ink-mute" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : section.id === 'plans-and-billing' ? (
                <p className="mt-4 text-ink-soft">
                  {t.rich(`sections.${index}.content`, {
                    refunds: (text) => (
                      <Link href={localePath(locale, 'refunds')} className="text-grape-700 underline underline-offset-4">
                        {text}
                      </Link>
                    ),
                  })}
                </p>
              ) : (
                <p className="mt-4 text-ink-soft">{section.content}</p>
              )}
              {section.closing && <p className="mt-4 text-ink-soft">{section.closing}</p>}
              {section.id === 'contact' && <CompanyDetails className="mt-4 space-y-2" />}
            </section>
          ))}

          {(footnote || translationNote) && (
            <div className="mt-14 space-y-3 border-t border-line pt-6 text-[0.9375rem] text-ink-mute">
              {footnote && <p>{footnote}</p>}
              {translationNote && <p>{translationNote}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
