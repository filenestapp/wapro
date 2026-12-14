'use client';

import {useTranslations} from 'next-intl';
import {useLocale} from 'next-intl';
import Link from 'next/link';
import {ArrowRight} from 'lucide-react';
import {CHROME_WEB_STORE_URL} from '@/lib/seo';

export default function Footer() {
  const t = useTranslations('footer');
  const tNav = useTranslations('nav');
  const locale = useLocale();

  const productLinks = [
    {name: tNav('features'), href: `/${locale}/features`},
    {name: tNav('pricing'), href: `/${locale}/pricing`},
    {name: tNav('plugins'), href: `/${locale}/plugins`},
    {name: tNav('download'), href: `/${locale}/download`},
  ];

  const companyLinks = [
    {name: tNav('home'), href: `/${locale}`},
    {name: tNav('features'), href: `/${locale}/features`},
    {name: tNav('pricing'), href: `/${locale}/pricing`},
  ];

  const legalLinks = [
    {name: t('privacy'), href: `/${locale}/privacy`},
    {name: t('terms'), href: `/${locale}/terms`},
  ];

  return (
    <footer className="border-t border-slate-200 bg-[#fbfcf8]">
      <div className="container mx-auto px-4 py-12 sm:px-6 lg:px-8">
        <div className="mb-12 grid gap-6 rounded-[8px] border border-slate-200 bg-white p-6 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="text-2xl font-semibold text-slate-950">Turn WhatsApp Web into a productivity workspace</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Add contacts, bulk messaging, templates, AI tools, workflows, plugins, and analytics directly to WhatsApp Web.
            </p>
          </div>
          <Link
            href={`/${locale}/download`}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700"
          >
            {tNav('install')}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
          {/* Brand */}
          <div className="col-span-1">
            <div className="flex items-center space-x-2 mb-4">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600">
                <span className="text-lg font-bold text-white">W</span>
              </div>
              <span className="text-xl font-semibold text-slate-950">Wapro.ai</span>
            </div>
            <p className="mb-4 text-sm leading-6 text-slate-600">
              WhatsApp Web productivity assistant for contact operations, campaigns, automation, AI, plugins, and analytics.
            </p>
            <a
              href={CHROME_WEB_STORE_URL}
              className="text-sm font-medium text-emerald-700 underline underline-offset-4 hover:text-emerald-800"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('extensionStore')}
            </a>
          </div>

          {/* Product */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-slate-950">{t('product')}</h3>
            <ul className="space-y-3">
              {productLinks.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-sm text-slate-600 transition-colors hover:text-emerald-700"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Company */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-slate-950">{t('company')}</h3>
            <ul className="space-y-3">
              {companyLinks.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-sm text-slate-600 transition-colors hover:text-emerald-700"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-slate-950">{t('legal')}</h3>
            <ul className="space-y-3">
              {legalLinks.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-sm text-slate-600 transition-colors hover:text-emerald-700"
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-12 border-t border-slate-200 pt-8">
          <p className="text-center text-sm text-slate-600">
            {t('copyright')}
          </p>
        </div>
      </div>
    </footer>
  );
}
