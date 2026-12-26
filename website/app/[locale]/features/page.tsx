import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {
  Check,
  ImageIcon,
  ListChecks,
  Monitor,
  Repeat,
} from 'lucide-react';
import CtaBand from '@/components/CtaBand';
import InstallButton from '@/components/InstallButton';
import PlanBadge from '@/components/PlanBadge';
import ReplyTabs from '@/components/ReplyTabs';
import SectionNav from '@/components/SectionNav';
import Shot from '@/components/Shot';
import {AREA_PLANS, MORE_PLANS} from '@/lib/feature-plans';
import {createPageMetadata} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';

export const dynamic = 'force-static';

export async function generateMetadata({params}: {params: Promise<{locale: string}>}): Promise<Metadata> {
  const {locale} = await params;
  const t = await getTranslations({locale, namespace: 'features'});
  return createPageMetadata({
    locale,
    path: 'features',
    localized: true,
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function FeaturesPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  return <FeaturesContent locale={locale} />;
}

const areas = ['reply', 'contacts', 'campaigns', 'automation', 'reports'] as const;

const more = [
  {key: 'media', icon: ImageIcon},
  {key: 'todos', icon: ListChecks},
  {key: 'recurring', icon: Repeat},
  {key: 'desktop', icon: Monitor},
] as const;

function FeaturesContent({locale}: {locale: string}) {
  const t = useTranslations('features');
  const cta = useTranslations('homeCta');

  const navItems = areas.map((key) => ({id: key, name: t(`${key}.nav`)}));

  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pb-14 pt-16 sm:px-8 lg:pb-16 lg:pt-24">
        <h1 className="max-w-4xl text-h1 font-bold tracking-[-0.035em]">{t('title')}</h1>
        <p className="mt-6 max-w-[38rem] text-lead text-ink-soft">{t('lead')}</p>
        <div className="mt-9 flex flex-col gap-3 sm:flex-row">
          <InstallButton className="btn-primary min-h-[3.25rem] px-7" />
          <Link href={localePath(locale, 'download')} className="btn-secondary min-h-[3.25rem] px-7 touch:hidden">
            <Monitor className="h-5 w-5" aria-hidden="true" />
            {cta('downloadDesktop')}
          </Link>
        </div>
      </section>

      <SectionNav label={t('jump')} items={navItems} />

      <div className="mx-auto max-w-6xl px-5 pb-12 pt-6 sm:px-8 lg:pb-20">
        {areas.map((key, index) => (
          <section
            key={key}
            id={key}
            aria-labelledby={`${key}-title`}
            className="grid scroll-mt-32 grid-cols-1 items-center gap-10 border-t border-line py-14 first:border-t-0 first:pt-4 lg:grid-cols-2 lg:gap-20 lg:py-20 lg:first:pt-8"
          >
            <div className={index % 2 === 1 ? 'lg:order-2' : ''}>
              <PlanBadge plan={AREA_PLANS[key].plan} className="mb-4" />
              <h2 id={`${key}-title`} className="text-[clamp(1.75rem,1.3rem+1.4vw,2.5rem)] font-bold leading-[1.08] tracking-[-0.03em]">
                {t(`${key}.title`)}
              </h2>
              <p className="mt-4 max-w-[46ch] text-ink-soft">{t(`${key}.body`)}</p>
              <ul className="mt-6 space-y-2.5">
                {t(`${key}.points`)
                  .split('|')
                  .map((point, pointIndex) => {
                    const plan = AREA_PLANS[key].points[pointIndex];
                    return (
                      <li key={point} className="flex items-start gap-2.5">
                        <Check className="mt-1 h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
                        <span>
                          {point}{' '}
                          {plan && plan !== AREA_PLANS[key].plan && <PlanBadge plan={plan} className="align-middle" />}
                        </span>
                      </li>
                    );
                  })}
              </ul>
              {t.has(`${key}.planNote`) && <p className="mt-5 max-w-[46ch] text-[0.9375rem] text-ink-mute">{t(`${key}.planNote`)}</p>}
            </div>
            <div>
              <div className="rounded-[1.75rem] bg-paper p-4 sm:p-8">
                {key === 'reply' ? <ReplyTabs /> : <Shot name={key} locale={locale} alt={t(`${key}.shot`)} />}
              </div>
              {index === 0 && <p className="mt-4 text-center text-sm text-ink-mute">{t('picturesNote')}</p>}
            </div>
          </section>
        ))}
      </div>

      <section className="bg-paper py-20 lg:py-24" aria-labelledby="more-title">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <h2 id="more-title" className="text-h2 font-bold tracking-[-0.03em]">{t('more.title')}</h2>
          <ul className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {more.map(({key, icon: Icon}) => (
              <li key={key}>
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-grape-600 shadow-tile">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-5 text-[1.25rem] font-bold leading-tight">{t(`more.${key}.title`)}</h3>
                <p className="mt-2 text-ink-soft">{t(`more.${key}.body`)}</p>
                <PlanBadge plan={MORE_PLANS[key]} className="mt-3" />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="pt-20 lg:pt-28">
        <CtaBand locale={locale} title={t('closing.title')} body={t('closing.body')} />
      </div>
    </>
  );
}
