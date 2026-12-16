import React from 'react';
import { RotateCcw, Search } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

interface Props {
  search: string;
  onSearchChange: (v: string) => void;
  outcomeFilter: string;
  onOutcomeChange: (v: string) => void;
  startDate: string;
  endDate: string;
  onStartDateChange: (v: string) => void;
  onEndDateChange: (v: string) => void;
  onReset: () => void;
}

const OUTCOMES: Array<[string, string]> = [
  ['all', 'allOutcomes'],
  ['missed', 'callOutcomeMissed'],
  ['completed', 'callOutcomeCompleted'],
  ['rejected', 'callOutcomeRejected'],
  ['acceptedelsewhere', 'callOutcomeAcceptedElsewhere'],
];

const CallLogFilters: React.FC<Props> = ({ search, onSearchChange, outcomeFilter, onOutcomeChange, startDate, onStartDateChange, onReset }) => {
  const { t } = useTranslation();
  const filtered = Boolean(search || startDate || outcomeFilter !== 'all');

  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-4">
      <label className="relative min-w-[12rem] flex-1">
        <span className="sr-only">{t('clSearch')}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input type="text" value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder={t('clSearch')} className="input-field h-10 pl-9" />
      </label>
      <label>
        <span className="sr-only">{t('clOutcome')}</span>
        <select value={outcomeFilter} onChange={(e) => onOutcomeChange(e.target.value)} className="input-field h-10 min-w-[10rem]">
          {OUTCOMES.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
        </select>
      </label>
      <label>
        <span className="sr-only">{t('clOnDay')}</span>
        <input type="date" value={startDate} onChange={(e) => onStartDateChange(e.target.value)} title={t('clOnDay')} className="input-field h-10 dark:[color-scheme:dark]" />
      </label>
      {filtered && (
        <button type="button" onClick={onReset} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700">
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {t('clClear')}
        </button>
      )}
    </div>
  );
};

export default CallLogFilters;
