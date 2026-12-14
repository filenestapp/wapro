import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import { MessageSquare, Clock, TrendingUp } from 'lucide-react';

interface DashboardStatsChartProps {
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
  loading?: boolean;
  onClick?: () => void;
  t: (key: string) => string;
}

const DashboardStatsChart: React.FC<DashboardStatsChartProps> = ({ stats, loading, onClick, t }) => {
  const formatDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const formatResponseTime = (ms: number): string => {
    if (ms < 60000) {
      return `${Math.round(ms / 1000)}s`;
    }
    return `${Math.round(ms / 60000)}m`;
  };

  if (loading) {
    return (
      <div className="mb-6 bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-wa-green"></div>
        </div>
      </div>
    );
  }

  if (stats.dailyStats.length === 0) {
    return (
      <div
        className="mb-6 bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 cursor-pointer hover:shadow-md transition-shadow"
        onClick={onClick}
      >
        <div className="flex items-center justify-center h-64">
          <p className="text-gray-500 dark:text-gray-400 text-sm">
            {t('noDataAvailable')}
          </p>
        </div>
      </div>
    );
  }

  // 准备图表数据
  const chartData = stats.dailyStats.map(stat => ({
    ...stat,
    date: formatDate(stat.date),
    responseTimeMinutes: Math.round(stat.avgResponseTime / 60000 * 10) / 10,
  }));

  return (
    <div
      className="mb-6 space-y-6 cursor-pointer"
      onClick={onClick}
    >
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-wa-green" />
          {t('last7DaysOverview')}
        </h3>
        <span className="text-xs text-gray-500 dark:text-gray-400">{t('clickToViewDetails')} →</span>
      </div>

      <div className="grid grid-cols-2 gap-6">
        {/* Messages Received & Replied */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-blue-500" />
            {t('messagesReceivedReplied')}
          </h4>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={chartData} margin={{ top: 5, right: 0, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={11}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis
                stroke="#9ca3af"
                fontSize={11}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
                width={40}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '10px',
                  fontSize: '12px'
                }}
              />
              <Line
                type="monotone"
                dataKey="receivedCount"
                stroke="#3b82f6"
                strokeWidth={2.5}
                dot={{ fill: '#3b82f6', r: 3, strokeWidth: 2 }}
                name={t('received')}
              />
              <Line
                type="monotone"
                dataKey="repliedCount"
                stroke="#22c55e"
                strokeWidth={2.5}
                dot={{ fill: '#22c55e', r: 3, strokeWidth: 2 }}
                name={t('replied')}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Average Response Time */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <Clock className="w-4 h-4 text-orange-500" />
            {t('avgResponseTime')}
          </h4>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={chartData} margin={{ top: 5, right: 0, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={11}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis
                stroke="#9ca3af"
                fontSize={11}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
                tickFormatter={(value) => formatResponseTime(value)}
                width={40}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '10px',
                  fontSize: '12px'
                }}
                formatter={(value, name) => [formatResponseTime(value as number), t('responseTime')]}
              />
              <Line
                type="monotone"
                dataKey="avgResponseTime"
                stroke="#f97316"
                strokeWidth={2.5}
                dot={{ fill: '#f97316', r: 3, strokeWidth: 2 }}
                name="Response Time"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export default DashboardStatsChart;
