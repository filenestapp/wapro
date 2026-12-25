import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {Check, Chrome, Monitor, ShieldCheck} from 'lucide-react';
import HeroScene from '@/components/home/HeroScene';
import FeatureGrid from '@/components/home/FeatureGrid';
import CtaBand from '@/components/CtaBand';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';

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
  const teams = ['shops', 'services', 'sales', 'schools'] as const;

  return (
    <>
      {/* Hero: words first, then the product doing the job. */}
      <section className="relative overflow-hidden">
        <div className="mx-auto max-w-5xl px-5 pt-16 text-center sm:px-8 lg:pt-24">
          <h1 className="text-h1 font-bold tracking-[-0.035em]">{t('hero.title')}</h1>
          <p className="mx-auto mt-6 max-w-[38rem] text-lead text-ink-soft">{t('hero.lead')}</p>
          <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-[3.25rem] px-7">
              <Chrome className="h-5 w-5" aria-hidden="true" />
              {cta('installExtension')}
            </a>
            <Link href={localePath(locale, 'download')} className="btn-secondary min-h-[3.25rem] px-7">
              <Monitor className="h-5 w-5" aria-hidden="true" />
              {cta('downloadDesktop')}
            </Link>
          </div>
          <p className="mt-5 text-[0.9375rem] text-ink-mute">{t('hero.note')}</p>
        </div>

        <div className="relative mt-14 lg:mt-16">
          <div className="absolute inset-x-0 bottom-0 top-[45%] bg-paper" aria-hidden="true" />
          <div className="relative mx-auto max-w-6xl px-4 sm:px-8">
            <HeroScene />
          </div>
        </div>
      </section>

      {/* Product demo walkthrough */}
      <section className="bg-paper pt-16 lg:pt-24" aria-labelledby="demo-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="demo-title" className="text-h3 font-bold tracking-[-0.02em] text-ink sm:text-[1.75rem]">
              {t('demo.title')}
            </h2>
            <p className="mt-2 text-ink-soft">{t('demo.subtitle')}</p>
          </div>
          <div className="mt-8 overflow-hidden rounded-[1.5rem] border border-line bg-white shadow-window">
            <div className="flex h-10 items-center gap-2 border-b border-line bg-paper px-4" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#E3E1EA]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#E3E1EA]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#E3E1EA]" />
              <span className="ml-2 text-xs font-medium text-ink-mute">{t('demo.caption')}</span>
            </div>
            <video
              controls
              playsInline
              preload="metadata"
              poster="/demo/wa-pro-whatsapp-demo-poster.png"
              aria-label={t('demo.label')}
              className="block aspect-video w-full bg-ink object-cover"
            >
              <source src="/demo/wa-pro-whatsapp-demo.mp4" type="video/mp4" />
            </video>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="bg-paper pb-24 pt-20 lg:pb-32 lg:pt-28" aria-labelledby="features-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid gap-5 lg:grid-cols-2 lg:items-end lg:gap-16">
            <h2 id="features-title" className="text-h2 font-bold tracking-[-0.03em]">{t('features.title')}</h2>
            <p className="max-w-xl text-lead text-ink-soft lg:pb-1">{t('features.intro')}</p>
          </div>
          <div className="mt-12">
            <FeatureGrid />
          </div>
        </div>
      </section>

      {/* Two ways to use it */}
      <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32" aria-labelledby="apps-title">
        <div className="max-w-2xl">
          <h2 id="apps-title" className="text-h2 font-bold tracking-[-0.03em]">{t('apps.title')}</h2>
          <p className="mt-4 text-lead text-ink-soft">{t('apps.intro')}</p>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          <article className="flex flex-col rounded-[1.75rem] border border-line bg-white p-7 shadow-tile sm:p-9">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-grape-50 text-grape-600">
              <Chrome className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-6 text-[1.75rem] font-bold leading-tight tracking-[-0.02em]">{t('apps.chrome.title')}</h3>
            <p className="mt-3 max-w-[40ch] text-ink-soft">{t('apps.chrome.body')}</p>
            <ul className="mt-6 space-y-2.5">
              {(['point1', 'point2'] as const).map((point) => (
                <li key={point} className="flex items-center gap-2.5">
                  <Check className="h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
                  {t(`apps.chrome.${point}`)}
                </li>
              ))}
            </ul>
            <div className="mt-auto pt-9">
              <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary">
                {cta('installExtension')}
              </a>
            </div>
          </article>

          <article className="flex flex-col rounded-[1.75rem] bg-ink p-7 text-white sm:p-9">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-mint-strong">
              <Monitor className="h-6 w-6" aria-hidden="true" />
            </span>
            <h3 className="mt-6 text-[1.75rem] font-bold leading-tight tracking-[-0.02em]">{t('apps.desktop.title')}</h3>
            <p className="mt-3 max-w-[40ch] text-white/75">{t('apps.desktop.body')}</p>
            <ul className="mt-6 space-y-2.5">
              {(['point1', 'point2'] as const).map((point) => (
                <li key={point} className="flex items-center gap-2.5">
                  <Check className="h-5 w-5 shrink-0 text-mint-strong" aria-hidden="true" />
                  {t(`apps.desktop.${point}`)}
                </li>
              ))}
            </ul>
            <div className="mt-auto pt-9">
              <Link href={localePath(locale, 'download')} className="btn bg-white text-ink hover:bg-mint">
                {cta('downloadDesktop')}
              </Link>
            </div>
          </article>
        </div>
      </section>

      {/* Getting started: a real sequence, so it is numbered. */}
      <section className="bg-paper py-24 lg:py-28" aria-labelledby="steps-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 id="steps-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('steps.title')}</h2>
          <ol className="relative mt-14 grid gap-10 md:grid-cols-3 md:gap-8">
            {steps.map((step, index) => (
              <li key={step} className="relative">
                {index < steps.length - 1 && (
                  <span className="absolute left-16 right-2 top-6 hidden border-t-2 border-dashed border-grape-200 md:block" aria-hidden="true" />
                )}
                <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-grape-600 font-display text-xl font-bold text-white" aria-hidden="true">
                  {index + 1}
                </span>
                <h3 className="mt-6 text-h3 font-bold">{t(`steps.${step}.title`)}</h3>
                <p className="mt-2 max-w-[34ch] text-ink-soft">{t(`steps.${step}.body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Who it is for: each team shown by the message it sends most. */}
      <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32" aria-labelledby="teams-title">
        <h2 id="teams-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('teams.title')}</h2>
        <div className="mt-12 grid gap-4 sm:grid-cols-2">
          {teams.map((team) => (
            <article key={team} className="rounded-[1.75rem] border border-line bg-white p-6 shadow-tile sm:p-7">
              <div className="rounded-[1.25rem] bg-paper p-4" aria-hidden="true">
                <p className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-tr-md bg-mint px-3.5 py-2 text-[0.9375rem] shadow-bubble">
                  {t(`teams.${team}.sample`)}
                  <span className="ml-2 inline-flex translate-y-0.5 items-center gap-1 text-[0.6875rem] text-ink-mute">
                    09:30
                    <Ticks className="text-[#3B82F6]" />
                  </span>
                </p>
              </div>
              <h3 className="mt-6 text-[1.375rem] font-bold leading-tight">{t(`teams.${team}.title`)}</h3>
              <p className="mt-2 text-ink-soft">{t(`teams.${team}.body`)}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Closing */}
      <CtaBand
        locale={locale}
        title={t('closing.title')}
        body={t('closing.body')}
        extraLink={{href: localePath(locale, 'pricing'), label: t('closing.pricing')}}
      >
        <p className="mt-10 flex max-w-2xl items-start gap-2.5 text-[0.9375rem] text-white/75">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          {t('closing.privacy')}
        </p>
      </CtaBand>
    </>
  );
}
