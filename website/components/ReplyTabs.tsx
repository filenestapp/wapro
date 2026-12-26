'use client';

import {useLocale, useTranslations} from 'next-intl';
import {useState} from 'react';
import {Languages, Sparkles, Zap} from 'lucide-react';
import Shot from '@/components/Shot';

const icons = [Zap, Languages, Sparkles];
const shots = ['reply-quick', 'reply-translate', 'reply-draft'] as const;

/** Shows one picture at a time: quick replies, translation and AI reply. */
export default function ReplyTabs() {
  const t = useTranslations('features.reply');
  const locale = useLocale();
  const [active, setActive] = useState(0);
  const [touched, setTouched] = useState(false);

  const alts = t('shots').split('|');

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
      <div className="mt-5 grid items-center">
        {shots.map((name, index) => (
          <div key={name} className={`col-start-1 row-start-1 ${active === index ? (touched ? 'swap-in' : '') : 'invisible'}`}>
            <Shot name={name} locale={locale} alt={alts[index]} />
          </div>
        ))}
      </div>
    </div>
  );
}
