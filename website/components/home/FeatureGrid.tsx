import {useTranslations} from 'next-intl';
import {BarChart3, BookOpenText, CalendarClock, Clock, UsersRound, Workflow} from 'lucide-react';
import type {ReactNode} from 'react';
import PlanBadge from '@/components/PlanBadge';
import Play from '@/components/Play';
import ReplyDemo from '@/components/home/ReplyDemo';
import {step} from '@/lib/play-step';

function Tile({title, body, visual}: {title: string; body: string; visual: ReactNode}) {
  return (
    <article className="flex flex-col gap-5 rounded-[1.75rem] border border-line bg-white p-5 shadow-tile lg:row-span-2 lg:grid lg:grid-rows-subgrid">
      <Play className="flex flex-col justify-center rounded-[1.25rem] bg-paper p-4">{visual}</Play>
      <div className="px-1 pb-1">
        <h3 className="text-[1.375rem] font-bold leading-tight">{title}</h3>
        <p className="mt-2 text-ink-soft">{body}</p>
      </div>
    </article>
  );
}

const bulkNames = ['Ana', 'Budi', 'Chen'];
const tones = ['bg-sun text-ink', 'bg-[#DCEBFF] text-[#1D4E9E]', 'bg-grape-100 text-grape-800'];
const waitingNames = ['Maya Reyes', 'Ravi Kumar', 'Ana Souza'];

const more = [
  {key: 'contacts', icon: UsersRound, plan: 'free'},
  {key: 'knowledge', icon: BookOpenText, plan: 'pro'},
  {key: 'workflows', icon: Workflow, plan: 'pro'},
  {key: 'stats', icon: BarChart3, plan: 'pro'},
] as const;

/** The three main jobs with a picture each, then the rest as short notes. */
export default function FeatureGrid() {
  const t = useTranslations('home.features');
  const waiting = t('followUp.waiting').split('|');

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-3 lg:grid-rows-[auto_auto]">
        <Tile
          title={t('replies.title')}
          body={t('replies.body')}
          visual={<ReplyDemo />}
        />
        <Tile
          title={t('followUp.title')}
          body={t('followUp.body')}
          visual={
            <div className="rounded-2xl bg-white p-2 shadow-tile ring-1 ring-line" aria-hidden="true">
              <p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-ink-mute">{t('followUp.listTitle')}</p>
              {waitingNames.map((name, index) => (
                <div key={name} className="play-land flex items-center gap-2.5 rounded-xl px-2.5 py-2" style={step(index)}>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${tones[index]}`}>{name[0]}</span>
                  <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">{name}</span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-ink-mute">
                    <Clock className="h-3.5 w-3.5" />
                    {waiting[index]}
                  </span>
                </div>
              ))}
            </div>
          }
        />
        <Tile
          title={t('bulk.title')}
          body={t('bulk.body')}
          visual={
            <>
              <div className="flex flex-col gap-2" aria-hidden="true">
                {bulkNames.map((name, index) => (
                  <div key={name} className="play-land flex items-center justify-end gap-2" style={step(index + 1)}>
                    <p className="rounded-2xl rounded-tr-md bg-mint px-3.5 py-2 text-[0.9375rem] shadow-bubble">{t('bulk.template', {name})}</p>
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${tones[index]}`}>{name[0]}</span>
                  </div>
                ))}
              </div>
              <span className="play-pop mt-3 inline-flex w-fit items-center gap-1.5 self-end rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-ink shadow-tile" aria-hidden="true">
                <CalendarClock className="h-4 w-4 text-grape-600" />
                {t('bulk.scheduled')}
              </span>
            </>
          }
        />
      </div>
      <ul className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
        {more.map(({key, icon: Icon, plan}) => (
          <li key={key} className="flex gap-3.5 lg:block">
            <Icon className="mt-0.5 h-6 w-6 shrink-0 text-grape-600" aria-hidden="true" />
            <div>
              <h3 className="text-[1.125rem] font-bold leading-tight lg:mt-3">{t(`${key}.title`)}</h3>
              <p className="mt-1.5 text-[0.9375rem] text-ink-soft">{t(`${key}.body`)}</p>
              <PlanBadge plan={plan} className="mt-3" />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
