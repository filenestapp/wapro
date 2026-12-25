import React, { useState } from 'react';
import { X, Download, Calendar, Users, MessageSquare, CheckCircle } from 'lucide-react';
import MarkdownRenderer from '../../../components/MarkdownRenderer';
import { formatDateTime } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

const HistoryDetailModal = ({ t, isOpen, onClose, historyItem }) => {
  const [activeTab, setActiveTab] = useState('content');

  if (!isOpen || !historyItem) return null;

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4"
      onClick={handleBackdropClick}
    >
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-4xl w-full max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
          <div className="flex-1">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
              {historyItem.title}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              {historyItem.description}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            <X size={20} className="text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        {/* Meta Info */}
        <div className="px-6 py-4 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
          <div className="flex flex-wrap items-center gap-6 text-sm">
            <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
              <Calendar size={16} />
              <span>{formatDateTime(historyItem.createdAt)}</span>
            </div>
            <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
              <Users size={16} />
              <span>{t('contactsNumber', { count: historyItem.contacts?.length || 0 })}</span>
            </div>
            <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
              <MessageSquare size={16} />
              <span>{t('messagesNumber', { count: historyItem.messageCount })}</span>
            </div>
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium ${
              historyItem.status === 'completed'
                ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
                : historyItem.status === 'failed'
                  ? 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
                  : 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300'
            }`}>
              <CheckCircle size={14} />
              <span>{valueLabel('reportStatus', historyItem.status, t)}</span>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden flex flex-col">
          {/* Tabs */}
          <div className="flex border-b border-gray-200 dark:border-gray-700 px-6">
            <button
              onClick={() => setActiveTab('content')}
              className={`px-4 py-3 text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'content'
                  ? 'border-wa-green text-wa-green'
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {t('analysisResults')}
            </button>
            {historyItem.results?.metrics && (
              <button
                onClick={() => setActiveTab('metrics')}
                className={`px-4 py-3 text-sm font-medium transition-colors border-b-2 ${
                  activeTab === 'metrics'
                    ? 'border-wa-green text-wa-green'
                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                {t('metrics')}
              </button>
            )}
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto p-6">
            {activeTab === 'content' && (
              <div className="space-y-4">
                {historyItem.markdownContent ? (
                  <div className="prose dark:prose-invert max-w-none">
                    <MarkdownRenderer content={historyItem.markdownContent} />
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                    {t('noContent') || 'No content available'}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'metrics' && historyItem.results?.metrics && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="text-center p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                  <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                    {historyItem.results.metrics.totalContacts || 0}
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {t('contacts')}
                  </div>
                </div>
                <div className="text-center p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                  <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                    {historyItem.results.metrics.totalMessages || 0}
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {t('messages')}
                  </div>
                </div>
                {historyItem.results.metrics.sentimentScore !== undefined && (
                  <div className="text-center p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                    <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                      {historyItem.results.metrics.sentimentScore}
                    </div>
                    <div className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                      {t('sentiment') || 'Sentiment'}
                    </div>
                  </div>
                )}
                {historyItem.results.metrics.engagementRate && (
                  <div className="text-center p-4 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md">
                    <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                      {historyItem.results.metrics.engagementRate}
                    </div>
                    <div className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                      {t('engagement') || 'Engagement'}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
          >
            {t('close') || 'Close'}
          </button>
          <button
            className="px-4 py-2 rounded-md bg-wa-green text-white hover:bg-wa-green-dark transition-colors flex items-center gap-2"
          >
            <Download size={16} />
            {t('export') || 'Export'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default HistoryDetailModal;
