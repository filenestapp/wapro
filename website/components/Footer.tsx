import {useLocale, useTranslations} from 'next-intl';
import Link from 'next/link';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';
import BrandMark from './BrandMark';
import CompanyDetails from './CompanyDetails';

export default function Footer() {
  const t = useTranslations('footer');
  const tNav = useTranslations('nav');
  const locale = useLocale();

  const groups = [
    {
      title: t('product'),
      links: [
        {name: tNav('features'), href: localePath(locale, 'features')},
        {name: tNav('pricing'), href: localePath(locale, 'pricing')},
        {name: tNav('plugins'), href: localePath(locale, 'plugins')},
        {name: tNav('download'), href: localePath(locale, 'download')},
      ],
    },
    {
      title: t('legal'),
      links: [
        {name: t('privacy'), href: localePath(locale, 'privacy')},
        {name: t('terms'), href: localePath(locale, 'terms')},
        {name: t('refunds'), href: localePath(locale, 'refunds')},
        {name: t('support'), href: localePath(locale, 'support')},
      ],
    },
  ];

  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="max-w-sm">
          <BrandMark />
          <p className="mt-4 text-ink-soft">{t('description')}</p>
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-block font-medium text-grape-700 underline decoration-grape-200 decoration-2 underline-offset-4 hover:decoration-grape-600"
          >
            {t('extensionStore')}
          </a>
        </div>

        {groups.map((group) => (
          <div key={group.title}>
            <h2 className="font-display text-lg font-bold">{group.title}</h2>
            <ul className="mt-4 space-y-2.5">
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="text-ink-soft hover:text-grape-700">
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-line">
        <CompanyDetails className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-2 px-5 pt-6 text-sm sm:px-8" />
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-6 text-sm text-ink-mute sm:flex-row sm:justify-between sm:px-8">
          <p>{t('copyright', {year: new Date().getFullYear()})}</p>
          <p>{t('disclaimer')}</p>
        </div>
      </div>
    </footer>
  );
}
