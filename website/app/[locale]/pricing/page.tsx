import type {Metadata} from 'next';
import {setRequestLocale} from 'next-intl/server';
import {CheckCircle2, HelpCircle, ShieldCheck} from 'lucide-react';
import {CHROME_WEB_STORE_URL, createPageMetadata, SITE_ORIGIN} from '@/lib/seo';

export const dynamic = 'force-static';

export async function generateMetadata({
  params,
}: {
  params: Promise<{locale: string}>;
}): Promise<Metadata> {
  const {locale} = await params;
  return createPageMetadata({
    locale,
    path: 'pricing',
    title: 'Pricing - Wapro.ai',
    description: 'Choose a WA Pro plan for WhatsApp Web productivity, bulk messaging, AI assistance, workflows, plugins, and analytics.',
  });
}

const plans = [
  {
    name: 'Free',
    price: '$0',
    period: '/month',
    description: 'For individuals exploring WA Pro with basic WhatsApp Web organization.',
    cta: 'Install free',
    featured: false,
    features: ['Basic contact tools', 'Message templates', 'Limited daily messaging', 'Standard support'],
  },
  {
    name: 'Pro',
    price: '$19',
    period: '/month',
    description: 'For active WhatsApp operators who need campaigns, AI, and repeatable workflows.',
    cta: 'Start Pro',
    featured: true,
    features: [
      'Advanced contact tags and labels',
      'Bulk campaigns and scheduling',
      'AI replies, translation, and analysis',
      'Knowledge base and todos',
      'Dashboard and message statistics',
      'Priority support',
    ],
  },
  {
    name: 'Business',
    price: '$49',
    period: '/month',
    description: 'For teams running shared WhatsApp operations with plugins, workflows, and stronger controls.',
    cta: 'Start Business',
    featured: false,
    features: [
      'Shared workflow management',
      'Webhook flows and credentials',
      'Plugin configuration',
      'Media and template operations',
      'Campaign and call reporting',
      'Business support',
    ],
  },
];

const faqs = [
  ['Can I start without changing how I use WhatsApp Web?', 'Yes. WA Pro is an extension layer for WhatsApp Web, so users can keep conversations where they already happen.'],
  ['Which plan should a heavy WhatsApp user choose?', 'Most active operators should start with Pro because it includes bulk messaging, AI, scheduling, analytics, and workflow tools.'],
  ['Is WA Pro only for one type of team?', 'No. It is designed for any WhatsApp-heavy workflow: service, ecommerce, education, consulting, communities, and local operations.'],
  ['Can I connect outside systems?', 'Business is the best fit when you need plugins, webhook flows, credentials, and stronger integration workflows.'],
];

export default async function PricingPage({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  setRequestLocale(locale);
  const softwareApplicationSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'WA Pro',
    description: 'A WhatsApp Web productivity assistant with contact operations, messaging, AI, workflows, plugins, and analytics.',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Chrome, Windows, macOS',
    url: `${SITE_ORIGIN}/${locale}/pricing`,
    offers: plans.map((plan) => ({
      '@type': 'Offer',
      name: plan.name,
      price: plan.price.replace('$', ''),
      priceCurrency: 'USD',
      description: `${plan.price} ${plan.period}`,
      url: `${SITE_ORIGIN}/${locale}/pricing`,
    })),
  };

  return (
    <div className="bg-paper text-ink">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{__html: JSON.stringify(softwareApplicationSchema)}}
      />
      <section className="border-b border-line bg-paper px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <p className="font-display text-lg font-bold text-grape-700">Pricing</p>
          <h1 className="mt-4 text-h1 font-extrabold tracking-[-0.02em] text-ink">
            Simple plans for serious WhatsApp Web work
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-ink-soft">
            Start with the assistant layer, then add campaigns, AI, workflows, plugins, and analytics as your WhatsApp operation grows.
          </p>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-3">
          {plans.map((plan) => (
            <article
              key={plan.name}
              className={`relative flex rounded-panel border p-6 shadow-sm ${
                plan.featured
                  ? 'border-grape-600 bg-grape-600 text-white shadow-window'
                  : 'border-line bg-paper text-ink'
              }`}
            >
              {plan.featured && (
                <span className="absolute right-5 top-5 rounded-full bg-sun px-3 py-1 text-xs font-semibold text-ink">
                  Most popular
                </span>
              )}
              <div className="flex w-full flex-col">
                <h2 className="text-2xl font-semibold">{plan.name}</h2>
                <p className={`mt-3 min-h-16 leading-7 ${plan.featured ? 'text-grape-100' : 'text-ink-soft'}`}>
                  {plan.description}
                </p>
                <div className="mt-6">
                  <span className="text-5xl font-semibold">{plan.price}</span>
                  <span className={plan.featured ? 'text-grape-100' : 'text-ink-mute'}>{plan.period}</span>
                </div>
                <a
                  href={CHROME_WEB_STORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`mt-7 ${plan.featured ? 'btn bg-white text-grape-700 hover:bg-grape-50' : 'btn-primary'}`}
                >
                  {plan.cta}
                </a>
                <ul className="mt-7 space-y-3">
                  {plan.features.map((feature) => (
                    <li key={feature} className={`flex gap-3 ${plan.featured ? 'text-grape-50' : 'text-ink-soft'}`}>
                      <CheckCircle2 className={`mt-0.5 h-5 w-5 shrink-0 ${plan.featured ? 'text-mint-strong' : 'text-leaf'}`} />
                      {feature}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="border-b border-line bg-paper px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <p className="font-display text-lg font-bold text-grape-700">What every plan includes</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Built around the real extension workflow
            </h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {[
              ['Works inside WhatsApp Web', 'Keep conversations in WhatsApp while adding an assistant and workspace layer.'],
              ['Contact structure', 'Use tags, labels, imports, exports, and batch actions to keep lists usable.'],
              ['Practical automation', 'Reduce repeated replies, manual campaigns, and disconnected follow-up tasks.'],
              ['Operational visibility', 'Use dashboards, stats, call logs, and AI analysis to understand activity.'],
            ].map(([title, description]) => (
              <article key={title} className="rounded-panel border border-line bg-white p-5">
                <ShieldCheck className="h-5 w-5 text-grape-700" />
                <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
                <p className="mt-2 leading-7 text-ink-soft">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-line bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="text-center">
            <p className="font-display text-lg font-bold text-grape-700">FAQ</p>
            <h2 className="mt-3 text-h2 font-extrabold tracking-[-0.015em] text-ink">
              Questions before you install
            </h2>
          </div>
          <div className="mt-10 grid gap-4">
            {faqs.map(([question, answer]) => (
              <article key={question} className="rounded-panel border border-line bg-paper p-6">
                <div className="flex gap-3">
                  <HelpCircle className="mt-1 h-5 w-5 shrink-0 text-grape-700" />
                  <div>
                    <h3 className="text-lg font-semibold text-ink">{question}</h3>
                    <p className="mt-2 leading-7 text-ink-soft">{answer}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-grape-600 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <p className="font-display text-lg font-bold text-grape-100">Start free</p>
            <h2 className="mt-3 max-w-3xl text-h2 font-extrabold tracking-[-0.015em]">
              Add WA Pro to WhatsApp Web today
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
