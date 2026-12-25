import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {
  Chrome,
  Eye,
  KeyRound,
  ListPlus,
  PackageSearch,
  PanelTop,
  PlugZap,
  Sparkles,
  ToggleRight,
  UserRound,
} from 'lucide-react';
import CtaBand from '@/components/CtaBand';
import {CHROME_WEB_STORE_URL, createPageMetadata} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';

export const dynamic = 'force-static';

export async function generateMetadata({params}: {params: Promise<{locale: string}>}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'plugins'});
  return createPageMetadata({
    locale,
    path: 'plugins',
    localized: true,
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function PluginsPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <PluginsContent locale={locale} />;
}

const uses = [
  {key: 'orders', icon: PackageSearch},
  {key: 'tasks', icon: ListPlus},
  {key: 'ai', icon: Sparkles},
  {key: 'context', icon: UserRound},
] as const;

const steps = ['one', 'two', 'three', 'four'] as const;

const controls = [
  {key: 'scope', icon: Eye},
  {key: 'position', icon: PanelTop},
  {key: 'credentials', icon: KeyRound},
  {key: 'toggle', icon: ToggleRight},
] as const;

function PluginsContent({locale}: {locale: string}) {
  const t = useTranslations('plugins');
  const cta = useTranslations('homeCta');

  return (
    <>
      <section className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-5 pb-20 pt-16 sm:px-8 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pb-28 lg:pt-24">
        <div>
          <h1 className="text-[clamp(2.4rem,1.6rem+2.2vw,3.5rem)] font-bold leading-[1.02] tracking-[-0.035em]">{t('title')}</h1>
          <p className="mt-6 max-w-[36rem] text-lead text-ink-soft">{t('lead')}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-[3.25rem] px-7">
              <Chrome className="h-5 w-5" aria-hidden="true" />
              {cta('installExtension')}
            </a>
            <Link href={localePath(locale, 'features')} className="btn-secondary min-h-[3.25rem] px-7">
              {t('seeFeatures')}
            </Link>
          </div>
        </div>
        <PluginScene />
      </section>

      <section className="bg-paper py-24 lg:py-28" aria-labelledby="uses-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 id="uses-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('uses.title')}</h2>
          <div className="mt-12 grid gap-4 sm:grid-cols-2">
            {uses.map(({key, icon: Icon}) => (
              <article key={key} className="rounded-[1.75rem] border border-line bg-white p-6 shadow-tile sm:p-7">
                <div className="rounded-[1.25rem] bg-paper p-4" aria-hidden="true">
                  <p className="flex w-fit max-w-full items-center gap-2 rounded-xl bg-white px-3.5 py-2.5 text-[0.9375rem] font-semibold shadow-tile ring-1 ring-line">
                    <Icon className="h-4 w-4 shrink-0 text-grape-600" />
                    <span className="min-w-0">{t(`uses.${key}.example`)}</span>
                  </p>
                </div>
                <h3 className="mt-6 text-[1.375rem] font-bold leading-tight">{t(`uses.${key}.title`)}</h3>
                <p className="mt-2 text-ink-soft">{t(`uses.${key}.body`)}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Setting a plugin up is a real sequence, so it is numbered. */}
      <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32" aria-labelledby="steps-title">
        <h2 id="steps-title" className="max-w-2xl text-h2 font-bold tracking-[-0.03em]">{t('steps.title')}</h2>
        <ol className="mt-14 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
          {steps.map((step, index) => (
            <li key={step} className="relative">
              {index < steps.length - 1 && (
                <span className="absolute left-16 right-2 top-6 hidden border-t-2 border-dashed border-grape-200 lg:block" aria-hidden="true" />
              )}
              <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-grape-600 font-display text-xl font-bold text-white" aria-hidden="true">
                {index + 1}
              </span>
              <h3 className="mt-6 text-h3 font-bold">{t(`steps.${step}.title`)}</h3>
              <p className="mt-2 text-ink-soft">{t(`steps.${step}.body`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-paper py-24 lg:py-28" aria-labelledby="control-title">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-5 sm:px-8 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
          <ConfigPanel />
          <div className="lg:order-first">
            <h2 id="control-title" className="text-h2 font-bold tracking-[-0.03em]">{t('control.title')}</h2>
            <ul className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2">
              {controls.map(({key, icon: Icon}) => (
                <li key={key}>
                  <Icon className="h-5 w-5 text-grape-600" aria-hidden="true" />
                  <h3 className="mt-3 text-[1.1875rem] font-bold leading-tight">{t(`control.${key}.title`)}</h3>
                  <p className="mt-1.5 text-ink-soft">{t(`control.${key}.body`)}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <div className="pt-20 lg:pt-28">
        <CtaBand
          locale={locale}
          title={t('closing.title')}
          body={t('closing.body')}
          extraLink={{href: localePath(locale, 'pricing'), label: t('closing.pricing')}}
        />
      </div>
    </>
  );
}

/** A WhatsApp chat header with two plugin buttons; the first one has just returned a result. */
function PluginScene() {
  const t = useTranslations('plugins.scene');
  const rows = t('rows').split('|');
  const values = t('values').split('|');

  return (
    <figure aria-label={t('label')} className="rounded-[2rem] bg-paper p-3 sm:p-6">
      <div aria-hidden="true" className="overflow-hidden rounded-[1.25rem] bg-white shadow-window ring-1 ring-line">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-[#F7F7F9] px-4 py-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFE3D3] font-semibold text-[#9A3D12]">M</span>
          <div className="mr-auto min-w-0">
            <p className="font-semibold leading-tight">Maya Reyes</p>
            <p className="text-xs text-leaf">{t('online')}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-grape-600 px-3 py-1.5 text-sm font-semibold text-white">
              <PlugZap className="h-3.5 w-3.5" />
              {t('plugin1')}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-ink-soft ring-1 ring-line">
              <PlugZap className="h-3.5 w-3.5" />
              {t('plugin2')}
            </span>
          </div>
        </div>

        <div className="space-y-4 bg-[#F7F6F3] p-4 sm:p-5">
          <p className="w-fit max-w-[85%] rounded-2xl rounded-tl-md bg-white px-3.5 py-2 text-[0.9375rem] shadow-bubble">
            {t('customerMsg')}
            <span className="ml-2 text-[0.6875rem] text-ink-mute">10:41</span>
          </p>

          <div className="ml-auto w-full max-w-[19rem] rounded-2xl bg-white p-4 shadow-tile ring-2 ring-grape-200">
            <p className="flex items-center gap-2 font-semibold">
              <PackageSearch className="h-4 w-4 text-grape-600" />
              {t('resultTitle')}
            </p>
            <dl className="mt-3 space-y-2">
              {rows.map((row, index) => (
                <div key={row} className="flex items-center justify-between gap-4 text-[0.9375rem]">
                  <dt className="text-ink-mute">{row}</dt>
                  <dd className={index === 0 ? 'rounded-full bg-mint px-2.5 py-0.5 text-sm font-semibold text-leaf-ink' : 'font-semibold'}>
                    {values[index]}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 border-t border-line pt-3 text-xs text-ink-mute">{t('source')}</p>
          </div>
        </div>
      </div>
    </figure>
  );
}

/** The plugin's own settings, as they look in WA Pro. */
function ConfigPanel() {
  const t = useTranslations('plugins.control');
  const labels = t('labels').split('|');
  const values = [...t('values').split('|'), 'https://api.yourshop.com/orders'];

  return (
    <div aria-hidden="true" className="rounded-[1.75rem] border border-line bg-white p-5 shadow-tile sm:p-7">
      <div className="flex items-center justify-between gap-4">
        <p className="flex items-center gap-2.5 text-[1.125rem] font-bold">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-grape-600 text-white">
            <PlugZap className="h-4 w-4" />
          </span>
          {t('panelTitle')}
        </p>
        <span className="flex items-center gap-2 text-sm font-semibold text-leaf-ink">
          {t('on')}
          <span className="flex h-6 w-11 items-center rounded-full bg-leaf p-0.5">
            <span className="ml-auto h-5 w-5 rounded-full bg-white shadow-tile" />
          </span>
        </span>
      </div>
      <dl className="mt-6 divide-y divide-line rounded-2xl bg-paper px-4">
        {labels.map((label, index) => (
          <div key={label} className="flex items-center justify-between gap-4 py-3.5">
            <dt className="shrink-0 text-sm text-ink-mute">{label}</dt>
            <dd className="min-w-0 truncate text-right text-[0.9375rem] font-semibold">{values[index]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
