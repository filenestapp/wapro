'use client';

import Image from 'next/image';
import {useTranslations} from 'next-intl';
import {useId, useRef, useState, type KeyboardEvent} from 'react';
import {BarChart3, BookOpenText, Megaphone, MessageSquareText, UsersRound, Workflow, type LucideIcon} from 'lucide-react';

type TourItem = {
  key: 'replies' | 'bulk' | 'contacts' | 'workflows' | 'knowledge' | 'stats';
  icon: LucideIcon;
  avatar: string;
  image: string;
};

const items: TourItem[] = [
  {key: 'replies', icon: MessageSquareText, avatar: 'bg-grape-600 text-white', image: '/mock-screenshots/assistant-cartoon.png'},
  {key: 'bulk', icon: Megaphone, avatar: 'bg-sun text-ink', image: '/mock-screenshots/bulk-cartoon.png'},
  {key: 'contacts', icon: UsersRound, avatar: 'bg-mint-strong text-leaf-ink', image: '/mock-screenshots/contacts-cartoon.png'},
  {key: 'workflows', icon: Workflow, avatar: 'bg-ink text-white', image: '/mock-screenshots/workflows-cartoon.png'},
  {key: 'knowledge', icon: BookOpenText, avatar: 'bg-grape-100 text-grape-800', image: '/mock-screenshots/knowledge-cartoon.png'},
  {key: 'stats', icon: BarChart3, avatar: 'bg-[#FFE7D6] text-[#9A3B12]', image: '/mock-screenshots/dashboard-cartoon.png'},
];

// Laid out like a chat list: each tool is a "conversation". Tools you have
// not opened yet keep an unread dot, which clears when you open them.
export default function FeatureTour() {
  const t = useTranslations('home.tour');
  const baseId = useId();
  const [active, setActive] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const select = (index: number, focus = false) => {
    setActive(index);
    setSeen((previous) => new Set(previous).add(index));
    if (focus) tabRefs.current[index]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = items.length - 1;
    const next =
      event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    select(next, true);
  };

  const current = items[active];

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr] lg:gap-8">
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={t('listLabel')}
        className="flex gap-2 overflow-x-auto rounded-panel bg-white p-2 lg:flex-col lg:overflow-visible"
      >
        {items.map((item, index) => {
          const Icon = item.icon;
          const selected = index === active;
          return (
            <button
              key={item.key}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              id={`${baseId}-tab-${item.key}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(index)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`flex min-w-[15rem] items-center gap-3 rounded-[1.25rem] px-3 py-3 text-left transition-colors lg:min-w-0 ${
                selected ? 'bg-grape-50' : 'hover:bg-paper'
              }`}
            >
              <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${item.avatar}`} aria-hidden="true">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block font-display text-[1.0625rem] font-bold ${selected ? 'text-grape-700' : 'text-ink'}`}>
                  {t(`items.${item.key}.title`)}
                </span>
                <span className="block truncate text-[0.9375rem] text-ink-mute">{t(`items.${item.key}.preview`)}</span>
              </span>
              {!seen.has(index) && <span className="h-3 w-3 shrink-0 rounded-full bg-sun ring-2 ring-white" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${current.key}`}
        className="rounded-panel bg-white p-3 sm:p-4"
      >
        <div className="overflow-hidden rounded-[1.25rem] border border-line">
          <Image
            key={current.image}
            src={current.image}
            alt={t(`items.${current.key}.title`)}
            width={1280}
            height={720}
            sizes="(min-width: 1024px) 720px, 100vw"
            className="h-auto w-full"
          />
        </div>
        <div className="px-2 pb-2 pt-5 sm:px-3">
          <h3 className="text-h3 font-bold">{t(`items.${current.key}.title`)}</h3>
          <p className="mt-2 max-w-[60ch] text-ink-soft">{t(`items.${current.key}.body`)}</p>
        </div>
      </div>
    </div>
  );
}
