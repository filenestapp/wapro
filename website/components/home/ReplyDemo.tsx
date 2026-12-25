'use client';

import {useLocale, useTranslations} from 'next-intl';
import {useState} from 'react';
import {Languages, Sparkles} from 'lucide-react';
import {step} from '@/lib/play-step';
import {sampleLanguage} from '@/lib/sample-language';

/** One customer message; the two buttons show and hide what WA Pro adds to it. */
export default function ReplyDemo() {
  const t = useTranslations('home.features.replies');
  const scene = useTranslations('home.scene');
  const demo = useTranslations('features.reply');
  const locale = useLocale();
  const [shown, setShown] = useState({translation: true, reply: true});
  const [touched, setTouched] = useState(false);

  const toggle = (part: keyof typeof shown) => {
    setTouched(true);
    setShown((now) => ({...now, [part]: !now[part]}));
  };
  // First shown by <Play>; after a click by its own animation. Hidden parts keep their room.
  const part = (visible: boolean) => (visible ? (touched ? 'land-now' : 'play-land') : 'invisible');

  return (
    <div className="flex flex-col gap-2.5">
      <div className="max-w-[90%] self-start rounded-2xl rounded-tl-md bg-white px-3.5 py-2 text-[0.9375rem] shadow-bubble">
        <span className="text-ink-mute" lang={sampleLanguage(locale)}>{t('from')}</span>
        <span className={`mt-1.5 flex items-start gap-1.5 border-t border-line pt-1.5 text-ink ${part(shown.translation)}`} style={step(1)}>
          <Languages className="mt-1 h-4 w-4 shrink-0 text-grape-600" aria-hidden="true" />
          {t('to')}
        </span>
      </div>
      <div
        className={`flex max-w-[90%] items-start gap-2 self-end rounded-2xl rounded-tr-md border border-dashed border-grape-200 bg-grape-50 px-3.5 py-2 text-[0.9375rem] text-grape-800 ${part(shown.reply)}`}
        style={step(4)}
      >
        <Sparkles className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
        {t('suggested')}
      </div>
      <div role="group" aria-label={demo('demoLabel')} className="mt-1 flex flex-wrap justify-center gap-2">
        {(
          [
            {key: 'translation', label: scene('translate'), icon: Languages},
            {key: 'reply', label: scene('aiReply'), icon: Sparkles},
          ] as const
        ).map(({key, label, icon: Icon}) => (
          <button
            key={key}
            type="button"
            aria-pressed={shown[key]}
            onClick={() => toggle(key)}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors ${
              shown[key] ? 'bg-grape-600 text-white hover:bg-grape-700' : 'bg-white text-ink-soft ring-1 ring-line hover:text-grape-700'
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
