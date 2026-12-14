import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {Check, Monitor, Plus} from 'lucide-react';
import CtaBand from '@/components/CtaBand';
import {CHROME_WEB_STORE_URL, createPageMetadata, SITE_ORIGIN} from '@/lib/seo';

export const dynamic = 'force-static';

export async function generateMetadata({params}: {params: Promise<{locale: string}>}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'pricing'});
  return createPageMetadata({
    locale,
    path: 'pricing',
    localized: true,
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

// Prices are set here, not in the translations, so every locale shows the same USD amounts.
const plans = [
  {key: 'free', price: 0, featured: false},
  {key: 'pro', price: 19, featured: true},
  {key: 'business', price: 49, featured: false},
] as const;

const faqs = ['1', '2', '3', '4'] as const;

export default async function PricingPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  const t = await getTranslations({locale, namespace: 'pricing'});

  const softwareApplicationSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'WA Pro',
    description: t('metaDescription'),
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Chrome, Windows, macOS',
    url: `${SITE_ORIGIN}/${locale}/pricing`,
    offers: plans.map((plan) => ({
      '@type': 'Offer',
      name: t(`${plan.key}.name`),
      price: String(plan.price),
      priceCurrency: 'USD',
      url: `${SITE_ORIGIN}/${locale}/pricing`,
    })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify(softwareApplicationSchema)}} />
      <PricingContent locale={locale} />
    </>
  );
}

function PricingContent({locale}: {locale: string}) {
  const t = useTranslations('pricing');

  return (
    <>
      <section className="mx-auto max-w-4xl px-5 pb-12 pt-16 text-center sm:px-8 lg:pb-16 lg:pt-24">
        <h1 className="text-h1 font-bold tracking-[-0.035em]">{t('title')}</h1>
        <p className="mx-auto mt-6 max-w-[36rem] text-lead text-ink-soft">{t('lead')}</p>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-8" aria-label={t('metaTitle')}>
        <div className="grid items-start gap-4 lg:grid-cols-3">
          {plans.map((plan) => (
            <article
              key={plan.key}
              className={`relative flex h-full flex-col rounded-[1.75rem] bg-white p-7 sm:p-8 ${
                plan.featured ? 'shadow-window ring-2 ring-grape-600' : 'border border-line shadow-tile'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[1.5rem] font-bold leading-tight">{t(`${plan.key}.name`)}</h2>
                {plan.featured && (
                  <span className="rounded-full bg-sun px-3 py-1 text-sm font-semibold text-ink">{t('popular')}</span>
                )}
              </div>
              <p className="mt-2 min-h-[3.3em] text-ink-soft">{t(`${plan.key}.description`)}</p>
              <p className="mt-6 flex items-baseline gap-1">
                <span className="font-display text-[3.5rem] font-bold leading-none tracking-[-0.04em]">${plan.price}</span>
                <span className="text-ink-mute">{t('perMonth')}</span>
              </p>
              <a
                href={CHROME_WEB_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`mt-7 w-full ${plan.featured ? 'btn-primary' : 'btn-secondary'}`}
              >
                {t(`${plan.key}.cta`)}
              </a>
              <ul className="mt-7 space-y-3 border-t border-line pt-6">
                {t(`${plan.key}.features`)
                  .split('|')
                  .map((feature) => (
                    <li key={feature} className="flex items-start gap-2.5 text-[0.9375rem]">
                      <Check className="mt-0.5 h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
                      {feature}
                    </li>
                  ))}
              </ul>
            </article>
          ))}
        </div>

        <p className="mt-8 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-ink-soft">
          <Monitor className="h-5 w-5 text-grape-600" aria-hidden="true" />
          {t('desktopNote')}
          <Link
            href={`/${locale}/download`}
            className="font-semibold text-grape-700 underline decoration-grape-200 decoration-2 underline-offset-4 hover:decoration-grape-600"
          >
            {t('desktopLink')}
          </Link>
        </p>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8 lg:mt-32" aria-labelledby="faq-title">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <h2 id="faq-title" className="text-h2 font-bold tracking-[-0.03em]">{t('faqTitle')}</h2>
          <div className="space-y-3">
            {faqs.map((n) => (
              <details key={n} className="wa-details rounded-[1.25rem] border border-line bg-white px-5 shadow-tile sm:px-6">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[1.0625rem] font-semibold">
                  {t(`faq.q${n}`)}
                  <span className="wa-chevron flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-paper text-grape-700">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </span>
                </summary>
                <p className="wa-detail-content pb-5 pr-12 text-ink-soft">{t(`faq.a${n}`)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <div className="pt-24 lg:pt-32">
        <CtaBand locale={locale} title={t('closing.title')} body={t('closing.body')} />
      </div>
    </>
  );
}
