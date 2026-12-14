import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

type StatsRange = 'today' | 'week' | 'month' | 'custom';

interface StatCardProps {
  label: string;
  value: number;
  color: string;
}

const StatCard: React.FC<StatCardProps> = ({ label, value, color }) => (
  <div className="text-center rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 shadow-sm">
    <div className={`text-2xl font-bold ${color}`}>{value}</div>
    <div className="text-sm text-gray-600 dark:text-gray-400">{label}</div>
  </div>
);

interface Props {
  statsRange: StatsRange;
  onRangeChange: (r: StatsRange) => void;
  statsStart: string;
  statsEnd: string;
  onStatsStartChange: (v: string) => void;
  onStatsEndChange: (v: string) => void;
  stats: { incomingMissed: number; outgoingMissed: number; outgoingAnswered: number; incomingAnswered: number };
}

const CallLogStats: React.FC<Props> = ({
  statsRange,
  onRangeChange,
  statsStart,
  statsEnd,
  onStatsStartChange,
  onStatsEndChange,
  stats
}) => {
  const { t } = useTranslation();

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('callLogs') || 'Call Logs'}</h3>
        <div className="flex items-center gap-2">
          {(['today', 'week', 'month', 'custom'] as const).map((range) => (
            <button
              key={range}
              onClick={() => onRangeChange(range)}
              className={`px-3 py-1.5 rounded-md text-sm ${
                statsRange === range
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {range === 'today' ? (t('today') || 'Today') :
                range === 'week' ? (t('thisWeek') || 'This Week') :
                range === 'month' ? (t('thisMonth') || 'This Month') :
                (t('custom') || 'Custom')}
            </button>
          ))}
        </div>
        {statsRange === 'custom' && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={statsStart}
              onChange={(e) => onStatsStartChange(e.target.value)}
              className="input-field text-sm py-1.5"
            />
            <input
              type="date"
              value={statsEnd}
              onChange={(e) => onStatsEndChange(e.target.value)}
              className="input-field text-sm py-1.5"
            />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label={t('incomingMissed') || 'Incoming missed'} value={stats.incomingMissed} color="text-red-600" />
        <StatCard label={t('outgoingMissed') || 'Outgoing missed'} value={stats.outgoingMissed} color="text-red-600" />
        <StatCard label={t('outgoingAnswered') || 'Outgoing answered'} value={stats.outgoingAnswered} color="text-green-600" />
        <StatCard label={t('incomingAnswered') || 'Incoming answered'} value={stats.incomingAnswered} color="text-green-600" />
      </div>
    </div>
  );
};

export default CallLogStats;
