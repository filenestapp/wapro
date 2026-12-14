import type {Metadata} from 'next';
import {useLocale} from 'next-intl';
import {ArrowRight, CheckCircle2, HelpCircle, ShieldCheck} from 'lucide-react';
import {createPageMetadata, SITE_ORIGIN} from '@/lib/seo';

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

export default function PricingPage() {
  const locale = useLocale();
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
    <div className="bg-[#f7f8f5] text-slate-950">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{__html: JSON.stringify(softwareApplicationSchema)}}
      />
      <section className="border-b border-slate-200 bg-[#fbfcf8] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <p className="wa-animate-in text-sm font-semibold uppercase tracking-wide text-emerald-700">Pricing</p>
          <h1 className="wa-animate-in wa-animate-delay-1 mt-4 text-5xl font-semibold leading-[1.04] tracking-normal text-slate-950 sm:text-6xl">
            Simple plans for serious WhatsApp Web work
          </h1>
          <p className="wa-animate-in wa-animate-delay-2 mx-auto mt-6 max-w-2xl text-lg leading-8 text-slate-600">
            Start with the assistant layer, then add campaigns, AI, workflows, plugins, and analytics as your WhatsApp operation grows.
          </p>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-3">
          {plans.map((plan) => (
            <article
              key={plan.name}
              className={`wa-card-motion relative flex rounded-[8px] border p-6 shadow-sm ${
                plan.featured
                  ? 'border-emerald-500 bg-slate-950 text-white shadow-xl shadow-slate-900/10'
                  : 'border-slate-200 bg-[#fbfcf8] text-slate-950'
              }`}
            >
              {plan.featured && (
                <span className="absolute right-5 top-5 rounded-full bg-emerald-400 px-3 py-1 text-xs font-semibold text-slate-950">
                  Most popular
                </span>
              )}
              <div className="flex w-full flex-col">
                <h2 className="text-2xl font-semibold">{plan.name}</h2>
                <p className={`mt-3 min-h-16 leading-7 ${plan.featured ? 'text-slate-300' : 'text-slate-600'}`}>
                  {plan.description}
                </p>
                <div className="mt-6">
                  <span className="text-5xl font-semibold">{plan.price}</span>
                  <span className={plan.featured ? 'text-slate-300' : 'text-slate-500'}>{plan.period}</span>
                </div>
                <a
                  href="https://chromewebstore.google.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`mt-7 inline-flex h-12 items-center justify-center gap-2 rounded-lg px-5 text-base font-semibold transition ${
                    plan.featured
                      ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {plan.cta}
                  <ArrowRight className="h-4 w-4" />
                </a>
                <ul className="mt-7 space-y-3">
                  {plan.features.map((feature) => (
                    <li key={feature} className={`flex gap-3 ${plan.featured ? 'text-slate-200' : 'text-slate-700'}`}>
                      <CheckCircle2 className={`mt-0.5 h-5 w-5 shrink-0 ${plan.featured ? 'text-emerald-300' : 'text-emerald-600'}`} />
                      {feature}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="border-b border-slate-200 bg-[#f7f8f5] px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">What every plan includes</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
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
              <article key={title} className="wa-card-motion rounded-[8px] border border-slate-200 bg-white p-5">
                <ShieldCheck className="h-5 w-5 text-emerald-700" />
                <h3 className="mt-4 text-lg font-semibold text-slate-950">{title}</h3>
                <p className="mt-2 leading-7 text-slate-600">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="text-center">
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">FAQ</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-normal text-slate-950 sm:text-4xl">
              Questions before you install
            </h2>
          </div>
          <div className="mt-10 grid gap-4">
            {faqs.map(([question, answer]) => (
              <article key={question} className="wa-card-motion rounded-[8px] border border-slate-200 bg-[#fbfcf8] p-6">
                <div className="flex gap-3">
                  <HelpCircle className="mt-1 h-5 w-5 shrink-0 text-emerald-700" />
                  <div>
                    <h3 className="text-lg font-semibold text-slate-950">{question}</h3>
                    <p className="mt-2 leading-7 text-slate-600">{answer}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-slate-950 px-4 py-20 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-300">Start free</p>
            <h2 className="mt-3 max-w-3xl text-4xl font-semibold tracking-normal sm:text-5xl">
              Add WA Pro to WhatsApp Web today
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
