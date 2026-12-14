import type {Metadata} from 'next';
import {createPageMetadata} from '@/lib/seo';
import LegalPage from '@/components/LegalPage';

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
    title: 'Account and workspace responsibility',
    content: 'You are responsible for activity under your account, workspace, extension installation, browser profile, and connected services. Keep credentials secure and make sure only authorized users access customer workflows.',
  },
  {
    title: 'Acceptable use',
    content: 'Do not use WA Pro for unlawful, deceptive, harmful, abusive, spam, harassment, unauthorized scraping, or rights-infringing activity. You must have the required permission to contact customers and process their information.',
  },
  {
    title: 'Integrations and plugins',
    content: 'If you connect webhooks, CRMs, AI services, or other third-party systems, you are responsible for those configurations, credentials, data flows, and third-party terms. Wapro.ai is not responsible for external systems you choose to connect.',
  },
  {
    title: 'Plans and billing',
    content: 'Paid plans, renewals, trials, cancellations, and refunds may be handled through the applicable billing or marketplace flow. Feature limits can vary by plan and may change as the product evolves.',
  },
  {
    title: 'Data and privacy',
    content: 'Use of WA Pro is also subject to our Privacy Policy. You are responsible for providing notices, obtaining consent, and honoring data rights where required by law or by your customer relationship.',
  },
  {
    title: 'Service changes and availability',
    content: 'We may update, suspend, limit, or discontinue features to improve the service, maintain security, comply with law, or adapt to third-party platform changes. Some features depend on WhatsApp Web, browsers, APIs, or external providers.',
  },
  {
    title: 'Limitation of liability',
    content: 'To the maximum extent permitted by law, Wapro.ai is not liable for indirect, incidental, special, consequential, punitive, or lost-profit damages arising from use of the service.',
  },
  {
    title: 'Contact',
    content: 'For questions about these terms, contact support through the official Wapro.ai channels or email privacy@wapro.ai for legal or data-related requests.',
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      summary="The short version: use WA Pro responsibly, respect customer consent, and keep your workspace secure."
      updated="Last updated: April 24, 2026"
      highlights={summary}
      sections={sections.map((section) => ({
        ...section,
        id: section.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      }))}
      footnote="These terms are a public-facing summary for the website and product experience. Additional contract terms, marketplace terms, data processing terms, or enterprise agreements may apply depending on your plan and purchasing channel."
    />
  );
}
