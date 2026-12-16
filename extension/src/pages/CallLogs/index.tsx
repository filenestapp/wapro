import React from 'react';
import { Loader, Phone } from 'lucide-react';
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
    <div className="h-full flex-1 overflow-y-auto bg-[#FAF9FF] dark:bg-gray-900">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
        <header className="min-w-0">
          <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('clTitle')}</h1>
          <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('clSubtitle')}</p>
        </header>

        <CallLogStats
          statsRange={statsRange}
          onRangeChange={setStatsRange}
          statsStart={statsStart}
          statsEnd={statsEnd}
          onStatsStartChange={setStatsStart}
          onStatsEndChange={setStatsEnd}
          stats={stats}
        />

        <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-label={t('clTitle')}>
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

          {filteredLogs.length === 0 ? (
            <div className="flex flex-col items-center border-t border-gray-100 px-6 py-10 text-center dark:border-gray-700/70">
              {loading ? (
                <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
              ) : (
                <>
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                    <Phone className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-[#16132B] dark:text-gray-100">{t('clEmptyTitle')}</p>
                  <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">{t('clEmptyBody')}</p>
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-700/70 dark:border-gray-700/70">
              {paginatedLogs.map((log) => {
                const p = getParticipants(log);
                const remote = p.remoteId || (p.direction === 'outgoing' ? p.toId : p.fromId);
                return <CallLogCard key={log.id} log={log} name={remote ? (contactNames[remote] || remote) : '-'} outgoing={p.direction === 'outgoing'} />;
              })}
            </ul>
          )}

          {filteredLogs.length > paginatedLogs.length && (
            <div className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-3 text-sm text-gray-600 dark:border-gray-700/70 dark:text-gray-300">
              <span className="tabular-nums">{startItem}–{endItem} / {filteredLogs.length}</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={handlePrevPage} disabled={page === 1} className="h-9 rounded-xl border border-gray-200 px-3 text-sm font-medium hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">
                  {t('previous')}
                </button>
                <span className="tabular-nums">{page} / {totalPages}</span>
                <button type="button" onClick={handleNextPage} disabled={page === totalPages} className="h-9 rounded-xl border border-gray-200 px-3 text-sm font-medium hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700">
                  {t('next')}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default CallLogs;
