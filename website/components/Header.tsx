'use client';

import {useLocale, useTranslations} from 'next-intl';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {Menu, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import LanguageSwitcher from './LanguageSwitcher';
import BrandMark from './BrandMark';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';
import {localePath} from '@/lib/locale-path';
import {ADMIN_PORTAL_LOGIN_URL} from '@/lib/plans';

export default function Header() {
  const t = useTranslations('nav');
  const tCta = useTranslations('homeCta');
  const locale = useLocale();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigation = [
    {name: t('features'), href: localePath(locale, 'features')},
    {name: t('pricing'), href: localePath(locale, 'pricing')},
    {name: t('plugins'), href: localePath(locale, 'plugins')},
    {name: t('download'), href: localePath(locale, 'download')},
  ];

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-line/70 bg-white/85 backdrop-blur supports-[backdrop-filter]:bg-white/70">
      <nav className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between px-5 sm:px-8" aria-label="Main">
        <Link href={localePath(locale)} className="shrink-0 rounded-full" aria-label="WA Pro">
          <BrandMark />
        </Link>

        <div className="hidden items-center gap-1 lg:flex">
          {navigation.map((item) => {
            const active = pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`whitespace-nowrap rounded-full px-3 py-2 text-[0.9375rem] font-medium transition-colors xl:px-4 hover:bg-[#F3F0FF] hover:text-grape-700 ${
                  active ? 'bg-[#F3F0FF] text-grape-700' : 'text-ink-soft'
                }`}
              >
                {item.name}
              </Link>
            );
          })}
          <LanguageSwitcher />
          <a
            href={ADMIN_PORTAL_LOGIN_URL}
            className="ml-1 whitespace-nowrap rounded-full px-3 py-2 text-[0.9375rem] font-semibold xl:px-4 text-ink hover:bg-grape-50 hover:text-grape-700"
          >
            {t('signIn')}
          </a>
          <a
            href={CHROME_WEB_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary btn-sm ml-2 whitespace-nowrap"
          >
            {t('install')}
          </a>
        </div>

        <button
          type="button"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-grape-50 lg:hidden"
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          <span className="sr-only">{mobileMenuOpen ? t('closeMenu') : t('menu')}</span>
          {mobileMenuOpen ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
        </button>
      </nav>

      {mobileMenuOpen && (
        <div id="mobile-menu" className="border-t border-line/70 bg-white px-5 pb-6 pt-3 lg:hidden">
          <ul className="space-y-1">
            {navigation.map((item) => {
              const active = pathname?.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`block rounded-2xl px-4 py-3 font-display text-lg font-bold transition-colors ${
                      active
                        ? 'bg-[#F3F0FF] text-grape-600'
                        : 'text-ink hover:bg-[#F3F0FF] hover:text-grape-700'
                    }`}
                  >
                    {item.name}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 px-2">
            <LanguageSwitcher align="left" />
          </div>
          <div className="mt-4 grid gap-3">
            <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary">
              {tCta('installExtension')}
            </a>
            <Link href={localePath(locale, 'download')} className="btn-secondary">
              {tCta('downloadDesktop')}
            </Link>
            <a href={ADMIN_PORTAL_LOGIN_URL} className="btn-secondary">
              {t('signIn')}
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
