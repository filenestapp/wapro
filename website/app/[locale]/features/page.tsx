import Link from 'next/link';
import type {Metadata} from 'next';
import {useTranslations} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {
  BarChart3,
  BookOpenText,
  CalendarClock,
  Check,
  Chrome,
  ImageIcon,
  Languages,
  ListChecks,
  Megaphone,
  MessageCircleQuestion,
  MessageSquareText,
  Monitor,
  PlugZap,
  Repeat,
  Sparkles,
  Tag,
  UsersRound,
  Workflow,
  Zap,
} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {ReactNode} from 'react';
import CtaBand from '@/components/CtaBand';
import {CHROME_WEB_STORE_URL, createPageMetadata} from '@/lib/seo';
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

const areas = [
  {key: 'reply', icon: MessageSquareText},
  {key: 'contacts', icon: UsersRound},
  {key: 'campaigns', icon: Megaphone},
  {key: 'automation', icon: Workflow},
  {key: 'reports', icon: BarChart3},
] as const;

type AreaKey = (typeof areas)[number]['key'];

const more = [
  {key: 'media', icon: ImageIcon},
  {key: 'todos', icon: ListChecks},
  {key: 'recurring', icon: Repeat},
  {key: 'desktop', icon: Monitor},
] as const;

function FeaturesContent({locale}: {locale: string}) {
  const t = useTranslations('features');
  const cta = useTranslations('homeCta');

  const visuals: Record<AreaKey, ReactNode> = {
    reply: <ReplyVisual />,
    contacts: <ContactsVisual />,
    campaigns: <CampaignVisual />,
    automation: <AutomationVisual />,
    reports: <ReportsVisual locale={locale} />,
  };

  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pb-14 pt-16 sm:px-8 lg:pb-16 lg:pt-24">
        <h1 className="max-w-4xl text-h1 font-bold tracking-[-0.035em]">{t('title')}</h1>
        <p className="mt-6 max-w-[38rem] text-lead text-ink-soft">{t('lead')}</p>
        <div className="mt-9 flex flex-col gap-3 sm:flex-row">
          <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-[3.25rem] px-7">
            <Chrome className="h-5 w-5" aria-hidden="true" />
            {cta('installExtension')}
          </a>
          <Link href={localePath(locale, 'download')} className="btn-secondary min-h-[3.25rem] px-7">
            <Monitor className="h-5 w-5" aria-hidden="true" />
            {cta('downloadDesktop')}
          </Link>
        </div>

        <nav aria-label={t('jump')} className="mt-14 border-t border-line pt-6">
          <ul className="flex flex-wrap gap-2">
            {areas.map(({key, icon: Icon}) => (
              <li key={key}>
                <a
                  href={`#${key}`}
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-[0.9375rem] font-semibold text-ink-soft transition-colors hover:border-grape-200 hover:text-grape-700"
                >
                  <Icon className="h-4 w-4 text-grape-600" aria-hidden="true" />
                  {t(`${key}.nav`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </section>

      <div className="mx-auto max-w-6xl px-5 pb-12 sm:px-8 lg:pb-20">
        {areas.map(({key}, index) => (
          <section
            key={key}
            id={key}
            aria-labelledby={`${key}-title`}
            className="grid scroll-mt-20 grid-cols-1 items-center gap-10 border-t border-line py-14 first:border-t-0 first:pt-4 lg:grid-cols-2 lg:gap-20 lg:py-20 lg:first:pt-8"
          >
            <div className={index % 2 === 1 ? 'lg:order-2' : ''}>
              <h2 id={`${key}-title`} className="text-[clamp(1.75rem,1.3rem+1.4vw,2.5rem)] font-bold leading-[1.08] tracking-[-0.03em]">
                {t(`${key}.title`)}
              </h2>
              <p className="mt-4 max-w-[46ch] text-ink-soft">{t(`${key}.body`)}</p>
              <ul className="mt-6 space-y-2.5">
                {t(`${key}.points`)
                  .split('|')
                  .map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <Check className="mt-1 h-5 w-5 shrink-0 text-leaf" aria-hidden="true" />
                      {point}
                    </li>
                  ))}
              </ul>
            </div>
            <div className="rounded-[1.75rem] bg-paper p-4 sm:p-8" aria-hidden="true">
              {visuals[key]}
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

/* ---- Area visuals: small, product-shaped illustrations built in HTML. ---- */

const toolIcons: LucideIcon[] = [Zap, Languages, Sparkles, BarChart3, PlugZap];

function ReplyVisual() {
  const t = useTranslations('features.reply');
  const shortcuts = ['/hours', '/ship', '/pay'];
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {t('tools')
          .split('|')
          .map((tool, index) => {
            const Icon = toolIcons[index];
            return (
              <span
                key={tool}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ${
                  index === 0 ? 'bg-grape-600 text-white' : 'bg-white text-ink-soft ring-1 ring-line'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tool}
              </span>
            );
          })}
      </div>
      <div className="mt-4 rounded-2xl bg-white p-2 shadow-tile ring-1 ring-line">
        <p className="px-3 pb-1 pt-2 text-xs font-semibold text-ink-mute">{t('savedTitle')}</p>
        {(['saved1', 'saved2', 'saved3'] as const).map((key, index) => (
          <div key={key} className={`flex gap-3 rounded-xl px-3 py-2.5 ${index === 0 ? 'bg-grape-50' : ''}`}>
            <span className="w-14 shrink-0 text-[0.9375rem] font-semibold text-grape-700">{shortcuts[index]}</span>
            <span className="text-[0.9375rem] text-ink-soft">{t(key)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const contactNames = ['Maya Reyes', 'Ravi Kumar', 'Ana Souza', 'Budi Santoso'];
const tagStyles = ['bg-sun text-ink', 'bg-grape-100 text-grape-800', 'bg-mint text-leaf-ink', 'bg-white text-ink ring-1 ring-line'];
const avatarStyles = ['bg-[#FFE3D3] text-[#9A3D12]', 'bg-[#DCEBFF] text-[#1D4E9E]', 'bg-mint text-leaf-ink', 'bg-grape-100 text-grape-800'];

function ContactsVisual() {
  const t = useTranslations('features.contacts');
  const [colName, colTag, colLast] = t('columns').split('|');
  const tags = t('tags').split('|');
  const last = t('lastChat').split('|');
  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-tile ring-1 ring-line">
      <div className="flex justify-end gap-2 border-b border-line p-3">
        <span className="rounded-full px-3 py-1.5 text-sm font-semibold text-ink-soft ring-1 ring-line">{t('export')}</span>
        <span className="rounded-full bg-grape-600 px-3 py-1.5 text-sm font-semibold text-white">{t('import')}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_3.75rem] gap-x-3 px-4 pb-1 pt-3 text-xs font-semibold text-ink-mute">
        <span>{colName}</span>
        <span>{colTag}</span>
        <span className="text-right">{colLast}</span>
      </div>
      <ul>
        {contactNames.map((name, index) => (
          <li
            key={name}
            className="grid grid-cols-[minmax(0,1fr)_auto_3.75rem] items-center gap-x-3 border-t border-line/70 px-4 py-2.5 first:border-t-0"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${avatarStyles[index]}`}>
                {name[0]}
              </span>
              <span className="truncate text-[0.9375rem] font-semibold">{name}</span>
            </span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tagStyles[index]}`}>{tags[index]}</span>
            <span className="text-right text-xs text-ink-mute">{last[index]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CampaignVisual() {
  const t = useTranslations('features.campaigns');
  const template = t.raw('template') as string;
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-4 shadow-tile ring-1 ring-line">
        <p className="text-xs font-semibold text-ink-mute">{t('templateLabel')}</p>
        <p className="mt-2 text-[0.9375rem] leading-relaxed">
          {template.split(/(\{\w+\})/).map((part, index) =>
            /^\{\w+\}$/.test(part) ? (
              <span key={index} className="rounded-md bg-grape-100 px-1.5 py-0.5 font-semibold text-grape-800">
                {part}
              </span>
            ) : (
              <span key={index}>{part}</span>
            ),
          )}
        </p>
      </div>
      <div className="rounded-2xl bg-white p-4 shadow-tile ring-1 ring-line">
        <div className="flex items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2 font-semibold">
            <CalendarClock className="h-4 w-4 shrink-0 text-grape-600" />
            <span className="truncate">{t('campaignName')}</span>
          </p>
          <span className="shrink-0 rounded-full bg-mint px-2.5 py-1 text-xs font-semibold text-leaf-ink">{t('status')}</span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-paper">
          <div className="h-full w-[53%] rounded-full bg-grape-600" />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-sm text-ink-mute">{t('progress')}</span>
          <span className="rounded-full px-3 py-1 text-sm font-semibold text-ink-soft ring-1 ring-line">{t('pause')}</span>
        </div>
      </div>
    </div>
  );
}

function AutomationVisual() {
  const t = useTranslations('features.automation');
  const steps = [
    {label: t('when'), text: t('whenText'), icon: MessageCircleQuestion},
    {label: t('then'), text: t('thenText'), icon: BookOpenText},
    {label: t('and'), text: t('andText'), icon: Tag},
  ];
  return (
    <ol className="relative space-y-3">
      <span className="absolute bottom-8 left-[1.95rem] top-8 border-l-2 border-dashed border-grape-200" />
      {steps.map(({label, text, icon: Icon}, index) => (
        <li key={label} className="relative flex items-center gap-3.5 rounded-2xl bg-white p-4 shadow-tile ring-1 ring-line">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
              index === 1 ? 'bg-grape-600 text-white' : 'bg-grape-50 text-grape-700'
            }`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-grape-700">{label}</span>
            <span className="block text-[0.9375rem] font-semibold">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

const statValues = [1284, 962, 37];
const mood = [
  {share: 62, className: 'bg-leaf'},
  {share: 28, className: 'bg-[#C9C6D6]'},
  {share: 10, className: 'bg-[#F08A7E]'},
];

function ReportsVisual({locale}: {locale: string}) {
  const t = useTranslations('features.reports');
  const format = new Intl.NumberFormat(locale);
  const labels = t('moodLabels').split('|');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {t('stats')
          .split('|')
          .map((label, index) => (
            <div key={label} className="rounded-2xl bg-white p-3 shadow-tile ring-1 ring-line">
              <p className="truncate text-xs font-semibold text-ink-mute">{label}</p>
              <p className="mt-1 font-display text-2xl font-bold tracking-[-0.02em]">{format.format(statValues[index])}</p>
            </div>
          ))}
      </div>
      <div className="rounded-2xl bg-white p-4 shadow-tile ring-1 ring-line">
        <p className="text-xs font-semibold text-ink-mute">{t('mood')}</p>
        <div className="mt-3 flex h-2.5 gap-1 overflow-hidden rounded-full">
          {mood.map(({share, className}) => (
            <span key={share} className={`h-full rounded-full ${className}`} style={{width: `${share}%`}} />
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-soft">
          {mood.map(({share, className}, index) => (
            <li key={share} className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${className}`} />
              {labels[index]} {share}%
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-2xl bg-white p-4 shadow-tile ring-1 ring-line">
        <p className="text-xs font-semibold text-ink-mute">{t('topics')}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {t('topicList')
            .split('|')
            .map((topic, index) => (
              <span
                key={topic}
                className={`rounded-full px-2.5 py-1 text-sm font-semibold ${index === 0 ? 'bg-sun text-ink' : 'bg-paper text-ink-soft'}`}
              >
                {topic}
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}
