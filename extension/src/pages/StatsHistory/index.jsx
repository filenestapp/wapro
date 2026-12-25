import React, { useEffect, useMemo, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { useCampaignStats } from './hooks/useCampaignStats';
import { useCampaigns } from './hooks/useCampaigns';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import CampaignCard from './components/CampaignCard';
import { convertArrayToMapFormat, convertContactIdFromKey } from '../../utils/common';
import { isUnconfirmed } from '../../services/campaignResults';
import { campaignService } from '../../services/campaignService';
import { valueLabel } from '../../utils/valueLabels';

const PAGE_SIZE = 10;
const PERIODS = ['daily', 'weekly', 'monthly'];
const FILTERS = ['all', 'completed', 'failed', 'paused', 'running', 'scheduled', 'cancelled'];
const COUNTED_FILTERS = ['paused', 'scheduled'];
const EMPTY_KEYS = {
  all: 'noCampaignsYet',
  failed: 'noFailedCampaigns',
  paused: 'noPausedCampaigns',
  completed: 'noCompletedCampaigns',
  running: 'noRunningCampaigns',
  scheduled: 'noScheduledCampaigns',
  cancelled: 'noCancelledCampaigns',
};

/** Per-contact send results keyed by contact ID, whichever format the campaign was stored in. */
const contactResultsMap = (campaign) => {
  if (!campaign.contactResults) return {};
  if (campaign.contactResultsMap) return campaign.contactResultsMap;
  if (typeof campaign.contactResults === 'object' && !Array.isArray(campaign.contactResults)) {
    const normalized = {};
    Object.entries(campaign.contactResults).forEach(([key, results]) => {
      normalized[key.includes('_$_') ? convertContactIdFromKey(key) : key] = results;
    });
    return normalized;
  }
  return convertArrayToMapFormat(campaign.contactResults, campaign.messageCount ? 1 : 0, campaign.messageMedia?.length || 0);
};

const hasFailures = (campaign) => {
  // The message that is being sent now has no answer yet. Earlier ones are in the count.
  const isFailure = (result) => result?.status === 'failed' && !(campaign.status === 'running' && isUnconfirmed(result));
  if (campaign.status === 'failed' || campaign.failedCount > 0) return true;
  if (!campaign.contactResults) return false;
  return Object.values(contactResultsMap(campaign)).some((results) =>
    Array.isArray(results) ? results.some(isFailure) : isFailure(results));
};

// Paused first, then scheduled, then everything else; newest first within each.
const sortRank = (campaign) => (campaign.status === 'paused' ? 0 : campaign.status === 'scheduled' ? 1 : 2);

const Segmented = ({ label, options, value, onChange, renderLabel }) => (
  <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
    {options.map((option) => (
      <button
        key={option}
        type="button"
        role="radio"
        aria-checked={value === option}
        onClick={() => onChange(option)}
        className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm ${
          value === option
            ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
            : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
        }`}
      >
        {renderLabel(option)}
      </button>
    ))}
  </div>
);

const StatsHistoryPage = () => {
  const { t } = useTranslation();
  const { showAlert } = useNotification();
  const { campaigns, loadCampaigns } = useCampaigns();
  const [period, setPeriod] = useState('daily');
  const { currentStats, loadCampaignStats } = useCampaignStats(period);

  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('all');
  const [openCampaign, setOpenCampaign] = useState(null);
  const [phoneSearch, setPhoneSearch] = useState('');
  const [showFailedFirst, setShowFailedFirst] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [resultPages, setResultPages] = useState({}); // campaignId -> page of its recipient results

  const refresh = async () => {
    setIsLoading(true);
    try {
      await loadCampaigns();
      await loadCampaignStats();
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCampaigns, loadCampaignStats]);

  useEffect(() => {
    loadCampaignStats();
  }, [period, loadCampaignStats]);

  useEffect(() => {
    setPage(1);
  }, [filter]);

  const filtered = useMemo(() => {
    const all = [...(campaigns || [])];
    const list = filter === 'all' ? all : filter === 'failed' ? all.filter(hasFailures) : all.filter((c) => c.status === filter);
    return list.sort((a, b) => sortRank(a) - sortRank(b) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }, [campaigns, filter]);

  const countByStatus = (status) => (campaigns || []).filter((campaign) => campaign.status === status).length;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * PAGE_SIZE;
  const paged = filtered.slice(start, start + PAGE_SIZE);

  const openImagePreview = async (imageData) => {
    if (typeof imageData === 'string' && /^https?:\/\//.test(imageData)) {
      try {
        const blob = await (await fetch(imageData)).blob();
        setPreviewUrl(URL.createObjectURL(blob));
        return;
      } catch (err) {
        debugLogger.error('Failed to load preview image:', err);
      }
    }
    setPreviewUrl(imageData);
  };

  const closeImagePreview = () => {
    if (previewUrl?.startsWith?.('blob:')) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  };

  const cancelScheduled = async (campaignId) => {
    const isRunning = campaigns?.some(({ id, status }) => id === campaignId && status === 'running');
    try {
      await campaignService.update(campaignId, { status: 'cancelled' });
      await loadCampaigns();
      await loadCampaignStats();
      showAlert({ title: t('campaignCancelled'), message: t(isRunning ? 'cancelRunningCampaignHint' : 'hsCancelledBody'), type: 'success' });
    } catch (err) {
      debugLogger.error('Failed to cancel campaign:', err);
      showAlert({ title: t('error'), message: t('failedToCancelCampaign'), type: 'error' });
    }
  };

  const tiles = [
    { key: 'campaigns', label: t('hsTileSends'), value: currentStats.campaigns },
    { key: 'messages', label: t('hsTilePeople'), value: currentStats.messages },
    { key: 'success', label: t('hsTileDelivered'), value: currentStats.success },
    { key: 'failed', label: t('hsTileFailed'), value: currentStats.failed, danger: currentStats.failed > 0 },
    { key: 'scheduled', label: t('hsTileScheduled'), value: currentStats.scheduled },
    { key: 'cancelled', label: t('hsTileCancelled'), value: currentStats.cancelled },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-[#FAF9FF] dark:bg-gray-900">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
        <header className="flex flex-wrap items-center gap-3">
          <div className="mr-auto min-w-0">
            <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('hsTitle')}</h1>
            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('hsSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {t('refresh')}
          </button>
        </header>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800" aria-labelledby="hs-summary">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="hs-summary" className="mr-auto text-sm font-semibold text-gray-600 dark:text-gray-300">{t('hsSummary')}</h2>
            <Segmented label={t('hsPeriod')} options={PERIODS} value={period} onChange={setPeriod} renderLabel={(option) => t(`hsPeriod_${option}`)} />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {tiles.map((tile) => (
              <div key={tile.key} className="rounded-xl bg-[#FAF9FF] px-3 py-3 dark:bg-gray-900/40">
                <dt className="text-xs text-gray-500 dark:text-gray-400">{tile.label}</dt>
                <dd className={`mt-1 text-xl font-semibold tabular-nums ${tile.danger ? 'text-[#B42318] dark:text-red-400' : 'text-[#16132B] dark:text-gray-50'}`}>{tile.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-labelledby="hs-list">
          <div className="space-y-3 px-5 pb-3 pt-4">
            <h2 id="hs-list" className="text-sm font-semibold text-gray-600 dark:text-gray-300">
              {t('hsListTitle')} <span className="font-normal text-gray-400">{(campaigns || []).length}</span>
            </h2>
            <Segmented
              label={t('hsFilter')}
              options={FILTERS}
              value={filter}
              onChange={setFilter}
              renderLabel={(option) => {
                const count = COUNTED_FILTERS.includes(option) ? countByStatus(option) : 0;
                return (
                  <>
                    {option === 'all' ? t('all') : valueLabel('campaignStatus', option, t)}
                    {count > 0 && <span className="ml-1.5 rounded-full bg-[#F3F0FF] px-1.5 text-xs text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">{count}</span>}
                  </>
                );
              }}
            />
          </div>

          <div className="border-t border-gray-100 px-5 py-4 dark:border-gray-700/70">
            {isLoading ? (
              <div className="flex justify-center py-10">
                <RefreshCw className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center py-10 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                  <History className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium text-[#16132B] dark:text-gray-100">{t(EMPTY_KEYS[filter] || 'noCampaignsYet')}</p>
                {filter === 'all' && <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">{t('hsEmptyBody')}</p>}
              </div>
            ) : (
              <div className="space-y-3">
                {paged.map((campaign) => (
                  <CampaignCard
                    key={campaign.id}
                    campaign={resultPages[campaign.id] ? { ...campaign, contactResultsPage: resultPages[campaign.id] } : campaign}
                    selectedCampaignForHistory={openCampaign}
                    setSelectedCampaignForHistory={setOpenCampaign}
                    phoneSearch={phoneSearch}
                    setPhoneSearch={setPhoneSearch}
                    showFailedFirst={showFailedFirst}
                    setShowFailedFirst={setShowFailedFirst}
                    setContactResultsPage={(id, value) => setResultPages((previous) => ({ ...previous, [id]: value }))}
                    openImagePreview={openImagePreview}
                    onCancelScheduledCampaign={cancelScheduled}
                    t={t}
                  />
                ))}
                {totalPages > 1 && (
                  <div className="border-t border-gray-100 pt-4 dark:border-gray-700/70">
                    <Pagination
                      currentPage={safePage}
                      totalPages={totalPages}
                      startItem={start + 1}
                      endItem={Math.min(start + PAGE_SIZE, filtered.length)}
                      totalItems={filtered.length}
                      onPageChange={setPage}
                      onPrevPage={() => setPage(Math.max(1, safePage - 1))}
                      onNextPage={() => setPage(Math.min(totalPages, safePage + 1))}
                      styleConfig={{ layout: 'horizontal', theme: 'green', showItemsInfo: true }}
                      showOnlyOnMultiplePages={false}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <Modal isOpen={Boolean(previewUrl)} onClose={closeImagePreview} title={t('imagePreview')} size="xl" className="p-0">
        {previewUrl && (
          <div className="flex items-center justify-center">
            <img
              src={previewUrl}
              alt={t('preview')}
              className="h-auto max-w-full rounded-lg"
              style={{ maxHeight: 'calc(90vh - 120px)' }}
              onError={(e) => {
                debugLogger.error('Image preview failed to load:', e);
                closeImagePreview();
              }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};

export default StatsHistoryPage;
