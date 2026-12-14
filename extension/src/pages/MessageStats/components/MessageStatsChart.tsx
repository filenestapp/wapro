import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

interface MessageStatsChartProps {
  stats: {
    dailyStats: Array<{
      date: string;
      receivedCount: number;
      repliedCount: number;
      replyRate: number;
      avgResponseTime: number;
      slowResponseCount: number;
    }>;
  };
  dateRange: { start: Date; end: Date };
  selectedContactId: string;
}

const MessageStatsChart: React.FC<MessageStatsChartProps> = ({ stats, dateRange, selectedContactId }) => {
  const { t } = useTranslation();

  if (stats.dailyStats.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-800 p-8 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 text-center">
        <p className="text-gray-500 dark:text-gray-400">
          {t('noDataAvailable') || 'No data available for the selected period'}
        </p>
      </div>
    );
  }

  // 计算图表的最大值
  const maxReceived = Math.max(...stats.dailyStats.map(d => d.receivedCount), 1);
  const maxReplied = Math.max(...stats.dailyStats.map(d => d.repliedCount), 1);

  // 计算图表的高度百分比
  const getBarHeight = (value: number, max: number): number => {
    return (value / max) * 100;
  };

  // 格式化日期
  const formatDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  return (
    <div className="bg-white dark:bg-gray-800 p-6 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-6">
        {t('messageTrends') || 'Message Trends'}
      </h3>

      {/* Chart */}
      <div className="relative h-64 mb-4">
        {/* Y-axis labels */}
        <div className="absolute left-0 top-0 bottom-8 flex flex-col justify-between text-xs text-gray-500 dark:text-gray-400 -ml-8">
          <span>{maxReceived}</span>
          <span>{Math.round(maxReceived / 2)}</span>
          <span>0</span>
        </div>

        {/* Bars */}
        <div className="ml-8 h-full flex items-end justify-around gap-1">
          {stats.dailyStats.map((day, index) => (
            <div
              key={index}
              className="flex-1 flex flex-col items-center gap-1"
            >
              <div className="w-full flex gap-1 h-full">
                {/* Received bar */}
                <div
                  className="flex-1 bg-blue-500 dark:bg-blue-600 rounded-t transition-all hover:opacity-80 relative group"
                  style={{ height: `${getBarHeight(day.receivedCount, maxReceived)}%` }}
                  title={`${t('received') || 'Received'}: ${day.receivedCount}`}
                >
                  <span className="absolute -top-6 left-1/2 transform -translate-x-1/2 text-xs text-gray-600 dark:text-gray-400 opacity-0 group-hover:opacity-100 whitespace-nowrap">
                    {day.receivedCount}
                  </span>
                </div>

                {/* Replied bar */}
                <div
                  className="flex-1 bg-green-500 dark:bg-green-600 rounded-t transition-all hover:opacity-80 relative group"
                  style={{ height: `${getBarHeight(day.repliedCount, maxReplied)}%` }}
                  title={`${t('replied') || 'Replied'}: ${day.repliedCount}`}
                >
                  <span className="absolute -top-6 left-1/2 transform -translate-x-1/2 text-xs text-gray-600 dark:text-gray-400 opacity-0 group-hover:opacity-100 whitespace-nowrap">
                    {day.repliedCount}
                  </span>
                </div>
              </div>

              {/* Date label */}
              <div className="text-xs text-gray-500 dark:text-gray-400 -rotate-45 origin-bottom-left truncate w-16 text-center">
                {formatDate(day.date)}
              </div>
            </div>
          ))}
        </div>

        {/* X-axis line */}
        <div className="absolute left-8 right-0 bottom-8 border-b border-gray-300 dark:border-gray-600"></div>
      </div>

      {/* Legend */}
      <div className="flex items-center justify-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 bg-blue-500 dark:bg-blue-600 rounded"></div>
          <span className="text-gray-600 dark:text-gray-400">
            {t('received') || 'Received'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 bg-green-500 dark:bg-green-600 rounded"></div>
          <span className="text-gray-600 dark:text-gray-400">
            {t('replied') || 'Replied'}
          </span>
        </div>
      </div>
    </div>
  );
};

export default MessageStatsChart;
