import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

type StatsRange = 'today' | 'week' | 'month' | 'custom';
const RANGES: StatsRange[] = ['today', 'week', 'month', 'custom'];

interface Props {
  statsRange: StatsRange;
  onRangeChange: (r: StatsRange) => void;
  statsStart: string;
  statsEnd: string;
  onStatsStartChange: (v: string) => void;
  onStatsEndChange: (v: string) => void;
  stats: { incomingMissed: number; outgoingMissed: number; outgoingAnswered: number; incomingAnswered: number };
}

const CallLogStats: React.FC<Props> = ({ statsRange, onRangeChange, statsStart, statsEnd, onStatsStartChange, onStatsEndChange, stats }) => {
  const { t } = useTranslation();
  const tiles = [
    { key: 'incomingMissed', label: t('clTileMissedByYou'), value: stats.incomingMissed, danger: stats.incomingMissed > 0 },
    { key: 'incomingAnswered', label: t('clTileAnsweredByYou'), value: stats.incomingAnswered },
    { key: 'outgoingAnswered', label: t('clTileTheyAnswered'), value: stats.outgoingAnswered },
    { key: 'outgoingMissed', label: t('clTileNoAnswer'), value: stats.outgoingMissed },
  ];

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800" aria-labelledby="cl-summary">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="cl-summary" className="mr-auto text-sm font-semibold text-gray-600 dark:text-gray-300">{t('clSummary')}</h2>
        <div role="radiogroup" aria-label={t('clPeriod')} className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900/60">
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              role="radio"
              aria-checked={statsRange === range}
              onClick={() => onRangeChange(range)}
              className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm ${
                statsRange === range
                  ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              {t(`clRange_${range}`)}
            </button>
          ))}
        </div>
      </div>
      {statsRange === 'custom' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <input type="date" aria-label={t('startDate')} value={statsStart} onChange={(e) => onStatsStartChange(e.target.value)} className="input-field h-9 w-auto dark:[color-scheme:dark]" />
          <span>{t('clTo')}</span>
          <input type="date" aria-label={t('endDate')} value={statsEnd} onChange={(e) => onStatsEndChange(e.target.value)} className="input-field h-9 w-auto dark:[color-scheme:dark]" />
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.key} className="rounded-xl bg-[#FAF9FF] px-3 py-3 dark:bg-gray-900/40">
            <dt className="text-xs text-gray-500 dark:text-gray-400">{tile.label}</dt>
            <dd className={`mt-1 text-xl font-semibold tabular-nums ${tile.danger ? 'text-[#B42318] dark:text-red-400' : 'text-[#16132B] dark:text-gray-50'}`}>{tile.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

export default CallLogStats;
