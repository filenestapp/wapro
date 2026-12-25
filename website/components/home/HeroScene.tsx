import {useTranslations} from 'next-intl';
import {
  BarChart3,
  Bell,
  BookOpenText,
  CircleDot,
  Languages,
  LayoutGrid,
  Lock,
  Megaphone,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  UsersRound,
  X,
} from 'lucide-react';

function Ticks({className = ''}: {className?: string}) {
  return (
    <svg viewBox="0 0 18 12" aria-hidden="true" className={`h-3 w-[1.1rem] ${className}`}>
      <path d="m1 6.5 3.2 3.2L10.4 2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m7.6 9.2.5.5 6.2-7.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Mark({className = ''}: {className?: string}) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
      <path d="M8 4h24a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H17l-8.6 6.4c-.9.7-2.2 0-2.2-1.1V31A6 6 0 0 1 2 25V10a6 6 0 0 1 6-6Z" fill="#5B3BEA" />
      <path d="m11.5 17.8 4.1 4.1 9-9" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m21.6 21 .9.9 7-7" fill="none" stroke="#C3EDD0" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const chats = [
  {key: 'maya', name: 'Maya Reyes', initial: 'M', tone: 'bg-sun text-ink', unread: 0, active: true},
  {key: 'ravi', name: 'Ravi Kumar', initial: 'R', tone: 'bg-mint-strong text-leaf-ink', unread: 0, active: false},
  {key: 'ana', name: 'Ana Souza', initial: 'A', tone: 'bg-grape-100 text-grape-800', unread: 2, active: false},
  {key: 'lumi', name: 'Lumi Studio', initial: 'L', tone: 'bg-[#FFE4D6] text-[#8A3511]', unread: 0, active: false},
  {key: 'budi', name: 'Budi Santoso', initial: 'B', tone: 'bg-[#DCEBFF] text-[#1D4E9E]', unread: 1, active: false},
] as const;

const railTools = [UsersRound, Megaphone, BookOpenText, BarChart3];

// A product-accurate still of WA Pro inside WhatsApp Web, built in HTML so it
// stays sharp and is translated. It is complete on first paint; the only
// motion is the reply being sent, then the tag and the reminder (.scene-* in
// globals.css).
export default function HeroScene() {
  const t = useTranslations('home.scene');

  return (
    <figure aria-label={t('label')} className="relative">
      <div className="overflow-hidden rounded-[1.5rem] border border-line bg-white shadow-window" aria-hidden="true">
        {/* Browser bar */}
        <div className="flex h-11 items-center gap-3 border-b border-line bg-paper px-4">
          <div className="flex gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
          </div>
          <div className="mx-auto flex h-7 w-full max-w-sm items-center justify-center gap-1.5 rounded-full bg-white px-3 text-[0.8125rem] text-ink-mute shadow-tile">
            <Lock className="h-3 w-3" />
            web.whatsapp.com
          </div>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-grape-50 ring-1 ring-grape-200">
            <Mark className="h-4 w-4" />
          </span>
        </div>

        <div className="grid sm:grid-cols-[3rem_1fr] md:h-[31rem] md:grid-cols-[3.25rem_1fr_17.5rem] lg:grid-cols-[3.25rem_15.5rem_1fr_18.5rem]">
          {/* WhatsApp Web left navigation rail with WA Pro launcher */}
          <div className="hidden flex-col items-center justify-between border-r border-line bg-[#F5F5F7] py-3 sm:flex">
            <div className="flex flex-col items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink shadow-tile ring-1 ring-line">
                <MessageSquare className="h-4 w-4" />
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-full text-ink-mute">
                <CircleDot className="h-4 w-4" />
              </span>
              <span className="my-1 h-px w-6 bg-line" />
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-grape-600 text-white shadow-tile ring-2 ring-grape-200">
                <LayoutGrid className="h-4 w-4" />
              </span>
              {railTools.map((Icon, index) => (
                <span
                  key={index}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-grape-50 text-grape-700"
                >
                  <Icon className="h-4 w-4" />
                </span>
              ))}
            </div>
            <span className="flex h-8 w-8 items-center justify-center rounded-full text-ink-mute">
              <Settings className="h-4 w-4" />
            </span>
          </div>

          {/* Chat list */}
          <div className="hidden border-r border-line lg:block">
            <div className="p-3">
              <div className="flex h-9 items-center gap-2 rounded-xl bg-paper px-3 text-sm text-ink-mute">
                <Search className="h-4 w-4" />
                {t('search')}
              </div>
            </div>
            <ul>
              {chats.map((chat) => (
                <li
                  key={chat.key}
                  className={`flex items-center gap-3 px-3 py-2.5 ${chat.active ? 'bg-grape-50' : ''}`}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[0.9375rem] font-semibold ${chat.tone}`}>
                    {chat.initial}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[0.9375rem] font-semibold">{chat.name}</span>
                      <span className={`shrink-0 text-xs ${chat.unread ? 'font-semibold text-leaf-ink' : 'text-ink-mute'}`}>
                        {t(`chats.${chat.key}.time`)}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-ink-mute">{t(`chats.${chat.key}.preview`)}</span>
                      {chat.unread > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-leaf px-1.5 text-[0.6875rem] font-bold text-white">
                          {chat.unread}
                        </span>
                      )}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Conversation */}
          <div className="flex min-h-[24rem] flex-col">
            <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-sun text-sm font-semibold">M</span>
              <div className="leading-tight">
                <p className="text-[0.9375rem] font-semibold">Maya Reyes</p>
                <p className="text-xs text-leaf-ink">{t('status')}</p>
              </div>
            </div>

            <div
              className="flex flex-1 flex-col justify-end gap-2.5 px-4 py-5 sm:px-6"
              style={{
                backgroundColor: '#F7F6F3',
                backgroundImage: 'radial-gradient(rgba(22,19,43,0.07) 1px, transparent 1px)',
                backgroundSize: '16px 16px',
              }}
            >
              <span className="self-center rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-ink-mute shadow-bubble">{t('today')}</span>
              <div className="w-64 max-w-[80%] self-end rounded-2xl rounded-tr-md bg-mint p-1.5 text-[0.9375rem] shadow-bubble">
                <div className="grid grid-cols-3 gap-1">
                  <span className="h-16 rounded-xl rounded-tr-md bg-[#3C5BD9]" />
                  <span className="h-16 rounded-xl bg-[#E9B949]" />
                  <span className="h-16 rounded-xl bg-[#D9644A]" />
                </div>
                <p className="px-2 pb-1 pt-2">{t('catalog')}</p>
                <p className="flex items-center justify-between px-2 pb-0.5 text-xs text-ink-mute">
                  <span className="font-semibold text-ink-soft">{t('product')} {t('price')}</span>
                  <span className="inline-flex items-center gap-1">
                    09:12
                    <Ticks className="text-[#3B82F6]" />
                  </span>
                </p>
              </div>
              <div className="max-w-[80%] self-start rounded-2xl rounded-tl-md bg-white px-3.5 py-2 text-[0.9375rem] shadow-bubble">
                {t('incoming')}
                <span className="ml-2 inline-block translate-y-0.5 text-[0.6875rem] text-ink-mute">{t('chats.maya.time')}</span>
              </div>
              <div className="scene-sent-bubble max-w-[80%] self-end rounded-2xl rounded-tr-md bg-mint px-3.5 py-2 text-[0.9375rem] shadow-bubble">
                {t('reply')}
                <span className="ml-2 inline-flex translate-y-0.5 items-center gap-1 text-[0.6875rem] text-ink-mute">
                  10:43
                  <Ticks className="text-[#3B82F6]" />
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 border-t border-line bg-white px-3 py-2.5">
              <div className="flex h-9 flex-1 items-center rounded-full bg-paper px-4 text-sm text-ink-mute">{t('composer')}</div>
              <span className="hidden items-center gap-1 rounded-full bg-grape-50 px-2.5 py-1.5 text-xs font-semibold text-grape-700 sm:inline-flex">
                <Languages className="h-3.5 w-3.5" />
                {t('translate')}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-grape-600 px-2.5 py-1.5 text-xs font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5" />
                {t('aiReply')}
              </span>
            </div>
          </div>

          {/* WA Pro panel */}
          <div className="hidden border-l border-line bg-[#FBFAFF] md:block">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <Mark className="h-5 w-5" />
              <span className="font-display text-[0.9375rem] font-bold">WA Pro</span>
              <X className="ml-auto h-4 w-4 text-ink-mute" />
            </div>
            <div className="space-y-4 p-4">
              <div className="rounded-2xl border border-grape-200 bg-white p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-grape-700">
                  <Sparkles className="h-3.5 w-3.5" />
                  {t('suggestion')}
                </p>
                <p className="mt-2 text-sm leading-snug text-ink-soft">{t('reply')}</p>
                <span className="relative mt-3 inline-grid">
                  <span className="scene-send-label col-start-1 row-start-1 inline-flex items-center justify-center rounded-full bg-grape-600 px-4 py-1.5 text-xs font-bold text-white">
                    {t('send')}
                  </span>
                  <span className="scene-sent-label col-start-1 row-start-1 inline-flex items-center justify-center gap-1 rounded-full bg-mint px-4 py-1.5 text-xs font-bold text-leaf-ink">
                    <Ticks className="h-2.5 w-3.5" />
                    {t('sent')}
                  </span>
                </span>
              </div>

              <div>
                <p className="text-xs font-semibold text-ink-mute">{t('customer')}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="scene-tag rounded-full bg-sun px-2.5 py-1 text-xs font-semibold">{t('tag1')}</span>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold ring-1 ring-line">{t('tag2')}</span>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold ring-1 ring-line">{t('tag3')}</span>
                </div>
                <p className="mt-3 rounded-xl bg-[#FFF5D6] px-3 py-2.5 text-[0.8125rem] leading-snug text-ink-soft">{t('note')}</p>
              </div>

              <div className="scene-reminder flex items-center gap-2.5 rounded-xl bg-white px-3 py-2.5 ring-1 ring-line">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-grape-50 text-grape-700">
                  <Bell className="h-3.5 w-3.5" />
                </span>
                <span className="leading-tight">
                  <span className="block text-xs text-ink-mute">{t('followUp')}</span>
                  <span className="block text-[0.8125rem] font-semibold">{t('followUpTime')}</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
