import React, { useState } from 'react';
import { useTranslation } from '../../../hooks/useTranslation';

interface MessageStatsLineChartProps {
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

const MessageStatsLineChart: React.FC<MessageStatsLineChartProps> = ({ stats, dateRange, selectedContactId }) => {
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

  // 格式化日期 - 显示为短格式
  const formatDateShort = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' });
  };

  // 格式化日期 - 显示为完整格式
  const formatDateFull = (dateStr: string): string => {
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

  // 单个折线图组件
  const LineChart: React.FC<{
    title: string;
    data: number[];
    color: string;
    formatValue?: (value: number) => string;
    formatTooltip?: (value: number) => string;
    icon?: React.ReactNode;
  }> = ({ title, data, color, formatValue, formatTooltip, icon }) => {
    const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
    const maxValue = Math.max(...data, 1);
    const minValue = Math.min(...data);
    const range = maxValue - minValue || 1;

    // 计算Y轴刻度 - 简化为3个刻度
    const yAxisSteps = 2;
    const yAxisLabels = Array.from({ length: yAxisSteps + 1 }, (_, i) => {
      const value = maxValue - (range * i / yAxisSteps);
      return Math.round(value * 10) / 10;
    });

    // 计算点的坐标
    const points = data.map((value, index) => {
      const x = (index / (data.length - 1 || 1)) * 100;
      const y = ((value - minValue) / range) * 100;
      return { x, y, value };
    });

    return (
      <div className="bg-white dark:bg-gray-800 p-5 rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm hover:shadow-md transition-shadow">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            {icon && <span className="text-gray-500 dark:text-gray-400">{icon}</span>}
            <h4 className="text-base font-semibold text-gray-800 dark:text-gray-200">
              {title}
            </h4>
          </div>
          {hoveredIndex !== null && (
            <div className="text-sm font-medium text-gray-600 dark:text-gray-400">
              {formatTooltip ? formatTooltip(points[hoveredIndex].value) : points[hoveredIndex].value}
            </div>
          )}
        </div>

        {/* Chart */}
        <div className="relative h-48 mb-2">
          {/* Y-axis labels */}
          <div className="absolute left-0 top-0 bottom-8 flex flex-col justify-between text-xs text-gray-500 dark:text-gray-400 -ml-10 w-8">
            {yAxisLabels.map((label, idx) => (
              <span key={idx} className="truncate text-right font-medium">
                {formatValue ? formatValue(label) : label}
              </span>
            ))}
          </div>

          {/* SVG Chart */}
          <svg
            className="ml-10 w-full h-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ height: 'calc(100% - 32px)' }}
          >
            {/* Grid lines */}
            {yAxisLabels.map((_, idx) => {
              const y = (idx / yAxisSteps) * 100;
              return (
                <line
                  key={idx}
                  x1="0"
                  y1={y}
                  x2="100"
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.08"
                  className="text-gray-400 dark:text-gray-600"
                  strokeWidth="0.2"
                />
              );
            })}

            {/* Area fill */}
            <polygon
              points={`0,100 ${points.map(p => `${p.x},${p.y}`).join(' ')} 100,100`}
              fill={color}
              fillOpacity="0.15"
            />

            {/* Line */}
            <polyline
              points={points.map(p => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={color}
              strokeWidth="1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Data points */}
            {points.map((point, index) => (
              <circle
                key={index}
                cx={point.x}
                cy={point.y}
                r={hoveredIndex === index ? "2" : "1.2"}
                fill={color}
                className="transition-all cursor-pointer"
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
              />
            ))}

            {/* Hover line */}
            {hoveredIndex !== null && (
              <line
                x1={points[hoveredIndex].x}
                y1="0"
                x2={points[hoveredIndex].x}
                y2="100"
                stroke="currentColor"
                strokeOpacity="0.3"
                strokeDasharray="2,2"
                className="text-gray-500 dark:text-gray-400"
                strokeWidth="0.4"
              />
            )}
          </svg>

          {/* Hover tooltip */}
          {hoveredIndex !== null && (
            <div
              className="absolute bg-gray-900 dark:bg-gray-700 text-white text-xs px-2 py-1.5 rounded-lg shadow-lg pointer-events-none whitespace-nowrap z-10"
              style={{
                left: `${points[hoveredIndex].x}%`,
                top: '0',
                transform: `translate(-50%, calc(-100% - 8px))`
              }}
            >
              <div className="font-semibold text-sm mb-0.5">
                {formatTooltip ? formatTooltip(points[hoveredIndex].value) : points[hoveredIndex].value}
              </div>
              <div className="text-xs text-gray-400">
                {formatDateFull(stats.dailyStats[hoveredIndex].date)}
              </div>
            </div>
          )}

          {/* X-axis labels */}
          <div className="ml-10 flex justify-between mt-2 h-6 px-2">
            {points.map((point, index) => (
              <div
                key={index}
                className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate w-12 text-center transition-colors"
                style={{
                  color: hoveredIndex === index ? color : undefined
                }}
              >
                {formatDateShort(stats.dailyStats[index].date)}
              </div>
            ))}
          </div>

          {/* X-axis line */}
          <div className="absolute left-10 right-0 bottom-8 border-b border-gray-300 dark:border-gray-600"></div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('messageTrends') || 'Message Trends'}
      </h3>

      {/* Stack of line charts - one per row */}
      <div className="grid grid-cols-1 gap-4">
        {/* Received Messages Chart */}
        <LineChart
          title={t('received') || 'Received Messages'}
          data={stats.dailyStats.map(d => d.receivedCount)}
          color="#3b82f6"
          formatTooltip={(val) => `${val} ${t('received') || 'received'}`}
        />

        {/* Replied Messages Chart */}
        <LineChart
          title={t('replied') || 'Replied Messages'}
          data={stats.dailyStats.map(d => d.repliedCount)}
          color="#22c55e"
          formatTooltip={(val) => `${val} ${t('replied') || 'replied'}`}
        />

        {/* Reply Rate Chart */}
        <LineChart
          title={t('avgReplyRate') || 'Reply Rate (%)'}
          data={stats.dailyStats.map(d => d.replyRate)}
          color="#a855f7"
          formatValue={(val) => `${val.toFixed(1)}%`}
          formatTooltip={(val) => `${val.toFixed(1)}%`}
        />

        {/* Avg Response Time Chart */}
        <LineChart
          title={t('avgResponseTime') || 'Avg Response Time'}
          data={stats.dailyStats.map(d => d.avgResponseTime)}
          color="#f97316"
          formatValue={formatResponseTime}
          formatTooltip={(val) => formatResponseTime(val)}
        />

        {/* Slow Responses Chart */}
        <LineChart
          title={t('slowResponses') || 'Slow Responses'}
          data={stats.dailyStats.map(d => d.slowResponseCount)}
          color="#ef4444"
          formatTooltip={(val) => `${val} ${t('slowResponses') || 'slow'}`}
        />
      </div>
    </div>
  );
};

export default MessageStatsLineChart;
