'use client';

import {useLocale, useTranslations} from 'next-intl';
import {useState, type ReactNode} from 'react';
import {Languages, Sparkles, Zap} from 'lucide-react';
import {sampleLanguage} from '@/lib/sample-language';

const icons = [Zap, Languages, Sparkles];

/** The buttons above the message box: quick replies, translation and AI reply. */
export default function ReplyTabs() {
  const t = useTranslations('features.reply');
  const chat = useTranslations('home.features.replies');
  const locale = useLocale();
  const [active, setActive] = useState(0);
  const [touched, setTouched] = useState(false);

  const customer = (
    <p className="w-fit max-w-[88%] rounded-2xl rounded-tl-md bg-paper px-3.5 py-2.5 text-[0.9375rem]" lang={sampleLanguage(locale)}>
      {chat('from')}
    </p>
  );
  const panels: ReactNode[] = [
    <>
      <p className="px-3 pb-1 pt-2 text-xs font-semibold text-ink-mute">{t('savedTitle')}</p>
      {(['saved1', 'saved2', 'saved3'] as const).map((key, index) => (
        <div key={key} className={`rounded-xl px-3 py-2.5 ${index === 0 ? 'bg-grape-50' : ''}`}>
          <span className="block text-[0.9375rem] font-semibold">{t(`${key}Title`)}</span>
          <span className="block text-[0.9375rem] text-ink-soft">{t(key)}</span>
        </div>
      ))}
    </>,
    <div key="translate" className="space-y-2.5 p-3">
      {customer}
      <p className="flex items-start gap-2 px-1 text-[0.9375rem] font-semibold">
        <Languages className="mt-1 h-4 w-4 shrink-0 text-grape-600" aria-hidden="true" />
        {chat('to')}
      </p>
    </div>,
    <div key="ai" className="space-y-2.5 p-3">
      {customer}
      <p className="ml-auto flex w-fit max-w-[88%] items-start gap-2 rounded-2xl rounded-tr-md border border-dashed border-grape-200 bg-grape-50 px-3.5 py-2.5 text-[0.9375rem] text-grape-800">
        <Sparkles className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
        {chat('suggested')}
      </p>
    </div>,
  ];

  return (
    <div>
      <div role="group" aria-label={t('demoLabel')} className="flex flex-wrap gap-1.5">
        {t('tools')
          .split('|')
          .map((tool, index) => {
            const Icon = icons[index];
            return (
              <button
                key={tool}
                type="button"
                aria-pressed={active === index}
                onClick={() => {
                  setTouched(true);
                  setActive(index);
                }}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors ${
                  active === index ? 'bg-grape-600 text-white' : 'bg-white text-ink-soft ring-1 ring-line hover:text-grape-700'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tool}
              </button>
            );
          })}
      </div>
      {/* All panels share one cell, so switching does not move the page. */}
      <div className="mt-4 grid rounded-2xl bg-white p-2 shadow-tile ring-1 ring-line">
        {panels.map((panel, index) => (
          <div key={index} className={`col-start-1 row-start-1 ${active === index ? (touched ? 'swap-in' : '') : 'invisible'}`}>
            {panel}
          </div>
        ))}
      </div>
    </div>
  );
}
