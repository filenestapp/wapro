import Image from 'next/image';
import Link from 'next/link';
import type {Metadata} from 'next';
import {setRequestLocale} from 'next-intl/server';
import {CHROME_WEB_STORE_URL, createPageMetadata} from '@/lib/seo';
import {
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

export default async function FeaturesPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);

  return (
    <div className="bg-paper text-ink">
      <section className="border-b border-line bg-paper px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <p className="font-display text-lg font-bold text-grape-700">Product features</p>
            <h1 className="mt-4 max-w-4xl text-h1 font-extrabold tracking-[-0.02em] text-ink">
              The operating layer WhatsApp Web is missing
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-ink-soft">
              WA Pro brings contacts, campaigns, templates, AI, knowledge, flows, plugins, and analytics into the browser extension your team uses while working in WhatsApp Web.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href={CHROME_WEB_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary"
              >
                Install WA Pro
              </a>
              <Link
                href={`/${locale}/pricing`}
                className="btn-secondary"
              >
                Compare plans
              </Link>
            </div>
          </div>
          <div className="rounded-panel border border-line bg-white p-3 shadow-window">
            <Image
              src="/mock-screenshots/assistant-cartoon.png"
              alt="WA Pro assistant mock interface"
              width={1280}
              height={720}
              priority
              className="aspect-video w-full rounded-[1.25rem] object-cover"
            />
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="font-display text-lg font-bold text-grape-700">Feature systems</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Designed around the extension, not a generic landing-page checklist
            </h2>
          </div>
          <div className="mt-10 grid gap-6">
            {featureSystems.map((system, index) => {
              const Icon = system.icon;
              return (
                <article
                  key={system.title}
                  className={`grid gap-6 rounded-panel border border-line bg-paper p-4 shadow-sm lg:grid-cols-[0.92fr_1.08fr] lg:items-center ${index % 2 === 1 ? 'lg:[&>div:first-child]:order-2' : ''}`}
                >
                  <div className="p-2 sm:p-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-panel bg-grape-50 text-grape-700">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-5 text-2xl font-semibold text-ink">{system.title}</h3>
                    <p className="mt-3 leading-7 text-ink-soft">{system.description}</p>
                    <ul className="mt-5 grid gap-2">
                      {system.points.map((point) => (
                        <li key={point} className="flex gap-2 text-sm text-ink-soft">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf" />
                          {point}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-panel border border-line bg-white p-3">
                    <Image
                      src={system.image}
                      alt={`${system.title} interface`}
                      width={1280}
                      height={720}
                      className="aspect-video w-full rounded-[1.25rem] object-cover"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-paper px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.78fr_1.22fr]">
          <div>
            <p className="font-display text-lg font-bold text-grape-700">Module map</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Practical controls for repeatable WhatsApp work
            </h2>
            <p className="mt-5 text-lg leading-8 text-ink-soft">
              These are the day-to-day controls users expect after installing the extension: contact structure, reusable content, automation, and operating history.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {featureGrid.map(([Icon, title, description]) => {
              const FeatureIcon = Icon;
              return (
                <article key={title} className="rounded-panel border border-line bg-white p-5">
                  <FeatureIcon className="h-5 w-5 text-grape-700" />
                  <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
                  <p className="mt-2 leading-7 text-ink-soft">{description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="font-display text-lg font-bold text-grape-700">Product views</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              A complete workspace behind the WhatsApp Web assistant
            </h2>
          </div>
          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {screenshots.map(([src, title, description]) => (
              <article key={title} className="rounded-panel border border-line bg-paper p-3 shadow-sm">
                <Image
                  src={src}
                  alt={`${title} in WA Pro`}
                  width={1280}
                  height={720}
                  className="aspect-video w-full rounded-[1.25rem] object-cover"
                />
                <div className="p-4">
                  <h3 className="text-lg font-semibold text-ink">{title}</h3>
                  <p className="mt-2 leading-7 text-ink-soft">{description}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-grape-600 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <div className="flex items-center gap-3 text-mint-strong">
              <Bot className="h-5 w-5" />
              <p className="font-display text-lg font-bold text-grape-100">WA Pro extension</p>
            </div>
            <h2 className="mt-3 max-w-3xl text-h2 font-extrabold tracking-[-0.015em]">
              Install the assistant layer for serious WhatsApp Web work
            </h2>
          </div>
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn bg-white text-grape-700 hover:bg-grape-50"
          >
            Install WA Pro
          </a>
        </div>
      </section>
    </div>
  );
}
