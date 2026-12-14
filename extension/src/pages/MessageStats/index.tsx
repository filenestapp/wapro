import React from 'react';
import { TrendingUp, RefreshCw, RotateCcw } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import MessageStatsRechartsChart from './components/MessageStatsRechartsChart';
import MessageStatsCards from './components/MessageStatsCards';
import MessageStatsFilters from './components/MessageStatsFilters';
import { useMessageStats } from './hooks/useMessageStats';
import Alert from '../../components/ui/Alert';
import Confirm from '../../components/ui/Confirm';

const MessageStats: React.FC = () => {
  const { t } = useTranslation();
  const {
    loading,
    stats,
    dateRange,
    setDateRange,
    selectedContactId,
    setSelectedContactId,
    refresh,
    resetStats,
    contacts,
    alert,
    closeAlert,
    confirm,
    closeConfirm,
    handleResetConfirm
  } = useMessageStats();

  return (
    <div className="flex flex-col h-full">
      {/* Header Section */}
      <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-6 py-4">
        <div className="flex items-start justify-between mb-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-1">
              <TrendingUp className="w-6 h-6 text-wa-green" />
              <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                {t('messageStats') || 'Message Statistics'}
              </h1>
            </div>
            <p className="text-gray-600 dark:text-gray-400 text-sm ml-9">
              {t('messageStatsDescription') || 'Track your messaging patterns and response times'}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2">
            <button
              onClick={refresh}
              className="flex items-center gap-2 px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 rounded-lg transition-colors text-sm font-medium"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t('refresh') || 'Refresh'}</span>
            </button>

            <button
              onClick={() => resetStats(selectedContactId || undefined)}
              className="flex items-center gap-2 px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-red-500 dark:hover:bg-red-600 hover:text-white text-gray-700 dark:text-gray-300 rounded-lg transition-colors text-sm font-medium"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t('resetStats') || 'Reset Statistics'}</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <MessageStatsFilters
          dateRange={dateRange}
          setDateRange={setDateRange}
          selectedContactId={selectedContactId}
          setSelectedContactId={setSelectedContactId}
          contacts={contacts}
        />
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto bg-gray-50 dark:bg-gray-900">
        <div className="p-6 space-y-6">
          {/* Stats Cards */}
          <MessageStatsCards stats={stats} />

          {/* Charts */}
          <MessageStatsRechartsChart
            stats={stats}
            dateRange={dateRange}
            selectedContactId={selectedContactId}
          />
        </div>
      </div>

      {/* Alert Component */}
      <Alert
        isOpen={alert.isOpen}
        onClose={closeAlert}
        title={alert.title}
        message={alert.message}
        type={alert.type}
        duration={3000}
      />

      {/* Confirm Dialog */}
      <Confirm
        isOpen={confirm.isOpen}
        onClose={closeConfirm}
        onConfirm={handleResetConfirm}
        title={confirm.title}
        message={confirm.message}
        confirmText={t('confirm') || 'Confirm'}
        cancelText={t('cancel') || 'Cancel'}
        type={confirm.type}
        loading={loading}
      />
    </div>
  );
};

export default MessageStats;
