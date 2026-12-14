import React from 'react';
import { Filter } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import CallLogFilters from './components/CallLogFilters';
import CallLogStats from './components/CallLogStats';
import CallLogCard from './components/CallLogCard';
import { useCallLogs } from './hooks/useCallLogs';

const CallLogs: React.FC = () => {
  const { t } = useTranslation();
  const {
    loading,
    search,
    setSearch,
    outcomeFilter,
    setOutcomeFilter,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    handleReset,
    paginatedLogs,
    contactNames,
    getParticipants,
    statsRange,
    setStatsRange,
    statsStart,
    setStatsStart,
    statsEnd,
    setStatsEnd,
    stats,
    totalPages,
    page,
    handlePrevPage,
    handleNextPage,
    startItem,
    endItem,
    filteredLogs,
    setPage,
  } = useCallLogs();

  return (
    <div className="p-6 space-y-6 h-full overflow-y-auto">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {t('callLogs') || 'Call Logs'}
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
            {t('callLogsDescription') || 'Call Logs Description'}
          </p>
      </div>

      <CallLogFilters
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        outcomeFilter={outcomeFilter}
        onOutcomeChange={(v) => { setOutcomeFilter(v); setPage(1); }}
        startDate={startDate}
        endDate={endDate}
        onStartDateChange={(v) => { setStartDate(v); setPage(1); }}
        onEndDateChange={(v) => { setEndDate(v); setPage(1); }}
        onReset={handleReset}
      />

      <CallLogStats
        statsRange={statsRange}
        onRangeChange={setStatsRange}
        statsStart={statsStart}
        statsEnd={statsEnd}
        onStatsStartChange={setStatsStart}
        onStatsEndChange={setStatsEnd}
        stats={stats}
      />

      {filteredLogs.length === 0 && (
        <div className="text-center text-gray-500 dark:text-gray-400 py-8 border border-dashed border-gray-300 dark:border-gray-700 rounded-lg">
          {loading ? (t('loading') || 'Loading...') : (t('noData') || 'No call logs')}
        </div>
      )}

      <div className="space-y-3">
        {paginatedLogs.map((log) => {
          const participants = getParticipants(log);
          const selfName = t('me') || 'Me';
          const fromName = participants.fromIsSelf
            ? selfName
            : (participants.fromId ? (contactNames[participants.fromId] || participants.fromId) : '-');
          const toName = participants.toIsSelf
            ? selfName
            : (participants.toId ? (contactNames[participants.toId] || participants.toId) : '-');
          return <CallLogCard key={log.id} log={log} fromName={fromName} toName={toName} />;
        })}

        {filteredLogs.length > paginatedLogs.length && (
          <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-300">
            <div className="flex items-center gap-2">
              <Filter size={16} />
              <span>{startItem}-{endItem} / {filteredLogs.length}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handlePrevPage}
                disabled={page === 1}
                className="btn-secondary px-2 py-1 disabled:opacity-50"
              >
                {t('previous') || 'Prev'}
              </button>
              <span>{page} / {totalPages}</span>
              <button
                onClick={handleNextPage}
                disabled={page === totalPages}
                className="btn-secondary px-2 py-1 disabled:opacity-50"
              >
                {t('next') || 'Next'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CallLogs;
