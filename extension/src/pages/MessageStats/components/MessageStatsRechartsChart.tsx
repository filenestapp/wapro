import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer
} from 'recharts';
import { useTranslation } from '../../../hooks/useTranslation';
import { MessageSquare, Users, Clock, TrendingUp } from 'lucide-react';

interface MessageStatsRechartsChartProps {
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

const MessageStatsRechartsChart: React.FC<MessageStatsRechartsChartProps> = ({ stats }) => {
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

  // 格式化响应时间（毫秒转分钟）
  const formatResponseTime = (ms: number): string => {
    if (ms < 60000) {
      return `${Math.round(ms / 1000)}s`;
    }
    return `${Math.round(ms / 60000)}m`;
  };

  // 准备图表数据
  const chartData = stats.dailyStats.map(stat => ({
    ...stat,
    date: formatDate(stat.date),
    responseTimeMinutes: Math.round(stat.avgResponseTime / 60000 * 10) / 10, // 转换为分钟
  }));

  return (
    <div className="space-y-6">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
        <TrendingUp className="w-5 h-5 text-wa-green" />
        {t('messageTrends') || 'Message Trends'}
      </h3>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Received & Replied Messages */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-blue-500" />
            {t('received') || 'Received'} & {t('replied') || 'Replied'}
          </h4>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis stroke="#9ca3af" fontSize={12} tick={{ fill: '#6b7280' }} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '12px',
                  fontSize: '13px'
                }}
              />
              <Legend
                verticalAlign="top"
                height={36}
                iconType="circle"
                wrapperStyle={{ fontSize: '13px' }}
              />
              <Line
                type="monotone"
                dataKey="receivedCount"
                stroke="#3b82f6"
                strokeWidth={2.5}
                dot={{ fill: '#3b82f6', r: 4, strokeWidth: 2 }}
                activeDot={{ r: 6, strokeWidth: 0 }}
                name={t('received') || 'Received'}
              />
              <Line
                type="monotone"
                dataKey="repliedCount"
                stroke="#22c55e"
                strokeWidth={2.5}
                dot={{ fill: '#22c55e', r: 4, strokeWidth: 2 }}
                activeDot={{ r: 6, strokeWidth: 0 }}
                name={t('replied') || 'Replied'}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Reply Rate */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <Users className="w-4 h-4 text-purple-500" />
            {t('avgReplyRate') || 'Reply Rate (%)'}
          </h4>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
                domain={[0, 100]}
                tickFormatter={(value) => `${value}%`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '12px',
                  fontSize: '13px'
                }}
                formatter={(value: number) => [`${value.toFixed(1)}%`, 'Reply Rate']}
              />
              <Line
                type="monotone"
                dataKey="replyRate"
                stroke="#a855f7"
                strokeWidth={2.5}
                dot={{ fill: '#a855f7', r: 4, strokeWidth: 2 }}
                activeDot={{ r: 6, strokeWidth: 0 }}
                name={t('avgReplyRate') || 'Reply Rate'}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Response Time */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <Clock className="w-4 h-4 text-orange-500" />
            {t('avgResponseTime') || 'Avg Response Time'}
          </h4>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
                tickFormatter={(value) => formatResponseTime(value)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '12px',
                  fontSize: '13px'
                }}
                formatter={(value: number) => [formatResponseTime(value), 'Response Time']}
              />
              <Line
                type="monotone"
                dataKey="avgResponseTime"
                stroke="#f97316"
                strokeWidth={2.5}
                dot={{ fill: '#f97316', r: 4, strokeWidth: 2 }}
                activeDot={{ r: 6, strokeWidth: 0 }}
                name={t('avgResponseTime') || 'Response Time'}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Slow Responses */}
        <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
          <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-red-500" />
            {t('slowResponses') || 'Slow Responses'}
          </h4>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={chartData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.4} />
              <XAxis
                dataKey="date"
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <YAxis
                stroke="#9ca3af"
                fontSize={12}
                tick={{ fill: '#6b7280' }}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(31, 41, 55, 0.95)',
                  border: 'none',
                  borderRadius: '8px',
                  color: '#f3f4f6',
                  padding: '12px',
                  fontSize: '13px'
                }}
              />
              <Line
                type="monotone"
                dataKey="slowResponseCount"
                stroke="#ef4444"
                strokeWidth={2.5}
                dot={{ fill: '#ef4444', r: 4, strokeWidth: 2 }}
                activeDot={{ r: 6, strokeWidth: 0 }}
                name={t('slowResponses') || 'Slow Responses'}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export default MessageStatsRechartsChart;
