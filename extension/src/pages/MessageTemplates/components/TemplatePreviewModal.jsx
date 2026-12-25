import React, { useMemo } from 'react';
import { List, Calendar, Image, Workflow, Edit } from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import { getMessageType, parseStructuredMessage } from '../../../utils/functions';
import { formatDate, formatDateTime } from '../../../utils/localFormat';
import { valueLabel } from '../../../utils/valueLabels';

/** A file of the library has a kind such as "image", an uploaded one a MIME type such as "image/png". */
const fileKind = (type, t) => type
  ? valueLabel('mediaType', /^(image|video|audio|other)/.exec(type)?.[0] || 'document', t)
  : t('unknownType');

const TemplatePreviewModal = ({
  t,
  isOpen,
  template,
  categories,
  workflows,
  getCategoryColor,
  onClose,
  onEdit
}) => {
  const messageType = template ? getMessageType(template.content) : 'text';

  const structuredContent = useMemo(() => {
    if (!template) return null;
    return parseStructuredMessage(template.content);
  }, [template]);

  const renderContent = () => {
    if (!template) return null;

    if (messageType === 'list' && structuredContent) {
      return (
        <div className="space-y-3">
          <div className="flex items-center mb-2">
            <List size={16} className="mr-2 text-wa-green dark:text-[#B9A8FF]" />
            <span className="font-medium text-gray-900 dark:text-gray-100">
              {t('listMessage') || 'List Message'}
            </span>
          </div>
          {structuredContent.title && (
            <div>
              <span className="font-semibold">{t('title') || 'Title'}:</span> {structuredContent.title}
            </div>
          )}
          {structuredContent.description && (
            <div>
              <span className="font-semibold">{t('description') || 'Description'}:</span> {structuredContent.description}
            </div>
          )}
          {structuredContent.buttonText && (
            <div>
              <span className="font-semibold">{t('button') || 'Button'}:</span> {structuredContent.buttonText}
            </div>
          )}
          {structuredContent.footer && (
            <div>
              <span className="font-semibold">{t('footer') || 'Footer'}:</span> {structuredContent.footer}
            </div>
          )}
          {structuredContent.sections && structuredContent.sections.length > 0 && (
            <div>
              <span className="font-semibold">{t('sections') || 'Sections'}:</span>
              <div className="ml-4 mt-2 space-y-2">
                {structuredContent.sections.map((section, index) => (
                  <div key={index} className="border-l-2 border-gray-300 pl-3">
                    {section.title && (
                      <div className="font-medium text-sm">{section.title}</div>
                    )}
                    {section.rows && section.rows.length > 0 && (
                      <div className="mt-1 space-y-1">
                        {section.rows.map((row, rowIndex) => (
                          <div key={rowIndex} className="text-xs text-gray-600 dark:text-gray-400">
                            • {row.title}
                            {row.description && `: ${row.description}`}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    if (messageType === 'event' && structuredContent) {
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
        <div className="space-y-3">
          <div className="flex items-center mb-2">
            <Calendar size={16} className="mr-2 text-wa-green dark:text-[#B9A8FF]" />
            <span className="font-medium text-gray-900 dark:text-gray-100">
              {t('eventMessage') || 'Event Message'}
            </span>
          </div>
          <div>
            <span className="font-semibold">{t('eventName') || 'Event Name'}:</span> {structuredContent.name}
          </div>
          <div>
            <span className="font-semibold">{t('description') || 'Description'}:</span> {structuredContent.description}
          </div>
          <div>
            <span className="font-semibold">{t('startTime') || 'Start Time'}:</span> {formatTime(structuredContent.startTime)}
          </div>
          {structuredContent.endTime && (
            <div>
              <span className="font-semibold">{t('endTime') || 'End Time'}:</span> {formatTime(structuredContent.endTime)}
            </div>
          )}
          {structuredContent.location?.name && (
            <div>
              <span className="font-semibold">{t('location') || 'Location'}:</span> {structuredContent.location.name}
            </div>
          )}
          {structuredContent.callType && (
            <div>
              <span className="font-semibold">{t('callType') || 'Call Type'}:</span> {valueLabel('callType', structuredContent.callType, t)}
            </div>
          )}
        </div>
      );
    }

    if (messageType === 'media' && structuredContent) {
      const mediaFiles = structuredContent.mediaFiles || [];
      return (
        <div className="space-y-3">
          <div className="flex items-center mb-2">
            <Image size={16} className="mr-2 text-wa-green dark:text-[#B9A8FF]" />
            <span className="font-medium text-gray-900 dark:text-gray-100">
              {t('mediaMessage') || 'Media Message'}
            </span>
          </div>
          {mediaFiles.length > 0 ? (
            <div className="space-y-2">
              {mediaFiles.map((media, index) => (
                <div key={index} className="flex items-start space-x-3 p-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                  <div className="flex-shrink-0">
                    {media.type?.startsWith('image/') && (
                      <div className="w-16 h-16 rounded overflow-hidden bg-gray-100 dark:bg-gray-700">
                        <img
                          src={media.data}
                          alt={media.name || t('mediaNumber', { number: index + 1 })}
                          className="w-full h-full object-cover"
                          crossOrigin="anonymous"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    )}
                    {media.type?.startsWith('video/') && (
                      <div className="w-16 h-16 rounded flex items-center justify-center bg-blue-100 dark:bg-blue-900">
                        <span className="text-2xl">🎥</span>
                      </div>
                    )}
                    {media.type?.startsWith('audio/') && (
                      <div className="w-16 h-16 rounded flex items-center justify-center bg-purple-100 dark:bg-purple-900">
                        <span className="text-2xl">🎵</span>
                      </div>
                    )}
                    {media.type === 'application/pdf' && (
                      <div className="w-16 h-16 rounded flex items-center justify-center bg-red-100 dark:bg-red-900">
                        <span className="text-2xl">📄</span>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {media.name || t('mediaNumber', { number: index + 1 })}
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                      {fileKind(media.type, t)}
                    </div>
                    {media.caption && (
                      <div className="mt-1 text-sm text-gray-700 dark:text-gray-300">
                        <span className="font-semibold">{t('captionLabel')}</span>{' '}
                        {typeof media.caption === 'string'
                          ? media.caption
                          : media.caption?.type === 'random' && Array.isArray(media.caption.value)
                            ? t('variationsCount', { count: media.caption.value.filter(v => v.trim()).length })
                            : (media.caption?.value || '')
                        }
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm text-gray-500 dark:text-gray-400 italic">
              {t('noMediaFiles')}
            </div>
          )}
        </div>
      );
    }

    if (messageType === 'random-text' && Array.isArray(structuredContent)) {
      return (
        <div className="space-y-2">
          <div className="font-medium text-gray-900 dark:text-gray-100">
            {t('randomTextVariations') || 'Text Variations'}
          </div>
          <div className="space-y-1">
            {structuredContent.map((text, index) => (
              <div key={index} className="text-sm text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-700 rounded px-3 py-2 border border-gray-200 dark:border-gray-700">
                {index + 1}: {text}
              </div>
            ))}
          </div>
        </div>
      );
    }

    return (
      <p className="text-gray-900 dark:text-gray-100 whitespace-pre-wrap">
        {template.content}
      </p>
    );
  };

  return (
    <Modal
      isOpen={isOpen && !!template}
      onClose={onClose}
      title={template ? `${t('templatePreview')}: ${template.name}` : t('templatePreview')}
      size="sm"
      footer={template ? (
        <div className="flex items-center justify-end space-x-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
          >
            {t('close')}
          </button>
          {onEdit && (
            <button
              onClick={() => {
                onClose();
                onEdit(template);
              }}
              className="btn-primary inline-flex items-center"
            >
              <Edit size={16} className="mr-2" />
              {t('editTemplate')}
            </button>
          )}
        </div>
      ) : null}
    >
      {template && (
        <div className="space-y-4">
          <div>
            <span className={`inline-block px-2 py-1 text-xs font-medium rounded bg-${getCategoryColor(template.category)}-100 text-${getCategoryColor(template.category)}-800 dark:bg-${getCategoryColor(template.category)}-900 dark:text-${getCategoryColor(template.category)}-200`}>
              {categories.find(c => c.value === template.category)?.label}
            </span>
          </div>

          <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
            {renderContent()}
          </div>

          <div className="text-sm text-gray-500 dark:text-gray-400 space-y-1">
            <div className="flex items-center">
              <Calendar size={14} className="mr-2" />
              {t('templateCreated')}: {formatDate(template.createdAt)}
            </div>
            {template.workflowId && (
              <div className="flex items-center text-purple-600 dark:text-purple-400">
                <Workflow size={14} className="mr-2" />
                {t('templateWorkflow')}: {workflows.find(w => w.id === template.workflowId)?.name || t('unknownWorkflow')}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export default TemplatePreviewModal;
