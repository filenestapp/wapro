'use client';

import {useLocale, useTranslations} from 'next-intl';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {Menu, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import LanguageSwitcher from './LanguageSwitcher';
import BrandMark from './BrandMark';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';

export default function Header() {
  const t = useTranslations('nav');
  const tCta = useTranslations('homeCta');
  const locale = useLocale();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigation = [
    {name: t('features'), href: `/${locale}/features`},
    {name: t('pricing'), href: `/${locale}/pricing`},
    {name: t('plugins'), href: `/${locale}/plugins`},
    {name: t('download'), href: `/${locale}/download`},
  ];

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-line/70 bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
      <nav className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between px-5 sm:px-8" aria-label="Main">
        <Link href={`/${locale}`} className="rounded-full" aria-label="WA Pro">
          <BrandMark />
        </Link>

        <div className="hidden items-center gap-1 md:flex">
          {navigation.map((item) => {
            const active = pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`rounded-full px-4 py-2 text-[0.9375rem] font-medium transition-colors hover:bg-grape-50 hover:text-grape-700 ${
                  active ? 'bg-white text-grape-700' : 'text-ink-soft'
                }`}
              >
                {item.name}
              </Link>
            );
          })}
          <LanguageSwitcher />
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary btn-sm ml-2"
          >
            {t('install')}
          </a>
        </div>

        <button
          type="button"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-grape-50 md:hidden"
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          <span className="sr-only">{mobileMenuOpen ? t('closeMenu') : t('menu')}</span>
          {mobileMenuOpen ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
        </button>
      </nav>

      {mobileMenuOpen && (
        <div id="mobile-menu" className="border-t border-line/70 bg-paper px-5 pb-6 pt-3 md:hidden">
          <ul className="space-y-1">
            {navigation.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="block rounded-2xl px-4 py-3 font-display text-lg font-bold text-ink hover:bg-white"
                >
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-3 px-2">
            <LanguageSwitcher />
          </div>
          <div className="mt-4 grid gap-3">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary">
              {tCta('installExtension')}
            </a>
            <Link href={`/${locale}/download`} className="btn-secondary">
              {tCta('downloadDesktop')}
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
