import Image from 'next/image';
import Link from 'next/link';
import {useLocale} from 'next-intl';
import type {Metadata} from 'next';
import {createPageMetadata} from '@/lib/seo';
import {
  ArrowRight,
  BarChart3,
  BookOpenText,
  Bot,
  CalendarClock,
  CheckCircle2,
  FileText,
  Languages,
  Megaphone,
  MessageSquareText,
  PhoneCall,
  PlugZap,
  Tags,
  Upload,
  UsersRound,
  Workflow,
} from 'lucide-react';

export const dynamic = 'force-static';

export async function generateMetadata({
  params,
}: {
  params: Promise<{locale: string}>;
}): Promise<Metadata> {
  const {locale} = await params;
  return createPageMetadata({
    locale,
    path: 'features',
    title: 'Features - Wapro.ai',
    description: 'Explore WA Pro features for WhatsApp Web: contact operations, bulk messaging, templates, AI tools, workflows, plugins, and analytics.',
  });
}

const featureSystems = [
  {
    icon: MessageSquareText,
    title: 'Assistant inside WhatsApp Web',
    description: 'Keep high-frequency actions in the chat: quick replies, translation, AI assistant, AI analysis, plugins, and settings.',
    points: ['Chat-side action buttons', 'Language selector and translation', 'AI assistant and analysis entry points'],
    image: '/mock-screenshots/assistant-cartoon.png',
  },
  {
    icon: UsersRound,
    title: 'Contacts, tags, labels, and imports',
    description: 'Turn WhatsApp contacts into an organized workspace without moving the conversation out of WhatsApp Web.',
    points: ['WhatsApp contact sync', 'Custom tags and WhatsApp labels', 'CSV import, export, and batch operations'],
    image: '/mock-screenshots/contacts-cartoon.png',
  },
  {
    icon: Megaphone,
    title: 'Bulk messaging and templates',
    description: 'Build personalized campaigns with reusable templates, placeholders, media, schedules, and delivery history.',
    points: ['Text, media, list, and event messages', 'Placeholders and random variations', 'Campaign pause, resume, and history'],
    image: '/mock-screenshots/bulk-cartoon.png',
  },
  {
    icon: Workflow,
    title: 'Knowledge, flows, and plugins',
    description: 'Automate repeatable work through knowledge base replies, todos, workflows, credentials, webhooks, and chat plugins.',
    points: ['Knowledge base auto replies', 'Frontend and backend workflow modes', 'Scoped plugins with webhook credentials'],
    image: '/mock-screenshots/workflows-cartoon.png',
  },
  {
    icon: BarChart3,
    title: 'Analytics and records',
    description: 'Understand what happened across chats, campaigns, calls, and AI analysis without rebuilding reports manually.',
    points: ['Dashboard and message metrics', 'Call logs and campaign stats', 'AI sentiment, topics, and custom reports'],
    image: '/mock-screenshots/ai-analysis-cartoon.png',
  },
];

const featureGrid = [
  [Tags, 'Contact labels', 'Segment contacts by WhatsApp label, custom tag, source, status, birthday, or group.'],
  [Upload, 'CSV operations', 'Import and export contacts for campaigns, audits, and cross-tool workflows.'],
  [FileText, 'Templates', 'Reuse approved text, media, list messages, event messages, and variables.'],
  [CalendarClock, 'Scheduling', 'Schedule campaigns and periodic workflows instead of sending everything manually.'],
  [BookOpenText, 'Knowledge base', 'Store reusable answers and support auto replies from approved knowledge entries.'],
  [Languages, 'Translation', 'Translate chat content from the assistant layer while staying in WhatsApp Web.'],
  [PlugZap, 'Plugins', 'Surface webhook-powered actions next to individual or group chats.'],
  [PhoneCall, 'Call logs', 'Track call records alongside the rest of your WhatsApp operating history.'],
] as const;

const screenshots = [
  ['/mock-screenshots/dashboard-cartoon.png', 'Dashboard', 'A compact operating view for activity and performance.'],
  ['/mock-screenshots/templates-cartoon.png', 'Message templates', 'Templates for repeated messages, variables, and reusable content.'],
  ['/mock-screenshots/knowledge-cartoon.png', 'Knowledge base', 'Approved answers and auto-reply configuration.'],
  ['/mock-screenshots/media-cartoon.png', 'Media library', 'Reusable assets for campaigns and chat workflows.'],
  ['/mock-screenshots/stats-cartoon.png', 'Message stats', 'Metrics for message activity and campaign performance.'],
  ['/mock-screenshots/call-logs-cartoon.png', 'Call logs', 'Records that keep calls visible with the rest of the workflow.'],
] as const;

export default function FeaturesPage() {
  const locale = useLocale();

  return (
    <div className="bg-[#f7f8f5] text-slate-950">
      <section className="border-b border-slate-200 bg-[#fbfcf8] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <p className="wa-animate-in text-sm font-semibold uppercase tracking-wide text-emerald-700">Product features</p>
            <h1 className="wa-animate-in wa-animate-delay-1 mt-4 max-w-4xl text-5xl font-semibold leading-[1.04] tracking-normal text-slate-950 sm:text-6xl">
              The operating layer WhatsApp Web is missing
            </h1>
            <p className="wa-animate-in wa-animate-delay-2 mt-6 max-w-2xl text-lg leading-8 text-slate-600">
              WA Pro brings contacts, campaigns, templates, AI, knowledge, flows, plugins, and analytics into the browser extension your team uses while working in WhatsApp Web.
            </p>
            <div className="wa-animate-in wa-animate-delay-3 mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href="https://chromewebstore.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-base font-semibold text-white transition hover:bg-emerald-700"
              >
                Install WA Pro
                <ArrowRight className="h-4 w-4" />
              </a>
              <Link
                href={`/${locale}/pricing`}
                className="inline-flex h-12 items-center justify-center rounded-lg border border-slate-300 bg-white px-5 text-base font-semibold text-slate-900 transition hover:border-slate-400 hover:bg-slate-50"
              >
                Compare plans
              </Link>
            </div>
          </div>
          <div className="wa-animate-in wa-animate-delay-2 rounded-[8px] border border-slate-200 bg-white p-3 shadow-2xl shadow-slate-900/10">
            <Image
              src="/mock-screenshots/assistant-cartoon.png"
              alt="WA Pro assistant mock interface"
              width={1280}
              height={720}
              priority
              className="aspect-video w-full rounded-[6px] object-cover"
            />
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Feature systems</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              Designed around the extension, not a generic landing-page checklist
            </h2>
          </div>
          <div className="mt-10 grid gap-6">
            {featureSystems.map((system, index) => {
              const Icon = system.icon;
              return (
                <article
                  key={system.title}
                  className={`wa-card-motion grid gap-6 rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-4 shadow-sm lg:grid-cols-[0.92fr_1.08fr] lg:items-center ${index % 2 === 1 ? 'lg:[&>div:first-child]:order-2' : ''}`}
                >
                  <div className="p-2 sm:p-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-emerald-50 text-emerald-700">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-5 text-2xl font-semibold text-slate-950">{system.title}</h3>
                    <p className="mt-3 leading-7 text-slate-600">{system.description}</p>
                    <ul className="mt-5 grid gap-2">
                      {system.points.map((point) => (
                        <li key={point} className="flex gap-2 text-sm text-slate-700">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                          {point}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-[8px] border border-slate-200 bg-white p-3">
                    <Image
                      src={system.image}
                      alt={`${system.title} interface`}
                      width={1280}
                      height={720}
                      className="aspect-video w-full rounded-[6px] object-cover"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-[#f7f8f5] px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.78fr_1.22fr]">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Module map</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              Practical controls for repeatable WhatsApp work
            </h2>
            <p className="mt-5 text-lg leading-8 text-slate-600">
              These are the day-to-day controls users expect after installing the extension: contact structure, reusable content, automation, and operating history.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {featureGrid.map(([Icon, title, description]) => {
              const FeatureIcon = Icon;
              return (
                <article key={title} className="wa-card-motion rounded-[8px] border border-slate-200 bg-white p-5">
                  <FeatureIcon className="h-5 w-5 text-emerald-700" />
                  <h3 className="mt-4 text-lg font-semibold text-slate-950">{title}</h3>
                  <p className="mt-2 leading-7 text-slate-600">{description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Product views</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              A complete workspace behind the WhatsApp Web assistant
            </h2>
          </div>
          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {screenshots.map(([src, title, description]) => (
              <article key={title} className="wa-card-motion rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-3 shadow-sm">
                <Image
                  src={src}
                  alt={`${title} in WA Pro`}
                  width={1280}
                  height={720}
                  className="aspect-video w-full rounded-[6px] object-cover"
                />
                <div className="p-4">
                  <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
                  <p className="mt-2 leading-7 text-slate-600">{description}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-slate-950 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <div className="flex items-center gap-3 text-emerald-300">
              <Bot className="h-5 w-5" />
              <p className="text-sm font-semibold uppercase tracking-wide">WA Pro extension</p>
            </div>
            <h2 className="mt-3 max-w-3xl text-4xl font-semibold tracking-normal sm:text-5xl">
              Install the assistant layer for serious WhatsApp Web work
            </h2>
          </div>
          <a
            href="https://chromewebstore.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-base font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Install WA Pro
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </section>
    </div>
  );
}
