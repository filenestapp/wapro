import {useTranslations} from 'next-intl';
import {ArrowDown, CalendarClock, FileText, Languages, Sparkles, Webhook} from 'lucide-react';
import type {ReactNode} from 'react';

function Tile({
  title,
  body,
  visual,
  className = '',
  layout = 'stack',
}: {
  title: string;
  body: string;
  visual: ReactNode;
  className?: string;
  layout?: 'stack' | 'side';
}) {
  return (
    <article
      className={`flex flex-col gap-6 rounded-[1.75rem] border border-line bg-white p-5 shadow-tile sm:p-6 ${
        layout === 'side' ? 'lg:flex-row-reverse lg:items-center lg:gap-10' : ''
      } ${className}`}
    >
      <div className={`rounded-[1.25rem] bg-paper p-5 ${layout === 'side' ? 'lg:flex-1' : ''}`} aria-hidden="true">
        {visual}
      </div>
      <div className={`px-1 ${layout === 'side' ? 'lg:w-[22rem]' : ''}`}>
        <h3 className="text-[1.375rem] font-bold leading-tight">{title}</h3>
        <p className="mt-2 text-ink-soft">{body}</p>
      </div>
    </article>
  );
}

const bulkNames = ['Ana', 'Budi', 'Chen'];
const barHeights = [38, 56, 47, 72, 64, 30, 22];

export default function FeatureGrid() {
  const t = useTranslations('home.features');

  return (
    <div className="grid gap-4 lg:grid-cols-6">
      <Tile
        className="lg:col-span-3"
        title={t('replies.title')}
        body={t('replies.body')}
        visual={
          <div className="flex min-h-[13rem] flex-col justify-center gap-2.5">
            <div className="max-w-[85%] self-start rounded-2xl rounded-tl-md bg-white px-3.5 py-2 text-[0.9375rem] shadow-bubble">
              <span className="text-ink-mute">{t('replies.from')}</span>
              <span className="mt-1.5 flex items-center gap-1.5 border-t border-line pt-1.5 text-ink">
                <Languages className="h-4 w-4 shrink-0 text-grape-600" />
                {t('replies.to')}
              </span>
            </div>
            <span className="ml-1 text-xs text-ink-mute">{t('replies.translated')}</span>
            <div className="flex max-w-[85%] items-start gap-2 self-end rounded-2xl rounded-tr-md border border-dashed border-grape-200 bg-grape-50 px-3.5 py-2 text-[0.9375rem] text-grape-800">
              <Sparkles className="mt-1 h-4 w-4 shrink-0" />
              {t('replies.suggested')}
            </div>
          </div>
        }
      />

      <Tile
        className="lg:col-span-3"
        title={t('bulk.title')}
        body={t('bulk.body')}
        visual={
          <div className="flex min-h-[13rem] flex-col justify-center">
            <div className="flex flex-col gap-2">
              {bulkNames.map((name, index) => (
                <div key={name} className="flex items-center justify-end gap-2">
                  <p className="max-w-[85%] rounded-2xl rounded-tr-md bg-mint px-3.5 py-2 text-[0.9375rem] shadow-bubble">
                    {t('bulk.template', {name})}
                  </p>
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      ['bg-sun text-ink', 'bg-[#DCEBFF] text-[#1D4E9E]', 'bg-grape-100 text-grape-800'][index]
                    }`}
                  >
                    {name[0]}
                  </span>
                </div>
              ))}
            </div>
            <span className="mt-4 inline-flex w-fit items-center gap-1.5 self-end rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-ink shadow-tile">
              <CalendarClock className="h-4 w-4 text-grape-600" />
              {t('bulk.scheduled')}
            </span>
          </div>
        }
      />

      <Tile
        className="lg:col-span-2"
        title={t('contacts.title')}
        body={t('contacts.body')}
        visual={
          <div className="flex min-h-[10rem] flex-wrap content-center gap-2">
            {t('contacts.tags')
              .split('|')
              .map((tag, index) => (
                <span
                  key={tag}
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                    index === 0
                      ? 'bg-sun text-ink'
                      : index === 1
                        ? 'bg-grape-600 text-white'
                        : index === 2
                          ? 'bg-mint text-leaf-ink'
                          : 'bg-white text-ink ring-1 ring-line'
                  }`}
                >
                  {tag}
                </span>
              ))}
          </div>
        }
      />

      <Tile
        className="lg:col-span-2"
        title={t('workflows.title')}
        body={t('workflows.body')}
        visual={
          <div className="flex min-h-[10rem] flex-col items-center justify-center gap-1">
            <span className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold shadow-tile">{t('workflows.trigger')}</span>
            <ArrowDown className="h-4 w-4 text-ink-mute" />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-grape-600 px-3 py-1.5 text-sm font-semibold text-white">
              <Webhook className="h-4 w-4" />
              n8n / Zoho CRM
            </span>
            <ArrowDown className="h-4 w-4 text-ink-mute" />
            <span className="rounded-full bg-mint px-3 py-1.5 text-sm font-semibold text-leaf-ink">{t('workflows.done')}</span>
          </div>
        }
      />

      <Tile
        className="lg:col-span-2"
        title={t('knowledge.title')}
        body={t('knowledge.body')}
        visual={
          <div className="flex min-h-[10rem] flex-col justify-center gap-2">
            <p className="font-semibold">{t('knowledge.q')}</p>
            <p className="rounded-xl bg-white px-3 py-2.5 text-[0.9375rem] text-ink-soft shadow-tile">{t('knowledge.a')}</p>
            <p className="flex items-center gap-1.5 text-xs text-ink-mute">
              <FileText className="h-3.5 w-3.5" />
              {t('knowledge.source')}
            </p>
          </div>
        }
      />

      <Tile
        className="lg:col-span-6"
        layout="side"
        title={t('stats.title')}
        body={t('stats.body')}
        visual={
          <div>
            <p className="text-sm font-semibold text-ink-soft">{t('stats.label')}</p>
            <div className="mt-4 grid h-36 grid-cols-7 items-end gap-2 sm:gap-4">
              {t('stats.days')
                .split('|')
                .map((day, index) => (
                  <div key={`${day}-${index}`} className="flex h-full flex-col items-center justify-end gap-2">
                    <span
                      className={`w-full max-w-12 rounded-t-lg ${index === 3 ? 'bg-grape-600' : 'bg-grape-200'}`}
                      style={{height: `${barHeights[index]}%`}}
                    />
                    <span className="text-xs text-ink-mute">{day}</span>
                  </div>
                ))}
            </div>
          </div>
        }
      />
    </div>
  );
}
