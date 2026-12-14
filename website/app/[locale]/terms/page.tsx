import type {Metadata} from 'next';
import {createPageMetadata} from '@/lib/seo';
import {
  AlertCircle,
  BadgeCheck,
  CreditCard,
  FileText,
  LifeBuoy,
  Plug,
  Scale,
  ShieldCheck,
  UserCheck,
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
    path: 'terms',
    title: 'Terms of Service - Wapro.ai',
    description: 'Terms that govern use of WA Pro, the Wapro.ai website, and related WhatsApp workflow services.',
  });
}

const summary = [
  ['Use responsibly', 'You are responsible for how your team uses WA Pro with WhatsApp, customer data, campaigns, and integrations.'],
  ['Respect platform rules', 'Users must comply with WhatsApp, browser, marketplace, privacy, anti-spam, and applicable legal requirements.'],
  ['Control your access', 'Keep account, workspace, browser, and integration credentials secure and limited to authorized users.'],
];

const sections = [
  {
    icon: UserCheck,
    title: 'Account and workspace responsibility',
    content: 'You are responsible for activity under your account, workspace, extension installation, browser profile, and connected services. Keep credentials secure and make sure only authorized users access customer workflows.',
  },
  {
    icon: BadgeCheck,
    title: 'Acceptable use',
    content: 'Do not use WA Pro for unlawful, deceptive, harmful, abusive, spam, harassment, unauthorized scraping, or rights-infringing activity. You must have the required permission to contact customers and process their information.',
  },
  {
    icon: Plug,
    title: 'Integrations and plugins',
    content: 'If you connect webhooks, CRMs, AI services, or other third-party systems, you are responsible for those configurations, credentials, data flows, and third-party terms. Wapro.ai is not responsible for external systems you choose to connect.',
  },
  {
    icon: CreditCard,
    title: 'Plans and billing',
    content: 'Paid plans, renewals, trials, cancellations, and refunds may be handled through the applicable billing or marketplace flow. Feature limits can vary by plan and may change as the product evolves.',
  },
  {
    icon: ShieldCheck,
    title: 'Data and privacy',
    content: 'Use of WA Pro is also subject to our Privacy Policy. You are responsible for providing notices, obtaining consent, and honoring data rights where required by law or by your customer relationship.',
  },
  {
    icon: AlertCircle,
    title: 'Service changes and availability',
    content: 'We may update, suspend, limit, or discontinue features to improve the service, maintain security, comply with law, or adapt to third-party platform changes. Some features depend on WhatsApp Web, browsers, APIs, or external providers.',
  },
  {
    icon: Scale,
    title: 'Limitation of liability',
    content: 'To the maximum extent permitted by law, Wapro.ai is not liable for indirect, incidental, special, consequential, punitive, or lost-profit damages arising from use of the service.',
  },
  {
    icon: LifeBuoy,
    title: 'Contact',
    content: 'For questions about these terms, contact support through the official Wapro.ai channels or email privacy@wapro.ai for legal or data-related requests.',
  },
];

export default function TermsPage() {
  return (
    <div className="bg-paper text-ink">
      <section className="border-b border-line bg-paper px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-end">
          <div >
            <p className="font-display text-lg font-bold text-grape-700">Legal</p>
            <h1 className="mt-4 text-h1 font-extrabold tracking-[-0.02em] text-ink">
              Terms of Service
            </h1>
          </div>
          <div >
            <p className="text-lg leading-8 text-ink-soft">
              The short version: use WA Pro responsibly, respect customer consent, and keep your workspace secure.
            </p>
            <p className="mt-4 text-sm font-medium text-ink-mute">Last updated: April 24, 2026</p>
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-14 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-4 md:grid-cols-3">
          {summary.map(([title, description], index) => (
            <article key={title} className={`rounded-panel border border-line bg-paper p-6`}>
              <FileText className="h-5 w-5 text-grape-700" />
              <h2 className="mt-4 text-lg font-semibold text-ink">{title}</h2>
              <p className="mt-2 leading-7 text-ink-soft">{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="border-b border-line bg-paper px-4 py-16 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[0.82fr_1.18fr] lg:items-center">
          <div >
            <p className="font-display text-lg font-bold text-grape-700">How to read this</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Scan the principles first. Open details only when needed.
            </h2>
            <p className="mt-5 text-lg leading-8 text-ink-soft">
              We reduced the page into operational checkpoints so business users can understand the important parts without reading a wall of legal copy.
            </p>
          </div>
          <div className="rounded-panel border border-line bg-white p-4 shadow-window">
            <div className="rounded-[1.25rem] bg-ink p-5 text-white">
              {['Account', 'Customer consent', 'Integrations', 'Billing'].map((item, index) => (
                <div key={item} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 py-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sun text-sm font-semibold text-ink">
                    {index + 1}
                  </span>
                  <div className="h-px bg-white/15" />
                  <span className="text-sm font-medium text-grape-50">{item}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-paper px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="space-y-3">
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <details key={section.title} className="wa-details rounded-panel border border-line bg-white p-5 shadow-sm">
                  <summary className="flex cursor-pointer list-none items-center gap-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-panel bg-grape-50 text-grape-700">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1 text-lg font-semibold text-ink">{section.title}</span>
                    <span className="wa-chevron flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line text-xl leading-none text-grape-700 transition-transform">
                      +
                    </span>
                  </summary>
                  <div className="wa-detail-content pl-14 pr-3 pt-4">
                    <p className="leading-7 text-ink-soft">{section.content}</p>
                  </div>
                </details>
              );
            })}
          </div>

          <div className="mt-8 rounded-panel border border-line bg-white p-6">
            <p className="text-sm leading-7 text-ink-soft">
              These terms are a public-facing summary for the website and product experience. Additional contract terms, marketplace terms, data processing terms, or enterprise agreements may apply depending on your plan and purchasing channel.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
