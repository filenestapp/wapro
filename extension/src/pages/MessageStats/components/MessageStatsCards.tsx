import React from 'react';
import { TrendingUp, MessageSquare, Users, Clock, AlertCircle } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

interface MessageStatsCardsProps {
  stats: {
    totalReceived: number;
    totalReplied: number;
    avgReplyRate: number;
    avgResponseTime: number;
    totalSlowResponses: number;
    activeDays: number;
  };
}

const MessageStatsCards: React.FC<MessageStatsCardsProps> = ({ stats }) => {
  const { t } = useTranslation();

  const formatTime = (ms: number): string => {
    if (ms < 60000) {
      return `${Math.round(ms / 1000)}s`;
    }
    return `${Math.round(ms / 60000)}min`;
  };

  const cards = [
    {
      title: t('messagesReceived') || 'Messages Received',
      value: stats.totalReceived.toLocaleString(),
      icon: MessageSquare,
      color: 'blue'
    },
    {
      title: t('messagesReplied') || 'Messages Replied',
      value: stats.totalReplied.toLocaleString(),
      icon: TrendingUp,
      color: 'green'
    },
    {
      title: t('avgReplyRate') || 'Avg Reply Rate',
      value: `${stats.avgReplyRate.toFixed(1)}%`,
      icon: Users,
      color: 'purple'
    },
    {
      title: t('avgResponseTime') || 'Avg Response Time',
      value: formatTime(stats.avgResponseTime),
      icon: Clock,
      color: 'orange'
    },
    {
      title: t('slowResponses') || 'Slow Responses',
      value: stats.totalSlowResponses.toLocaleString(),
      icon: AlertCircle,
      color: 'red'
    },
    {
      title: t('activeDays') || 'Active Days',
      value: stats.activeDays.toString(),
      icon: TrendingUp,
      color: 'indigo'
    }
  ];

  const colorClasses = {
    blue: 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400',
    green: 'bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400',
    purple: 'bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400',
    orange: 'bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400',
    red: 'bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400',
    indigo: 'bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400'
  };

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      {cards.map((card, index) => {
        const Icon = card.icon;
        return (
          <div
            key={index}
            className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 hover:shadow-md transition-shadow"
          >
            <div className="flex items-start justify-between mb-3">
              <div className={`p-2.5 rounded-xl ${colorClasses[card.color as keyof typeof colorClasses]}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
            <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
              {card.value}
            </div>
            <div className="text-xs font-medium text-gray-600 dark:text-gray-400 mt-1">
              {card.title}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default MessageStatsCards;
