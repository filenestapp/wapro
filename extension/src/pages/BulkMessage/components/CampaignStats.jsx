import React from 'react';
import { History } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * CampaignStats Component
 * Original campaign statistics UI from backup
 */
const CampaignStats = ({
  currentStats,
  historyPeriod,
  setHistoryPeriod,
  showHistory,
  setShowHistory
}) => {
  const { t } = useTranslation();

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('campaignStatistics')}
        </h3>
        <div className="flex items-center space-x-3">
          <div className="flex space-x-1">
            {['daily', 'weekly', 'monthly'].map(period => (
              <button
                key={period}
                onClick={() => setHistoryPeriod(period)}
                className={`px-3 py-1 rounded-md text-sm ${
                  historyPeriod === period
                    ? 'bg-wa-green text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                }`}
              >
                {t(period)}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowHistory(!showHistory)}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            title={showHistory ? t('hideHistory') : t('showHistory')}
          >
            <History size={20} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="text-center">
          <div className="text-2xl font-bold text-wa-green">{currentStats.campaigns}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('campaigns')}</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-blue-600">{currentStats.messages}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('messages')}</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-green-600">{currentStats.success}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('successful')}</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-red-600">{currentStats.failed}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('failed')}</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-yellow-600">{currentStats.scheduled}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('scheduled')}</div>
        </div>
        {/* <div className="text-center">
          <div className="text-2xl font-bold text-orange-600">{currentStats.paused}</div>
          <div className="text-sm text-gray-600 dark:text-gray-400">{t('paused')}</div>
        </div> */}
      </div>
    </div>
  );
};

export default CampaignStats;
