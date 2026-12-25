import React from 'react';
import { History, Eye, Trash2 } from 'lucide-react';
import { formatDateTime } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

const HistoryTab = ({ t, analysisHistory, onViewHistory, onDeleteHistory }) => {
  const handleViewClick = (item, event) => {
    event.stopPropagation();
    onViewHistory(item);
  };

  return (
  <div className="space-y-6">
    <div className="flex justify-between items-center mb-6">
      <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
        {t('analysisHistory')}
      </h2>
      <span className="text-sm text-gray-500 dark:text-gray-400">
        {t('analysisHistoryCount', { count: analysisHistory.length })}
      </span>
    </div>

    {analysisHistory.length === 0 ? (
      <div className="text-center py-12">
        <History size={48} className="mx-auto mb-4 text-gray-400 dark:text-gray-500" />
        <p className="text-gray-600 dark:text-gray-400">
          {t('noAnalysisHistory')}
        </p>
      </div>
    ) : (
      <div className="grid gap-4">
        {analysisHistory.map(item => (
          <div key={item.id} className="card p-4">
            <div className="flex justify-between items-start">
              <div className="flex-1">
                <h3 className="font-medium text-gray-900 dark:text-gray-100 mb-2">
                  {item.title}
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
                  {item.description}
                </p>
                <div className="flex items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
                  <span>{formatDateTime(item.createdAt)}</span>
                  <span>{t('contactsNumber', { count: item.contacts?.length || 0 })}</span>
                  <span>{t('messagesNumber', { count: item.messageCount })}</span>
                  <span className={`px-2 py-1 rounded ${
                    item.status === 'completed'
                      ? 'bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300'
                      : item.status === 'failed'
                        ? 'bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300'
                        : 'bg-yellow-100 dark:bg-yellow-900 text-yellow-700 dark:text-yellow-300'
                  }`}>
                    {valueLabel('reportStatus', item.status, t)}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={(e) => handleViewClick(item, e)}
                  className="p-2 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors"
                  title={t('viewDetails')}
                >
                  <Eye size={16} />
                </button>
                <button
                  onClick={() => onDeleteHistory(item.id)}
                  className="p-2 rounded hover:bg-red-100 dark:hover:bg-red-900 text-red-600 dark:text-red-400 transition-colors"
                  title={t('delete')}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);
};

export default HistoryTab;
