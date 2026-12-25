import React from 'react';
import { MessageSquare, Calendar, Sparkles } from 'lucide-react';
import { parseContent } from '../../../utils/functions';
import { formatDateTime } from '../../../utils/localFormat';

/**
 * ContentPreview Component
 * Renders different types of message content with appropriate formatting
 */
const ContentPreview = ({ content, t }) => {
  const {type: messageType, content: parsedContent} = parseContent(content);

  if (messageType === 'list') {
    if (!parsedContent) return (
      <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
    );

    return (
      <div className="text-sm text-gray-600 dark:text-gray-400">
        <div className="flex items-center mb-1">
          <MessageSquare size={12} className="mr-1 text-blue-500 dark:text-blue-400" />
          <span className="font-medium dark:text-gray-100">{t('listMessage') || 'List Message'}</span>
        </div>
        <div className="text-xs space-y-1">
          {parsedContent.title && (
            <div>
              <span className="font-medium dark:text-gray-100">{t('title') || 'Title'}:</span> {parsedContent.title}
            </div>
          )}
          {parsedContent.description && (
            <div>
              <span className="font-medium dark:text-gray-100">{t('description') || 'Description'}:</span> {parsedContent.description}
            </div>
          )}
          <div>
            <span className="font-medium dark:text-gray-100">{t('sections') || 'Sections'}:</span> {parsedContent.sections?.length || 0}
          </div>
        </div>
      </div>
    );
  }

  if (messageType === 'event') {
    if (!parsedContent) return (
      <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
    );

    const formatTime = (timeString) => {
      if (!timeString) return '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
        try {
          const date = new Date(timeString);
          return formatDateTime(date, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
          });
        } catch {
          return timeString;
        }
      }
      return timeString;
    };

    return (
      <div className="text-sm text-gray-600 dark:text-gray-400">
        <div className="flex items-center mb-1">
          <Calendar size={12} className="mr-1 text-green-500 dark:text-green-400" />
          <span className="font-medium dark:text-gray-100">{t('eventMessage') || 'Event Message'}</span>
        </div>
        <div className="text-xs space-y-1">
          <div>
            <span className="font-medium dark:text-gray-100">{t('eventName') || 'Event Name'}:</span> {parsedContent.name}
          </div>
          <div>
            <span className="font-medium dark:text-gray-100">{t('description') || 'Description'}:</span> {parsedContent.description?.substring(0, 50)}
            {parsedContent.description?.length > 50 ? '...' : ''}
          </div>
          <div>
            <span className="font-medium">{t('startTime') || 'Start Time'}:</span> {formatTime(parsedContent.startTime)}
          </div>
          {parsedContent.endTime && (
            <div>
              <span className="font-medium">{t('endTime') || 'End Time'}:</span> {formatTime(parsedContent.endTime)}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (messageType === 'random-text') {
    if (!parsedContent || !Array.isArray(parsedContent)) return (
      <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">{content}</p>
    );

    return (
      <div className="text-sm text-gray-600 dark:text-gray-400">
        <div className="flex items-center mb-1">
          <Sparkles size={12} className="mr-1 text-purple-500 dark:text-purple-400" />
          <span className="font-medium dark:text-gray-100">{t('randomTextMessage') || 'Random Text Message'}</span>
        </div>
        <div className="text-xs space-y-1">
          <div>
            <span className="font-medium dark:text-gray-100">{t('variations') || 'Variations'}:</span> {parsedContent.length}
          </div>
          <div className="text-gray-500 dark:text-gray-400 italic">
            {t('randomTextPreview') || 'Preview:'} {parsedContent[0]?.substring(0, 60)}
            {parsedContent[0]?.length > 60 ? '...' : ''}
          </div>
        </div>
      </div>
    );
  }

  // Default text message
  return (
    <p className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap">
      {content}
    </p>
  );
};

export default ContentPreview;