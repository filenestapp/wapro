import {useTranslations} from 'next-intl';
import {Sparkles, Tag} from 'lucide-react';
import PlayWhenVisible from './PlayWhenVisible';

function DoubleTick({className = ''}: {className?: string}) {
  return (
    <svg viewBox="0 0 18 12" aria-hidden="true" className={`h-3 w-[1.1rem] ${className}`}>
      <path d="m1 6.5 3.2 3.2L10.4 2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m7.6 9.2.5.5 6.2-7.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const delay = (ms: number) => ({animationDelay: `${ms}ms`});

// A scripted moment from a real workday: a customer asks, WA Pro suggests,
// the teammate sends, the customer is tagged. It plays once on load.
export default function HeroChat() {
  const t = useTranslations('home.demo');

  return (
    <figure className="relative" aria-label={t('label')}>
      <PlayWhenVisible className="overflow-hidden rounded-panel border border-line bg-white shadow-window">
        <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sun font-display text-lg font-extrabold text-ink" aria-hidden="true">
            M
          </span>
          <div className="leading-tight">
            <p className="font-display text-lg font-bold">{t('contact')}</p>
            <p className="text-sm text-leaf-ink">{t('status')}</p>
          </div>
        </div>

        <div className="grid sm:grid-cols-[1fr_13.5rem]">
          <div
            className="flex min-h-[19rem] flex-col gap-3 px-4 py-5 sm:px-5"
            style={{
              backgroundColor: '#F8F6FF',
              backgroundImage: 'radial-gradient(#E4DAFF 1.1px, transparent 1.1px)',
              backgroundSize: '18px 18px',
            }}
          >
            <div className="chat-step bubble-in max-w-[85%] self-start" style={delay(300)}>
              <p>{t('incoming')}</p>
              <p className="mt-1 text-right text-xs text-ink-mute">{t('time')}</p>
            </div>

            <div className="chat-typing flex w-fit items-center gap-1 self-end rounded-full bg-mint px-3.5 py-3" style={delay(1100)} aria-hidden="true">
              <span className="h-1.5 w-1.5 rounded-full bg-leaf-ink" />
              <span className="h-1.5 w-1.5 rounded-full bg-leaf-ink" />
              <span className="h-1.5 w-1.5 rounded-full bg-leaf-ink" />
            </div>

            <div className="chat-step bubble-out max-w-[85%] self-end" style={delay(2450)}>
              <p>{t('reply')}</p>
              <p className="mt-1 flex items-center justify-end gap-1 text-xs text-ink-mute">
                {t('time')}
                <span className="tick-read inline-flex" style={delay(2950)}>
                  <DoubleTick />
                </span>
              </p>
            </div>

            <div className="chat-step mt-auto inline-flex w-fit items-center gap-1.5 self-start rounded-full bg-sun px-3 py-1.5 text-sm font-semibold text-ink" style={delay(3100)}>
              <Tag className="h-3.5 w-3.5" aria-hidden="true" />
              {t('tag')}
            </div>
          </div>

          <aside className="border-t border-line bg-grape-50 p-4 sm:border-l sm:border-t-0">
            <p className="flex items-center gap-2 font-display font-bold text-grape-700">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {t('panel')}
            </p>
            <div className="chat-step mt-3 rounded-2xl bg-white p-3 shadow-bubble" style={delay(900)}>
              <p className="text-xs font-semibold text-ink-mute">{t('suggestion')}</p>
              <p className="mt-1.5 text-[0.9375rem] leading-snug">{t('reply')}</p>
              <span className="mt-3 inline-flex rounded-full bg-grape-600 px-3.5 py-1.5 text-sm font-bold text-white">
                {t('send')}
              </span>
            </div>
          </aside>
        </div>
      </PlayWhenVisible>
    </figure>
  );
}
