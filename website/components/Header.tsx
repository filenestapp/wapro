'use client';

import {useTranslations} from 'next-intl';
import {useLocale} from 'next-intl';
import Link from 'next/link';
import {ArrowRight, Menu, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import LanguageSwitcher from './LanguageSwitcher';

export default function Header() {
  const t = useTranslations('nav');
  const locale = useLocale();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const downloadPageHref = `/${locale}/download#recommended-download`;
  const [installHref, setInstallHref] = useState(downloadPageHref);

  const navigation = useMemo(() => [
    {name: t('features'), href: `/${locale}/features`},
    {name: t('pricing'), href: `/${locale}/pricing`},
    {name: t('plugins'), href: `/${locale}/plugins`},
    {name: t('download'), href: `/${locale}/download`},
  ], [t, locale]);

  useEffect(() => {
    const platform = navigator.platform.toLowerCase();
    const userAgent = navigator.userAgent.toLowerCase();
    const selectedPlatform =
      platform.includes('win') || userAgent.includes('windows')
        ? 'windows'
        : platform.includes('mac') ||
            userAgent.includes('macintosh') ||
            userAgent.includes('mac os')
          ? 'mac'
          : '';

    setInstallHref(
      selectedPlatform
        ? `/${locale}/download?platform=${selectedPlatform}#recommended-download`
        : downloadPageHref,
    );
  }, [downloadPageHref]);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-slate-200 bg-[#fbfcf8]/95 backdrop-blur supports-[backdrop-filter]:bg-[#fbfcf8]/80">
      <nav className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          {/* Logo */}
          <div className="flex items-center">
            <Link href={`/${locale}`} className="flex items-center space-x-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600">
                <span className="text-lg font-bold text-white">W</span>
              </div>
              <span className="text-xl font-semibold text-slate-950">Wapro.ai</span>
            </Link>
          </div>

          {/* Desktop Navigation */}
          <div className="hidden md:flex md:items-center md:space-x-6">
            {navigation.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-sm font-medium text-gray-700 hover:text-brand-primary transition-colors"
              >
                {item.name}
              </Link>
            ))}
            <LanguageSwitcher />
            <a
              href={installHref}
              className="ml-2 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
            >
              {t('install')}
              <ArrowRight className="h-4 w-4" />
            </a>
          </div>

          {/* Mobile menu button */}
          <div className="flex md:hidden">
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-md p-2 text-gray-700 hover:bg-gray-100 hover:text-brand-primary"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              <span className="sr-only">Open main menu</span>
              {mobileMenuOpen ? (
                <X className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Menu className="h-6 w-6" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <div className="md:hidden">
            <div className="space-y-1 pb-3 pt-2">
              {navigation.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="block px-3 py-2 text-base font-medium text-gray-700 hover:bg-gray-50 hover:text-brand-primary"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {item.name}
                </Link>
              ))}
              <div className="px-3 py-2">
                <LanguageSwitcher />
              </div>
              <a
                href={installHref}
                className="mx-3 mt-2 flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-base font-semibold text-white hover:bg-emerald-700"
                onClick={() => setMobileMenuOpen(false)}
              >
                {t('install')}
                <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        )}
      </nav>
    </header>
  );
}
