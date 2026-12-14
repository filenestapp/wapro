import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {Check, Chrome, Monitor, ShieldCheck} from 'lucide-react';
import HeroChat from '@/components/home/HeroChat';
import FeatureTour from '@/components/home/FeatureTour';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';

export const dynamic = 'force-static';

function CtaPair({locale, size = 'lg'}: {locale: string; size?: 'lg' | 'md'}) {
  const t = useTranslations('homeCta');
  const extra = size === 'md' ? '' : 'min-h-14 px-7 text-lg';
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className={`btn-primary ${extra}`}>
        <Chrome className="h-5 w-5" aria-hidden="true" />
        {t('installExtension')}
      </a>
      <Link href={`/${locale}/download`} className={`btn-secondary ${extra}`}>
        <Monitor className="h-5 w-5" aria-hidden="true" />
        {t('downloadDesktop')}
      </Link>
    </div>
  );
}

export default async function HomePage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <HomeContent locale={locale} />;
}

function HomeContent({locale}: {locale: string}) {
  const t = useTranslations('home');

  const steps = ['one', 'two', 'three'] as const;
  const teams = ['shops', 'services', 'sales', 'schools'] as const;

  return (
    <>
      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-12 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:pb-28 lg:pt-20">
        <div>
          <h1 className="text-h1 font-extrabold tracking-[-0.02em]">{t('hero.title')}</h1>
          <p className="mt-6 max-w-[36rem] text-lead text-ink-soft">{t('hero.lead')}</p>
          <div className="mt-9">
            <CtaPair locale={locale} />
          </div>
          <p className="mt-5 max-w-[34rem] text-[0.9375rem] text-ink-mute">{t('hero.note')}</p>
        </div>
        <HeroChat />
      </section>

      {/* Feature tour */}
      <section className="bg-grape-100/60 py-20 lg:py-28" aria-labelledby="tour-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="max-w-2xl">
            <h2 id="tour-title" className="text-h2 font-extrabold tracking-[-0.015em]">{t('tour.title')}</h2>
            <p className="mt-4 text-lead text-ink-soft">{t('tour.intro')}</p>
          </div>
          <div className="mt-10">
            <FeatureTour />
          </div>
        </div>
      </section>

      {/* Two ways to use it */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-28" aria-labelledby="apps-title">
        <div className="max-w-2xl">
          <h2 id="apps-title" className="text-h2 font-extrabold tracking-[-0.015em]">{t('apps.title')}</h2>
          <p className="mt-4 text-lead text-ink-soft">{t('apps.intro')}</p>
        </div>
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          {([
            {key: 'chrome', icon: Chrome, tone: 'bg-white', href: CHROME_WEB_STORE_URL, external: true, cta: 'installExtension', button: 'btn-primary'},
            {key: 'desktop', icon: Monitor, tone: 'bg-mint', href: `/${locale}/download`, external: false, cta: 'downloadDesktop', button: 'btn-secondary'},
          ] as const).map((app) => {
            const Icon = app.icon;
            return (
              <article key={app.key} className={`flex flex-col rounded-panel p-7 sm:p-9 ${app.tone}`}>
                <Icon className="h-9 w-9 text-grape-600" aria-hidden="true" />
                <h3 className="mt-5 text-[1.75rem] font-extrabold leading-tight">{t(`apps.${app.key}.title`)}</h3>
                <p className="mt-3 max-w-[40ch] text-ink-soft">{t(`apps.${app.key}.body`)}</p>
                <ul className="mt-5 space-y-2">
                  {(['point1', 'point2'] as const).map((point) => (
                    <li key={point} className="flex items-center gap-2.5">
                      <Check className="h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
                      {t(`apps.${app.key}.${point}`)}
                    </li>
                  ))}
                </ul>
                <div className="mt-8">
                  {app.external ? (
                    <a href={app.href} target="_blank" rel="noopener noreferrer" className={app.button}>
                      <HomeCtaLabel name={app.cta} />
                    </a>
                  ) : (
                    <Link href={app.href} className={app.button}>
                      <HomeCtaLabel name={app.cta} />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Getting started: a real sequence, so it is numbered. */}
      <section className="border-y border-line bg-white py-20 lg:py-24" aria-labelledby="steps-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 id="steps-title" className="max-w-2xl text-h2 font-extrabold tracking-[-0.015em]">{t('steps.title')}</h2>
          <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
            {steps.map((step, index) => (
              <li key={step} className="relative">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-grape-600 font-display text-xl font-extrabold text-white" aria-hidden="true">
                  {index + 1}
                </span>
                <h3 className="mt-5 text-h3 font-bold">{t(`steps.${step}.title`)}</h3>
                <p className="mt-2 max-w-[34ch] text-ink-soft">{t(`steps.${step}.body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Who it is for */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-28" aria-labelledby="teams-title">
        <h2 id="teams-title" className="max-w-2xl text-h2 font-extrabold tracking-[-0.015em]">{t('teams.title')}</h2>
        <dl className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2">
          {teams.map((team) => (
            <div key={team} className="border-l-4 border-grape-200 pl-5">
              <dt className="font-display text-[1.375rem] font-bold">{t(`teams.${team}.title`)}</dt>
              <dd className="mt-1.5 max-w-[42ch] text-ink-soft">{t(`teams.${team}.body`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Closing */}
      <section className="px-5 pb-20 sm:px-8 lg:pb-28" aria-labelledby="closing-title">
        <div className="mx-auto max-w-6xl rounded-[2.25rem] bg-grape-600 px-7 py-14 text-white sm:px-12 lg:px-16 lg:py-20">
          <h2 id="closing-title" className="max-w-2xl text-h2 font-extrabold tracking-[-0.015em] text-white">{t('closing.title')}</h2>
          <p className="mt-4 max-w-xl text-lead text-grape-50">{t('closing.body')}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn min-h-14 bg-white px-7 text-lg text-grape-700 hover:bg-grape-50">
              <Chrome className="h-5 w-5" aria-hidden="true" />
              <HomeCtaLabel name="installExtension" />
            </a>
            <Link href={`/${locale}/download`} className="btn min-h-14 border-2 border-white/40 px-7 text-lg text-white hover:border-white">
              <Monitor className="h-5 w-5" aria-hidden="true" />
              <HomeCtaLabel name="downloadDesktop" />
            </Link>
            <Link href={`/${locale}/pricing`} className="px-2 py-3 font-semibold text-white underline decoration-white/40 decoration-2 underline-offset-4 hover:decoration-white sm:ml-2">
              {t('closing.pricing')}
            </Link>
          </div>
          <p className="mt-10 flex max-w-2xl items-start gap-2.5 text-[0.9375rem] text-grape-100">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            {t('closing.privacy')}
          </p>
        </div>
      </section>
    </>
  );
}

function HomeCtaLabel({name}: {name: 'installExtension' | 'downloadDesktop'}) {
  const t = useTranslations('homeCta');
  return <>{t(name)}</>;
}
