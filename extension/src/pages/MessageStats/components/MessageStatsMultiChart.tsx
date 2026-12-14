import React from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

interface MessageStatsMultiChartProps {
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

const MessageStatsMultiChart: React.FC<MessageStatsMultiChartProps> = ({ stats, dateRange, selectedContactId }) => {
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

  // 格式化日期
  const formatDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  // 格式化响应时间（毫秒转分钟/秒）
  const formatResponseTime = (ms: number): string => {
    if (ms < 60000) {
      return `${Math.round(ms / 1000)}s`;
    }
    return `${Math.round(ms / 60000)}m`;
  };

  // 单个图表组件
  const MetricChart: React.FC<{
    title: string;
    data: number[];
    color: string;
    formatValue?: (value: number) => string;
    unit?: string;
  }> = ({ title, data, color, formatValue, unit = '' }) => {
    const maxValue = Math.max(...data, 1);
    const minValue = Math.min(...data);

    const getYAxisLabels = () => {
      if (maxValue === minValue) return [maxValue, 0];

      const steps = 4;
      const stepValue = (maxValue - minValue) / steps;
      return Array.from({ length: steps + 1 }, (_, i) => {
        const value = maxValue - (stepValue * i);
        return Math.round(value * 10) / 10;
      });
    };

    const yAxisLabels = getYAxisLabels();

    return (
      <div className="bg-gray-50 dark:bg-gray-900 p-4 rounded-lg">
        <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">
          {title}
        </h4>

        {/* Chart */}
        <div className="relative h-40 mb-2">
          {/* Y-axis labels */}
          <div className="absolute left-0 top-0 bottom-6 flex flex-col justify-between text-xs text-gray-500 dark:text-gray-400 -ml-6 w-5">
            {yAxisLabels.map((label, idx) => (
              <span key={idx} className="truncate text-right">
                {formatValue ? formatValue(label) : label}
              </span>
            ))}
          </div>

          {/* Chart area */}
          <div className="ml-6 h-full flex items-end justify-around gap-2">
            {data.map((value, index) => {
              const heightPercent = maxValue > 0 ? (value / maxValue) * 100 : 0;

              return (
                <div
                  key={index}
                  className="flex-1 flex flex-col items-center justify-end"
                >
                  <div
                    className={`w-full ${color} rounded-t transition-all hover:opacity-80 relative group`}
                    style={{ height: `${heightPercent}%`, minHeight: value > 0 ? '4px' : '0' }}
                  >
                    <span className="absolute -top-5 left-1/2 transform -translate-x-1/2 text-xs text-gray-600 dark:text-gray-400 opacity-0 group-hover:opacity-100 whitespace-nowrap font-medium">
                      {formatValue ? formatValue(value) : value}
                    </span>
                  </div>

                  {/* Date label */}
                  <div className="text-xs text-gray-500 dark:text-gray-400 mt-2 -rotate-45 origin-bottom-left truncate w-12 text-center">
                    {formatDate(stats.dailyStats[index].date)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* X-axis line */}
          <div className="absolute left-6 right-0 bottom-6 border-b border-gray-300 dark:border-gray-600"></div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('messageTrends') || 'Message Trends'}
      </h3>

      {/* Grid of charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Received Messages Chart */}
        <MetricChart
          title={t('received') || 'Received Messages'}
          data={stats.dailyStats.map(d => d.receivedCount)}
          color="bg-blue-500 dark:bg-blue-600"
        />

        {/* Replied Messages Chart */}
        <MetricChart
          title={t('replied') || 'Replied Messages'}
          data={stats.dailyStats.map(d => d.repliedCount)}
          color="bg-green-500 dark:bg-green-600"
        />

        {/* Reply Rate Chart */}
        <MetricChart
          title={t('avgReplyRate') || 'Reply Rate (%)'}
          data={stats.dailyStats.map(d => d.replyRate)}
          color="bg-purple-500 dark:bg-purple-600"
          formatValue={(val) => `${val.toFixed(1)}%`}
          unit="%"
        />

        {/* Avg Response Time Chart */}
        <MetricChart
          title={t('avgResponseTime') || 'Avg Response Time'}
          data={stats.dailyStats.map(d => d.avgResponseTime)}
          color="bg-orange-500 dark:bg-orange-600"
          formatValue={formatResponseTime}
        />

        {/* Slow Responses Chart */}
        <MetricChart
          title={t('slowResponses') || 'Slow Responses'}
          data={stats.dailyStats.map(d => d.slowResponseCount)}
          color="bg-red-500 dark:bg-red-600"
        />
      </div>
    </div>
  );
};

export default MessageStatsMultiChart;
