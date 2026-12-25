import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {Monitor, Plus} from 'lucide-react';
import CtaBand from '@/components/CtaBand';
import PricingPlans from '@/components/PricingPlans';
import {createPageMetadata, localizedPageUrl} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';
import {EXTRA_SEAT_AMOUNTS, EXTRA_SEAT_PRICES, PLANS} from '@/lib/plans';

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

const faqs = ['1', '2', '3', '4', '5', '6', '7'] as const;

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
    url: localizedPageUrl(locale, 'pricing'),
    offers: PLANS.flatMap((plan) => {
      const billing = [{price: plan.priceMonthly, duration: 'P1M', label: t('billing.monthly')}];
      if (plan.priceYearly > 0) billing.push({price: plan.priceYearly, duration: 'P1Y', label: t('billing.yearly')});
      return billing.map(({price, duration, label}) => ({
        '@type': 'Offer',
        name: plan.priceYearly > 0 ? `${t(`${plan.code}.name`)} (${label})` : t(`${plan.code}.name`),
        price: String(price),
        priceCurrency: 'USD',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: String(price),
          priceCurrency: 'USD',
          billingDuration: duration,
        },
        url: localizedPageUrl(locale, 'pricing'),
      }));
    }),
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
        <PricingPlans />

        <p className="mt-8 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-ink-soft">
          <Monitor className="h-5 w-5 text-grape-600" aria-hidden="true" />
          {t('desktopNote')}
          <Link
            href={localePath(locale, 'download')}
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
                <p className="wa-detail-content pb-5 pr-12 text-ink-soft">{t(`faq.a${n}`, {...EXTRA_SEAT_PRICES, ...EXTRA_SEAT_AMOUNTS})}</p>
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
