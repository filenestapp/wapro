import React, { useMemo } from 'react';
import {
  MessageSquare,
  Eye,
  Edit,
  Copy,
  Users,
  Trash2,
  Workflow,
  Calendar,
  FileText,
  Sparkles,
  List,
  Image
} from 'lucide-react';
import { getMessageType, parseStructuredMessage } from '../../../utils/functions';

const TemplateCard = ({
  template,
  workflows,
  getCategoryColor,
  getCategoryLabel,
  t,
  onPreview,
  onEdit,
  onDuplicate,
  onBulkMessage,
  onDelete,
  canUpdate = true,
  canDelete = true
}) => {
  const messageType = useMemo(() => getMessageType(template.content), [template.content]);
  const parsedContent = useMemo(() => parseStructuredMessage(template.content), [template.content]);

  const renderContentPreview = () => {
    if (messageType === 'list') {
      if (!parsedContent) return null;

      return (
        <div className="text-sm text-gray-600 dark:text-gray-400">
          <div className="flex items-center mb-1">
            <List size={12} className="mr-1 text-blue-500 dark:text-blue-400" />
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
      if (!parsedContent) return null;

      const formatTime = (timeString) => {
        if (!timeString) return '';
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
          try {
            const date = new Date(timeString);
            return date.toLocaleString('en-US', {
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
      if (!parsedContent || !Array.isArray(parsedContent)) return null;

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
              {/* foreach */}

              {t('randomTextPreview') || 'Preview:'} {parsedContent[0]?.substring(0, 60)}
              {parsedContent[0]?.length > 60 ? '...' : ''}
            </div>
          </div>
        </div>
      );
    }

    if (messageType === 'media') {
      if (!parsedContent) return null;

      const mediaFiles = parsedContent.mediaFiles || [];
      return (
        <div className="text-sm text-gray-600 dark:text-gray-400">
          <div className="flex items-center mb-1">
            <Image size={12} className="mr-1 text-green-500 dark:text-green-400" />
            <span className="font-medium dark:text-gray-100">{t('mediaMessage') || 'Media Message'}</span>
          </div>
          <div className="text-xs space-y-1">
            <div>
              <span className="font-medium dark:text-gray-100">{t('mediaFiles') || 'Media Files'}:</span> {mediaFiles.length}
            </div>
            {mediaFiles.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {mediaFiles.slice(0, 3).map((media, index) => (
                  <div key={index} className="flex items-center space-x-1 bg-gray-100 dark:bg-gray-700 rounded px-2 py-1">
                    {media.type?.startsWith('image/') && '📷'}
                    {media.type?.startsWith('video/') && '🎥'}
                    {media.type?.startsWith('audio/') && '🎵'}
                    {media.type === 'application/pdf' && '📄'}
                    <span className="text-xs truncate max-w-[100px]">
                      {media.name || `Media ${index + 1}`}
                    </span>
                  </div>
                ))}
                {mediaFiles.length > 3 && (
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    +{mediaFiles.length - 3} more
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="text-sm text-gray-600 dark:text-gray-400">
        <div className="flex items-center mb-1">
          <MessageSquare size={12} className="mr-1 text-blue-500 dark:text-blue-400" />
          <span className="font-medium dark:text-gray-100">{t('textMessage') || 'Text Message'}</span>
        </div>
        <div className="text-xs space-y-1">
          {template.content}
        </div>
      </div >
    );
  };

  const renderStats = () => {
    if (messageType === 'event') {
      if (!parsedContent) return null;

      const contentLength = (parsedContent.name?.length || 0) + (parsedContent.description?.length || 0);
      const wordCount = [
        ...(parsedContent.name?.split(/\s+/) || []),
        ...(parsedContent.description?.split(/\s+/) || [])
      ].filter(word => word.length > 0).length;

      return (
        <>
          <span className="flex items-center">
            <FileText size={10} className="mr-1" />
            {t('characterCount', { count: contentLength })}
          </span>
          <span className="flex items-center">
            <FileText size={10} className="mr-1" />
            {t('wordCount', { count: wordCount })}
          </span>
        </>
      );
    }

    if (messageType === 'media') {
      if (!parsedContent) return null;

      const mediaFiles = parsedContent.mediaFiles || [];
      return (
        <>
          <span className="flex items-center">
            <Image size={10} className="mr-1" />
            {mediaFiles.length} {mediaFiles.length === 1 ? 'file' : 'files'}
          </span>
        </>
      );
    }

    return (
      <>
        <span className="flex items-center">
          <FileText size={10} className="mr-1" />
          {t('characterCount', { count: template.content?.length || 0 })}
        </span>
        <span className="flex items-center">
          <FileText size={10} className="mr-1" />
          {t('wordCount', { count: template.content?.split(/\s+/).filter(word => word.length > 0).length || 0 })}
        </span>
      </>
    );
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 hover:shadow-lg transition-shadow">
      <div className="mb-3">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center">
            <MessageSquare className={`w-4 h-4 mr-2 text-${getCategoryColor(template.category)}-500`} />
            <span className={`inline-block px-2 py-1 text-xs font-medium rounded bg-${getCategoryColor(template.category)}-100 text-${getCategoryColor(template.category)}-800 dark:bg-${getCategoryColor(template.category)}-900 dark:text-${getCategoryColor(template.category)}-200`}>
              {getCategoryLabel(template.category)}
            </span>
          </div>
          {template.workflowId && (
            <div className="flex items-center text-xs text-purple-600 dark:text-purple-400">
              <Workflow size={12} className="mr-1" />
              <span className="max-w-[120px] truncate">
                {workflows.find(w => w.id === template.workflowId)?.name || t('unknownWorkflow')}
              </span>
            </div>
          )}
        </div>
        <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-1">
          {template.name}
        </h3>
      </div>

      <div className="h-[4.5rem] mb-3 overflow-y-auto">
        {renderContentPreview()}
      </div>

      <div className="mb-3">
        <div className="flex items-center justify-between text-xs text-gray-400 dark:text-gray-500">
          <div className="flex items-center space-x-3">
            {renderStats()}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <button
            onClick={() => onPreview(template)}
            className="p-1 text-gray-500 hover:text-blue-600 transition-colors"
            title={t('templatePreview')}
          >
            <Eye size={16} />
          </button>
          {canUpdate && (
            <>
              <button
                onClick={() => onEdit(template)}
                className="p-1 text-gray-500 hover:text-blue-600 transition-colors"
                title={t('editTemplate')}
              >
                <Edit size={16} />
              </button>
              <button
                onClick={() => onDuplicate(template)}
                className="p-1 text-gray-500 hover:text-green-600 transition-colors"
                title={t('templateDuplicate')}
              >
                <Copy size={16} />
              </button>
            </>
          )}
          <button
            onClick={() => onBulkMessage(template)}
            className="p-1 text-gray-500 hover:text-purple-600 transition-colors"
            title={t('useForBulkMessage')}
          >
            <Users size={16} />
          </button>
          {canDelete && (
            <button
              onClick={() => onDelete(template)}
              className="p-1 text-gray-500 hover:text-red-600 transition-colors"
              title={t('deleteTemplate')}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default TemplateCard;
