import type {Metadata} from 'next';
import {createPageMetadata} from '@/lib/seo';
import {
  Cookie,
  Database,
  Eye,
  Globe2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRoundCheck,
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
    path: 'privacy',
    title: 'Privacy Policy - Wapro.ai',
    description: 'How Wapro.ai collects, uses, protects, and handles data for WA Pro users and teams.',
  });
}

const highlights = [
  ['Local-first workflow', 'WA Pro is designed around browser-based WhatsApp work and keeps product workflows close to the user experience.'],
  ['Purpose-limited use', 'Data is used to provide contact operations, automation, AI, analytics, support, and account-related services.'],
  ['Security-minded design', 'We apply access controls, encryption in transit where applicable, and operational safeguards.'],
];

const sections = [
  {
    icon: Eye,
    title: 'Information we collect',
    content: [
      'WhatsApp contact details such as names, phone numbers, labels, tags, and notes used for product workflows.',
      'Conversation metadata, message context, templates, tasks, and automation settings needed to provide product features.',
      'Account information such as name, email, workspace settings, subscription status, and support requests.',
      'Usage and diagnostic data that helps us improve reliability, performance, security, and product quality.',
    ],
  },
  {
    icon: Database,
    title: 'How we use information',
    content: [
      'Provide contact management, message templates, campaign workflows, reminders, translation, AI assistance, and analytics.',
      'Maintain user accounts, synchronize settings, process support requests, and communicate important service updates.',
      'Improve product performance, troubleshoot issues, prevent misuse, and develop new features for WhatsApp-based teams.',
    ],
  },
  {
    icon: LockKeyhole,
    title: 'Security and retention',
    content: [
      'We use reasonable technical and organizational safeguards designed to protect user information.',
      'Data is retained only as long as needed for product, legal, security, and operational purposes.',
      'Users should manage browser, extension, workspace, and account access carefully because WA Pro operates alongside WhatsApp Web workflows.',
    ],
  },
  {
    icon: Cookie,
    title: 'Cookies and analytics',
    content: [
      'Our website may use cookies or similar technologies to remember preferences, understand traffic, and improve the public site.',
      'You can control cookies through your browser settings, though some website behavior may be affected.',
    ],
  },
  {
    icon: UserRoundCheck,
    title: 'Your choices',
    content: [
      'You may request access, correction, export, or deletion of personal information where applicable law provides those rights.',
      'You may adjust extension permissions, workspace settings, and browser storage according to your operational needs.',
      'Some opt-out or deletion choices may limit features that rely on stored customer context or automation history.',
    ],
  },
  {
    icon: Globe2,
    title: 'International processing',
    content: [
      'Information may be processed in countries different from where you are located.',
      'When required, we use appropriate safeguards for international data handling and service operations.',
    ],
  },
  {
    icon: Mail,
    title: 'Contact',
    content: [
      'For privacy questions or data requests, contact us at privacy@wapro.ai.',
      'We will review requests and respond according to applicable law and account verification requirements.',
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="bg-[#f7f8f5] text-slate-950">
      <section className="border-b border-slate-200 bg-[#fbfcf8] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-end">
          <div className="wa-animate-in">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Legal</p>
            <h1 className="mt-4 text-5xl font-semibold leading-[1.04] tracking-normal text-slate-950 sm:text-6xl">
              Privacy Policy
            </h1>
          </div>
          <div className="wa-animate-in wa-animate-delay-1">
            <p className="text-lg leading-8 text-slate-600">
              The short version: WA Pro uses data to power contact workflows, automation, AI assistance, analytics, and support.
            </p>
            <p className="mt-4 text-sm font-medium text-slate-500">Last updated: April 24, 2026</p>
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-14 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-4 md:grid-cols-3">
          {highlights.map(([title, description], index) => (
            <article key={title} className={`wa-card-motion wa-animate-in rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-6 wa-animate-delay-${index + 1}`}>
              <ShieldCheck className="h-5 w-5 text-emerald-700" />
              <h2 className="mt-4 text-lg font-semibold text-slate-950">{title}</h2>
              <p className="mt-2 leading-7 text-slate-600">{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="border-b border-slate-200 bg-[#f7f8f5] px-4 py-16 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[0.82fr_1.18fr] lg:items-center">
          <div className="wa-animate-in">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Data flow</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              Understand privacy by workflow, not legal paragraphs.
            </h2>
            <p className="mt-5 text-lg leading-8 text-slate-600">
              We grouped the policy into practical checkpoints: what is collected, why it is used, how it is protected, and what choices users have.
            </p>
          </div>
          <div className="wa-float rounded-[8px] border border-slate-200 bg-white p-4 shadow-xl shadow-slate-900/5">
            <div className="rounded-[6px] bg-slate-950 p-5 text-white">
              {['Collect', 'Use', 'Protect', 'Control'].map((item, index) => (
                <div key={item} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 py-3">
                  <span className="wa-pulse-dot flex h-8 w-8 items-center justify-center rounded-full bg-emerald-400 text-sm font-semibold text-slate-950">
                    {index + 1}
                  </span>
                  <div className="wa-flow-line h-px bg-white/15" />
                  <span className="text-sm font-medium text-slate-200">{item}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[#f7f8f5] px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="space-y-3">
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <details key={section.title} className="wa-details rounded-[8px] border border-slate-200 bg-white p-5 shadow-sm">
                  <summary className="flex cursor-pointer list-none items-center gap-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-emerald-50 text-emerald-700">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1 text-lg font-semibold text-slate-950">{section.title}</span>
                    <span className="wa-chevron flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 text-xl leading-none text-emerald-700 transition-transform">
                      +
                    </span>
                  </summary>
                  <div className="wa-detail-content pl-14 pr-3 pt-4">
                      <ul className="mt-4 space-y-3">
                        {section.content.map((item) => (
                          <li key={item} className="flex gap-3 leading-7 text-slate-600">
                            <span className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                            {item}
                          </li>
                        ))}
                      </ul>
                  </div>
                </details>
              );
            })}
          </div>

          <div className="mt-8 rounded-[8px] border border-emerald-200 bg-emerald-50 p-6">
            <p className="text-sm leading-7 text-emerald-950">
              This page is a public summary of our privacy practices. Product behavior may vary by plan, workspace configuration, browser permissions, and integrations enabled by the user or organization.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
