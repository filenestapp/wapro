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
    title: 'Information we collect',
    content: [
      'WhatsApp contact details such as names, phone numbers, labels, tags, and notes used for product workflows.',
      'Conversation metadata, message context, templates, tasks, and automation settings needed to provide product features.',
      'Account information such as name, email, workspace settings, subscription status, and support requests.',
      'Usage and diagnostic data that helps us improve reliability, performance, security, and product quality.',
    ],
  },
  {
    title: 'How we use information',
    content: [
      'Provide contact management, message templates, campaign workflows, reminders, translation, AI assistance, and analytics.',
      'Maintain user accounts, synchronize settings, process support requests, and communicate important service updates.',
      'Improve product performance, troubleshoot issues, prevent misuse, and develop new features for WhatsApp-based teams.',
    ],
  },
  {
    title: 'Security and retention',
    content: [
      'We use reasonable technical and organizational safeguards designed to protect user information.',
      'Data is retained only as long as needed for product, legal, security, and operational purposes.',
      'Users should manage browser, extension, workspace, and account access carefully because WA Pro operates alongside WhatsApp Web workflows.',
    ],
  },
  {
    title: 'Cookies and analytics',
    content: [
      'Our website may use cookies or similar technologies to remember preferences, understand traffic, and improve the public site.',
      'You can control cookies through your browser settings, though some website behavior may be affected.',
    ],
  },
  {
    title: 'Your choices',
    content: [
      'You may request access, correction, export, or deletion of personal information where applicable law provides those rights.',
      'You may adjust extension permissions, workspace settings, and browser storage according to your operational needs.',
      'Some opt-out or deletion choices may limit features that rely on stored customer context or automation history.',
    ],
  },
  {
    title: 'International processing',
    content: [
      'Information may be processed in countries different from where you are located.',
      'When required, we use appropriate safeguards for international data handling and service operations.',
    ],
  },
  {
    title: 'Contact',
    content: [
      'For privacy questions or data requests, contact us at privacy@wapro.ai.',
      'We will review requests and respond according to applicable law and account verification requirements.',
    ],
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      summary="The short version: WA Pro uses data to power contact workflows, automation, AI assistance, analytics, and support."
      updated="Last updated: April 24, 2026"
      highlights={highlights}
      sections={sections.map((section) => ({
        ...section,
        id: section.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      }))}
      footnote="This page is a public summary of our privacy practices. Product behavior may vary by plan, workspace configuration, browser permissions, and integrations enabled by the user or organization."
    />
  );
}
