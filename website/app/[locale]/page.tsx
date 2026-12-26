import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {Monitor} from 'lucide-react';
import HeroVideo from '@/components/home/HeroVideo';
import FeatureGrid from '@/components/home/FeatureGrid';
import Play from '@/components/Play';
import PlanSummary from '@/components/home/PlanSummary';
import CtaBand from '@/components/CtaBand';
import FaqList from '@/components/FaqList';
import InstallButton from '@/components/InstallButton';
import {localePath} from '@/lib/locale-path';
import {step} from '@/lib/play-step';

export const dynamic = 'force-static';

export default async function HomePage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <HomeContent locale={locale} />;
}

function Ticks({className = ''}: {className?: string}) {
  return (
    <svg viewBox="0 0 18 12" aria-hidden="true" className={`h-3 w-[1.1rem] ${className}`}>
      <path d="m1 6.5 3.2 3.2L10.4 2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m7.6 9.2.5.5 6.2-7.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HomeContent({locale}: {locale: string}) {
  const t = useTranslations('home');
  const cta = useTranslations('homeCta');

  const steps = ['one', 'two', 'three'] as const;
  const faqs = ['1', '2', '3', '4'] as const;
  const teams = ['solo', 'shops', 'services', 'sales'] as const;

  return (
    <>
      {/* Hero: words first, then the product doing the job. */}
      <section className="relative overflow-hidden">
        <div className="mx-auto max-w-5xl px-5 pt-16 text-center sm:px-8 lg:pt-24">
          <h1 className="text-h1 font-bold tracking-[-0.035em]">{t('hero.title')}</h1>
          <p className="mx-auto mt-6 max-w-[38rem] text-lead text-ink-soft">{t('hero.lead')}</p>
          <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
            <InstallButton className="btn-primary min-h-[3.25rem] px-7" />
            <Link href={localePath(locale, 'download')} className="btn-secondary min-h-[3.25rem] px-7 touch:hidden">
              <Monitor className="h-5 w-5" aria-hidden="true" />
              {cta('downloadDesktop')}
            </Link>
          </div>
          <p className="mt-5 text-[0.9375rem] text-ink-mute touch:hidden">{t('hero.note')}</p>
          <p className="mt-5 hidden text-[0.9375rem] text-ink-mute touch:block">{cta('computerNote')}</p>
        </div>

        <div className="relative mt-14 lg:mt-16">
          <div className="absolute inset-x-0 bottom-0 top-[45%] bg-paper" aria-hidden="true" />
          <div className="relative mx-auto max-w-6xl px-4 sm:px-8">
            <HeroVideo locale={locale} />
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="bg-paper pb-20 pt-16 lg:pb-24 lg:pt-24" aria-labelledby="features-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid gap-5 lg:grid-cols-2 lg:items-end lg:gap-16">
            <h2 id="features-title" className="text-h2 font-bold tracking-[-0.03em]">{t('features.title')}</h2>
            <p className="max-w-xl text-lead text-ink-soft lg:pb-1">{t('features.intro')}</p>
          </div>
          <div className="mt-12">
            <FeatureGrid locale={locale} />
          </div>
        </div>
      </section>

      {/* Who it is for: each kind of seller shown by a message it sends. */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-24" aria-labelledby="teams-title">
        <h2 id="teams-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('teams.title')}</h2>
        <div className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
          {teams.map((team, index) => (
            <article key={team} className="flex flex-col">
              <Play className="mb-5 hidden sm:block">
                <p
                  className="play-land w-fit rounded-2xl rounded-tr-md bg-mint px-3.5 py-2.5 text-[0.9375rem] leading-snug shadow-bubble lg:min-h-[6.75rem]"
                  style={step(index)}
                  aria-hidden="true"
                >
                  {t(`teams.${team}.sample`)}
                  <Ticks className="ml-2 inline-block text-[#3B82F6]" />
                </p>
              </Play>
              <h3 className="text-[1.25rem] font-bold leading-tight">{t(`teams.${team}.title`)}</h3>
              <p className="mt-2 text-ink-soft">{t(`teams.${team}.body`)}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Getting started: a real sequence, so it is numbered. */}
      <section className="bg-paper py-20 lg:py-24" aria-labelledby="steps-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 id="steps-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('steps.title')}</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {steps.map((name, index) => (
              <li key={name} className="relative flex gap-4 md:block">
                {index < steps.length - 1 && (
                  <Play className="absolute left-14 right-0 top-5 hidden md:block">
                    <span className="play-grow-x block border-t-2 border-dashed border-grape-200" style={step(index * 4)} aria-hidden="true" />
                  </Play>
                )}
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-grape-600 font-display text-lg font-bold text-white" aria-hidden="true">
                  {index + 1}
                </span>
                <div>
                  <h3 className="text-h3 font-bold md:mt-5">{t(`steps.${name}.title`)}</h3>
                  <p className="mt-2 max-w-[36ch] text-ink-soft">{t(`steps.${name}.body`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Plans in short */}
      <section className="mx-auto max-w-6xl px-5 pt-20 sm:px-8 lg:pt-24" aria-labelledby="plans-title">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <h2 id="plans-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('plans.title')}</h2>
          <Link href={localePath(locale, 'pricing')} className="py-2 font-semibold text-grape-700 underline decoration-grape-200 decoration-2 underline-offset-4 hover:decoration-grape-600">
            {t('plans.link')}
          </Link>
        </div>
        <div className="mt-8">
          <PlanSummary locale={locale} />
        </div>
        <p className="mt-5 text-[0.9375rem] text-ink-mute">{t('plans.note')}</p>
      </section>

      {/* What people ask before they install */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-24" aria-labelledby="faq-title">
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <h2 id="faq-title" className="text-h2 font-bold tracking-[-0.03em]">{t('faq.title')}</h2>
          <FaqList items={faqs.map((n) => ({question: t(`faq.q${n}`), answer: t(`faq.a${n}`)}))} />
        </div>
      </section>

      {/* Closing */}
      <CtaBand
        locale={locale}
        title={t('closing.title')}
        body={t('closing.body')}
        extraLink={{href: localePath(locale, 'pricing'), label: t('closing.pricing')}}
      />
    </>
  );
}
