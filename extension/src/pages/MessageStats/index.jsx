import React, { useEffect, useRef, useState } from 'react';
import { Loader, MoreHorizontal, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { messageStatsService } from '../../services/messageStatsService';
import DailyChart from './components/DailyChart';
import { useReport } from './hooks/useReport';
import { durationParts, percentChange } from './utils/reportModel';

const PERIODS = [7, 30];

const formatNumber = (value) => new Intl.NumberFormat().format(value);

const Tile = ({ label, value, note, noteTone = 'muted' }) => (
  <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3.5 dark:border-gray-700 dark:bg-gray-800">
    <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
    <p className="mt-1 text-2xl font-semibold tabular-nums text-[#16132B] dark:text-gray-50">{value}</p>
    <p className={`mt-0.5 min-h-[1rem] text-xs ${noteTone === 'warn' ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
      {note}
    </p>
  </div>
);

const MessageStats = ({ onPageChange }) => {
  const { t } = useTranslation();
  const { showToast, showConfirm } = useNotification();
  const [days, setDays] = useState(7);
  const [contactId, setContactId] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const report = useReport(days, contactId);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (!menuRef.current?.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Drop a contact filter that has no messages in the newly chosen period.
  useEffect(() => {
    if (!report.loading && contactId && !report.contactOptions.some((option) => option.id === contactId)) {
      setContactId('');
    }
  }, [report.loading, report.contactOptions, contactId]);

  const { totals, previousTotals } = report;
  const change = report.hasPrevious ? percentChange(totals.received, previousTotals.received) : null;
  const changeNote = change === null
    ? t('rpNoEarlier')
    : totals.received === 0
      ? t('rpEarlierOnly', { days, count: previousTotals.received })
      : change === 0
      ? t('rpSameAsBefore', { days })
      : t(change > 0 ? 'rpMoreThanBefore' : 'rpFewerThanBefore', { percent: Math.abs(change), days });
  const duration = durationParts(totals.avgResponseMs);
  const contactName = report.contactOptions.find((option) => option.id === contactId)?.name;

  const confirmReset = () => {
    setMenuOpen(false);
    showConfirm({
      title: contactId ? t('rpResetContactTitle', { name: contactName }) : t('rpResetAllTitle'),
      message: contactId ? t('rpResetContactBody') : t('rpResetAllBody'),
      type: 'danger',
      onConfirm: async () => {
        const result = contactId
          ? await messageStatsService.resetContactStats(contactId)
          : await messageStatsService.resetStats();
        showToast({ type: result?.success ? 'success' : 'error', message: result?.success ? t('rpResetDone') : t('rpResetFailed') });
        report.reload();
      },
    });
  };

  const openChatAnalysis = () => {
    if (contactId) sessionStorage.setItem('aiAnalysisSelectedContact', contactId);
    onPageChange?.('ai-analysis');
  };

  return (
    <div className="theme-grape min-h-0 flex-1 overflow-y-auto bg-[#FAF9FF] dark:bg-gray-900">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-6 py-6">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('rpTitle')}</h1>

          <label className="sr-only" htmlFor="rp-contact">{t('rpWho')}</label>
          <select
            id="rp-contact"
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
            className="h-10 max-w-[220px] rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:border-wa-green focus:outline-none focus:ring-2 focus:ring-wa-green/30 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
          >
            <option value="">{t('rpEveryone')}</option>
            {report.contactOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.name}</option>
            ))}
          </select>

          <div role="radiogroup" aria-label={t('rpPeriod')} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
            {PERIODS.map((period) => {
              const on = days === period;
              return (
                <button
                  key={period}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setDays(period)}
                  className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm transition-colors ${
                    on
                      ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                      : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                  }`}
                >
                  {t('rpLastDays', { days: period })}
                </button>
              );
            })}
          </div>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={t('rpMore')}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 z-30 mt-2 w-56 rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    report.reload();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <RefreshCw className="h-4 w-4 text-gray-500" aria-hidden="true" />
                  {t('rpRefresh')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={confirmReset}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  {contactId ? t('rpResetContact') : t('rpResetAll')}
                </button>
              </div>
            )}
          </div>
        </header>

        {report.error && (
          <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-[#B42318] dark:bg-red-900/20 dark:text-red-300">
            {t('rpLoadFailed')}{' '}
            <button type="button" onClick={report.reload} className="font-medium underline">{t('retry')}</button>
          </p>
        )}

        {report.loading && report.daily.every((day) => !day.received && !day.sent) ? (
          <div className="flex h-64 items-center justify-center">
            <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={t('rpReceivedTile')} value={formatNumber(totals.received)} note={changeNote} />
              <Tile label={t('rpSentTile')} value={formatNumber(totals.sent)} note={contactName || t('rpAllChats')} />
              <Tile
                label={t('rpReplyTime')}
                value={duration ? t(`rpDuration_${duration.unit}`, { value: duration.value }) : '—'}
                note={duration ? t('rpReplyTimeNote') : t('rpNoReplyTime')}
              />
              <Tile
                label={t('rpSlow')}
                value={formatNumber(totals.slow)}
                note={totals.slow > 0 ? t('rpSlowNote') : t('rpSlowNone')}
                noteTone={totals.slow > 0 ? 'warn' : 'muted'}
              />
            </div>

            <DailyChart days={report.daily} t={t} />

            <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-gray-200 bg-white px-5 py-4 dark:border-gray-700 dark:bg-gray-800">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                <Sparkles className="h-5 w-5 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-medium text-[#16132B] dark:text-gray-50">{t('rpAskTitle')}</h2>
                <p className="mt-0.5 text-xs leading-5 text-gray-500 dark:text-gray-400">{t('rpAskBody')}</p>
              </div>
              <button
                type="button"
                onClick={openChatAnalysis}
                className="h-10 whitespace-nowrap rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
              >
                {t('rpAskAction')}
              </button>
            </section>

            <p className="text-xs text-gray-400 dark:text-gray-500">{t('rpFootnote')}</p>
          </>
        )}
      </div>
    </div>
  );
};

export default MessageStats;
