import React from 'react';
import { Search, RotateCcw } from 'lucide-react';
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

const CallLogFilters: React.FC<Props> = ({
  search,
  onSearchChange,
  outcomeFilter,
  onOutcomeChange,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onReset
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-wrap items-center gap-3 flex-1">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('searchPhoneNumber') || 'Search phone number...'}
            className="input-field pl-10 w-60"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={outcomeFilter}
            onChange={(e) => onOutcomeChange(e.target.value)}
            className="input-field text-sm py-1.5 min-w-[140px]"
          >
            <option value="all">{t('allOutcomes') || 'All Outcomes'}</option>
            <option value="missed">{t('callOutcomeMissed') || 'Missed'}</option>
            <option value="completed">{t('callOutcomeCompleted') || 'Completed'}</option>
            <option value="rejected">{t('callOutcomeRejected') || 'Rejected'}</option>
            <option value="acceptedelsewhere">{t('callOutcomeAcceptedElsewhere') || 'Accepted Elsewhere'}</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            className="input-field text-sm py-1.5"
            title={t('startDate') || 'Start date'}
          />
          {/* <input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="input-field text-sm py-1.5"
            title={t('endDate') || 'End date'}
          /> */}
        </div>

        <button
          onClick={onReset}
          className="btn-secondary text-sm inline-flex items-center gap-2"
          title={t('resetFilters') || 'Reset filters'}
        >
          <RotateCcw size={14} />
          {t('reset') || 'Reset'}
        </button>
      </div>
    </div>
  );
};

export default CallLogFilters;
