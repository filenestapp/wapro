import Image from 'next/image';
import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import {
  ArrowRight,
  BarChart3,
  BookOpenText,
  Bot,
  CheckCircle2,
  Languages,
  Megaphone,
  MessageSquareText,
  PlugZap,
  Send,
  Sparkles,
  Tags,
  UsersRound,
  Workflow,
} from 'lucide-react';

export const dynamic = 'force-static';

const chromeWebStoreUrl =
  'https://chromewebstore.google.com/detail/wa-pro-whatsapp-productiv/loeknhodgogopdodpkdpbghhpohaeicn';

const painPoints = [
  {
    title: 'WhatsApp gets messy at scale',
    description: 'Contacts, labels, repeated replies, campaign lists, and follow-up tasks end up scattered across tabs and spreadsheets.',
  },
  {
    title: 'Daily work is too manual',
    description: 'Teams repeat the same answers, copy the same templates, and rebuild the same contact selections every day.',
  },
  {
    title: 'Automation sits outside the chat',
    description: 'Workflows, webhooks, AI prompts, and reporting lose context when they are not available where conversations happen.',
  },
];

const pillars = [
  {
    icon: MessageSquareText,
    title: 'Chat-side assistant',
    description: 'Add quick replies, translation, AI analysis, plugins, and settings directly beside WhatsApp conversations.',
  },
  {
    icon: UsersRound,
    title: 'Contact operations',
    description: 'Sync WhatsApp contacts, manage tags and labels, import CSVs, export data, and organize group members.',
  },
  {
    icon: Megaphone,
    title: 'Messaging engine',
    description: 'Run bulk messages, templates, media, list messages, event messages, placeholders, schedules, and campaign history.',
  },
  {
    icon: Workflow,
    title: 'Flows and automation',
    description: 'Connect knowledge base replies, todos, credentials, webhook workflows, plugins, and periodic actions.',
  },
  {
    icon: BarChart3,
    title: 'Insights and records',
    description: 'Review dashboards, message statistics, call logs, campaign performance, and AI analysis reports.',
  },
];

const quickActions = [
  [Bot, 'AI reply'],
  [Languages, 'Translate'],
  [BookOpenText, 'Knowledge'],
  [PlugZap, 'Plugin'],
];

const workflow = [
  'Open WhatsApp Web',
  'Sync and tag contacts',
  'Use chat tools',
  'Run campaigns or flows',
  'Review results',
];

const screenshotCards = [
  {
    title: 'Bulk campaigns',
    description: 'Select contacts, personalize messages, attach media, schedule delivery, and track campaign history.',
    src: '/screenshot/bulkMessage.png',
  },
  {
    title: 'Contact workspace',
    description: 'Keep WhatsApp contacts structured with tags, labels, custom fields, CSV operations, and group member tools.',
    src: '/screenshot/contacts.png',
  },
  {
    title: 'AI analysis',
    description: 'Analyze selected conversations for sentiment, topics, behavior, summaries, and custom prompts.',
    src: '/screenshot/ai_analysis.png',
  },
];

const useCases = [
  ['Service teams', 'Reply faster, keep context visible, and turn repeated questions into reusable knowledge.'],
  ['Ecommerce operators', 'Handle product questions, order follow-ups, broadcasts, templates, and customer segments.'],
  ['Education and consulting', 'Manage inquiries, reminders, events, group members, and multilingual conversations.'],
  ['Local businesses', 'Organize bookings, quotes, callbacks, lists, and day-to-day customer operations.'],
];

export default function HomePage() {
  const locale = useLocale();
  const t = useTranslations('homeCta');

  return (
    <div className="bg-[#f7f8f5] text-slate-950">
      <section className="relative overflow-hidden border-b border-slate-200 bg-[#fbfcf8]">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-12 px-4 pb-16 pt-16 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8 lg:pb-20 lg:pt-24">
          <div className="flex flex-col justify-center">
            <div className="wa-animate-in mb-6 inline-flex w-fit items-center gap-2 rounded-full border border-emerald-200 bg-white px-3 py-1 text-sm font-medium text-emerald-800 shadow-sm">
              <Sparkles className="h-4 w-4" />
              WhatsApp Web productivity assistant
            </div>
            <h1 className="wa-animate-in wa-animate-delay-1 max-w-4xl text-5xl font-semibold leading-[1.02] tracking-normal text-slate-950 sm:text-6xl lg:text-7xl">
              Turn WhatsApp Web into your productivity workspace
            </h1>
            <p className="wa-animate-in wa-animate-delay-2 mt-6 max-w-2xl text-lg leading-8 text-slate-600 sm:text-xl">
              WA Pro adds contact management, bulk messaging, templates, AI tools, workflows, plugins, and analytics directly to WhatsApp Web.
            </p>
            <div className="wa-animate-in wa-animate-delay-3 mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href={chromeWebStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-base font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                {t('installExtension')}
                <ArrowRight className="h-4 w-4" />
              </a>
              <Link
                href={`/${locale}/download`}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 text-base font-semibold text-slate-900 transition hover:border-slate-400 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                {t('downloadDesktop')}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="mt-8 grid max-w-xl grid-cols-3 gap-4 border-t border-slate-200 pt-6 text-sm text-slate-600">
              <div>
                <strong className="block text-base text-slate-950">13 modules</strong>
                Contacts to AI
              </div>
              <div>
                <strong className="block text-base text-slate-950">In-chat</strong>
                Buttons and plugins
              </div>
              <div>
                <strong className="block text-base text-slate-950">Workflow</strong>
                Campaigns and flows
              </div>
            </div>
          </div>

          <div className="relative">
            <div className="wa-animate-in wa-animate-delay-2 rounded-[8px] border border-slate-200 bg-white p-3 shadow-2xl shadow-slate-900/10">
              <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-slate-950">
                <video
                  className="aspect-video w-full object-cover"
                  src="/demo/wa-pro-whatsapp-demo.mp4"
                  poster="/demo/wa-pro-whatsapp-demo-poster.png"
                  autoPlay
                  muted
                  loop
                  playsInline
                />
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-4">
                {quickActions.map(([Icon, label]) => {
                  const ActionIcon = Icon;
                  return (
                    <div key={label as string} className="flex items-center gap-2 rounded-[6px] border border-slate-200 bg-[#fbfcf8] px-3 py-2 text-sm font-medium text-slate-700">
                      <ActionIcon className="h-4 w-4 text-emerald-700" />
                      {label as string}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-16 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Why WA Pro</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              WhatsApp Web is great for conversations. WA Pro makes it workable for operations.
            </h2>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {painPoints.map((point, index) => (
              <article key={point.title} className={`wa-card-motion rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-6 wa-animate-in wa-animate-delay-${Math.min(index + 1, 3)}`}>
                <h3 className="text-lg font-semibold text-slate-950">{point.title}</h3>
                <p className="mt-3 leading-7 text-slate-600">{point.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-[#f7f8f5] px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.78fr_1.22fr]">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Core modules</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              One extension for the work around every chat
            </h2>
            <p className="mt-5 text-lg leading-8 text-slate-600">
              WA Pro keeps the operational layer close to WhatsApp Web: contacts, campaigns, knowledge, flows, plugins, AI, and reporting.
            </p>
            <Link
              href={`/${locale}/features`}
              className="mt-8 inline-flex items-center gap-2 text-base font-semibold text-emerald-700 hover:text-emerald-800"
            >
              See the full feature map
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {pillars.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <article key={feature.title} className={`wa-card-motion rounded-[8px] border border-slate-200 bg-white p-6 shadow-sm ${index === 4 ? 'sm:col-span-2' : ''}`}>
                  <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-[8px] bg-emerald-50 text-emerald-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-lg font-semibold text-slate-950">{feature.title}</h3>
                  <p className="mt-3 leading-7 text-slate-600">{feature.description}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Embedded workflow</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
                From incoming message to organized action
              </h2>
              <p className="mt-5 text-lg leading-8 text-slate-600">
                Keep the workflow compact: work inside WhatsApp Web, open WA Pro when structure is needed, then return to the conversation.
              </p>
            </div>
            <div className="rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-4">
              <div className="grid gap-3 md:grid-cols-5">
                {workflow.map((step, index) => (
                  <div key={step} className="wa-flow-line rounded-[6px] bg-white p-4 shadow-sm">
                    <span className="text-sm font-semibold text-emerald-700">0{index + 1}</span>
                    <p className="mt-3 min-h-12 text-sm font-semibold leading-6 text-slate-950">{step}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-[#f7f8f5] px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
            <div className="max-w-3xl">
              <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Product surfaces</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
                Real tools, not a separate dashboard your team forgets to open
              </h2>
            </div>
            <a
              href={chromeWebStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition hover:border-slate-400 hover:bg-slate-50"
            >
              Install extension
              <Send className="h-4 w-4" />
            </a>
          </div>
          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            {screenshotCards.map((shot) => (
              <article key={shot.title} className="wa-card-motion rounded-[8px] border border-slate-200 bg-white p-3 shadow-sm">
                <Image
                  src={shot.src}
                  alt={`${shot.title} in WA Pro`}
                  width={1280}
                  height={720}
                  className="aspect-video w-full rounded-[6px] object-cover"
                />
                <div className="p-4">
                  <h3 className="text-lg font-semibold text-slate-950">{shot.title}</h3>
                  <p className="mt-2 leading-7 text-slate-600">{shot.description}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Use cases</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              Built for WhatsApp-heavy work across teams and solo operators
            </h2>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {useCases.map(([title, description]) => (
              <article key={title} className="wa-card-motion rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-6">
                <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
                <p className="mt-3 leading-7 text-slate-600">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-slate-950 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <div className="flex items-center gap-3 text-emerald-300">
              <CheckCircle2 className="h-5 w-5" />
              <p className="text-sm font-semibold uppercase tracking-wide">WA Pro for WhatsApp Web</p>
            </div>
            <h2 className="mt-3 text-4xl font-semibold tracking-normal sm:text-5xl">
              Add structure, automation, and AI to the place your conversations already happen
            </h2>
          </div>
          <div>
            <p className="text-lg leading-8 text-slate-300">
              Install the extension, sync your contacts, and start using the assistant layer inside WhatsApp Web.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href={chromeWebStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-base font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                {t('installExtension')}
                <ArrowRight className="h-4 w-4" />
              </a>
              <Link
                href={`/${locale}/download`}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-white/20 px-5 text-base font-semibold text-white transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              >
                {t('downloadDesktop')}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
