import Link from 'next/link';
import type {Metadata} from 'next';
import {setRequestLocale} from 'next-intl/server';
import {CHROME_WEB_STORE_URL, createPageMetadata} from '@/lib/seo';
import {
  Boxes,
  Braces,
  CheckCircle2,
  DatabaseZap,
  Globe2,
  LockKeyhole,
  PlugZap,
  Settings2,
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
    path: 'plugins',
    title: 'Plugins - Wapro.ai',
    description: 'Extend WA Pro with chat plugins, webhook actions, scoped display rules, credentials, and custom workflows for WhatsApp Web.',
  });
}

const capabilities = [
  {
    icon: Globe2,
    title: 'Webhook actions',
    description: 'Connect chat actions to standard webhook endpoints and return useful context while the conversation is open.',
    points: ['Custom webhook URL', 'Request and response handling', 'Works with automation platforms'],
  },
  {
    icon: Settings2,
    title: 'Scoped display',
    description: 'Control where a plugin appears so users see the right action on the right WhatsApp chat.',
    points: ['All chats, individual chats, or groups', 'Right-of-name or below-name placement', 'Enable or disable quickly'],
  },
  {
    icon: LockKeyhole,
    title: 'Credentials',
    description: 'Store integration credentials and bind them to workflows without hardcoding secrets in every plugin.',
    points: ['Credential selection', 'Token-friendly setup', 'Reusable configuration'],
  },
  {
    icon: Braces,
    title: 'Custom operations',
    description: 'Use plugins for the actions your team repeats most often during WhatsApp conversations.',
    points: ['Lookup external records', 'Trigger internal tasks', 'Return context to the chat'],
  },
];

const useCases = [
  ['Order lookup', 'Show order, booking, invoice, or delivery status beside the active WhatsApp chat.'],
  ['Workflow trigger', 'Create a task, update a record, send a webhook, or launch a backend workflow from the conversation.'],
  ['AI service', 'Connect specialized summarization, extraction, classification, or compliance checks.'],
  ['Internal context', 'Bring account notes, membership status, priority score, or support history into the chat UI.'],
];

const steps = [
  ['Create endpoint', 'Prepare a webhook URL in your service, workflow tool, or internal automation layer.'],
  ['Add credential', 'Store the token or credential WA Pro should use when calling the external service.'],
  ['Configure plugin', 'Choose scope, icon, display position, request behavior, and linked workflow.'],
  ['Use in chat', 'Trigger the action from WhatsApp Web when the context is freshest.'],
];

export default async function PluginsPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);

  return (
    <div className="bg-paper text-ink">
      <section className="border-b border-line bg-paper px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <p className="font-display text-lg font-bold text-grape-700">Plugins</p>
            <h1 className="mt-4 max-w-4xl text-h1 font-extrabold tracking-[-0.02em] text-ink">
              Add your own actions to WhatsApp Web
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-ink-soft">
              WA Pro plugins place webhook-powered actions inside WhatsApp chats, with scope, position, credentials, and workflow behavior you control.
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
                href={`/${locale}/features`}
                className="btn-secondary"
              >
                See core features
              </Link>
            </div>
          </div>
          <div className="rounded-panel border border-line bg-white p-4 shadow-window">
            <div className="rounded-[1.25rem] bg-ink p-5 text-white">
              <div className="mb-6 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-panel bg-sun text-ink">
                    <PlugZap className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-semibold">Chat plugin</p>
                    <p className="text-sm text-grape-200">Webhook action beside WhatsApp context</p>
                  </div>
                </div>
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-mint-strong">Active</span>
              </div>
              <div className="grid gap-3">
                {[
                  ['Scope', 'Individual chats and groups'],
                  ['Position', 'Right of name'],
                  ['Credential', 'Operations API token'],
                  ['Action', 'Fetch account status'],
                ].map(([title, value]) => (
                  <div key={title} className="flex items-center justify-between gap-4 rounded-[1.25rem] bg-white p-3 text-ink">
                    <span className="text-sm font-medium text-ink-mute">{title}</span>
                    <span className="text-sm font-semibold">{value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="font-display text-lg font-bold text-grape-700">Integration layer</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Small chat actions with real operational reach
            </h2>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {capabilities.map((capability) => {
              const Icon = capability.icon;
              return (
                <article key={capability.title} className="rounded-panel border border-line bg-paper p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-panel bg-grape-50 text-grape-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-ink">{capability.title}</h3>
                  <p className="mt-3 leading-7 text-ink-soft">{capability.description}</p>
                  <ul className="mt-5 space-y-2">
                    {capability.points.map((point) => (
                      <li key={point} className="flex gap-2 text-sm text-ink-soft">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-leaf" />
                        {point}
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-paper px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.85fr_1.15fr]">
          <div>
            <p className="font-display text-lg font-bold text-grape-700">Use cases</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Bring external systems into the moment of conversation
            </h2>
            <p className="mt-5 text-lg leading-8 text-ink-soft">
              Plugins work best when users need an action or record while looking at a specific WhatsApp contact or group.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {useCases.map(([title, description]) => (
              <article key={title} className="rounded-panel border border-line bg-white p-6">
                <DatabaseZap className="h-5 w-5 text-grape-700" />
                <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
                <p className="mt-2 leading-7 text-ink-soft">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-3xl">
            <p className="font-display text-lg font-bold text-grape-700">How it works</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Four steps from webhook to chat-side action
            </h2>
          </div>
          <div className="mt-10 grid gap-3 md:grid-cols-4">
            {steps.map(([title, description], index) => (
              <article key={title} className="rounded-panel border border-line bg-paper p-5">
                <span className="text-sm font-semibold text-grape-700">0{index + 1}</span>
                <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
                <p className="mt-2 leading-7 text-ink-soft">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-grape-600 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <div className="flex items-center gap-3 text-mint-strong">
              <Boxes className="h-5 w-5" />
              <p className="font-display text-lg font-bold text-grape-100">Extend WA Pro</p>
            </div>
            <h2 className="mt-3 max-w-3xl text-h2 font-extrabold tracking-[-0.015em]">
              Make WhatsApp Web the front end for the actions your team already runs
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
