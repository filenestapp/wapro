import React from 'react';
import { debugLogger } from '../../../utils/debug';
import { CheckCircle2, Circle, Trash2, Users, MessageSquare, Calendar, Edit2, Clock, Zap, CheckCircle, AlertCircle } from 'lucide-react';
import ContactSelector from '../../../components/ContactSelector';
import whatsappService from '../../../services/whatsapp';
import { GetDisplayNameFromContact } from '../../../utils/functions';

const TodoItem = ({
  item,
  t,
  contacts,
  contactsById,
  isManaging,
  onToggle,
  onToggleManage,
  onDelete,
  onUpdateContacts,
  onEditItem,
}) => {
  const formatDueDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = date - now;
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // 格式化具体时间：YYYY-MM-DD HH:mm
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const formattedDateTime = `${year}-${month}-${day} ${hours}:${minutes}`;

    // 如果已过期，在时间前加上"过期"标记
    if (diffDays < 0) {
      return `${t('overdue') || 'Overdue'}: ${formattedDateTime}`;
    }

    return formattedDateTime;
  };

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-1">
          <button
            className="inline-flex items-center gap-2 text-left flex-1"
            onClick={() => onToggle(item.id, item.completed)}
          >
            {item.completed ? (
              <CheckCircle2 className="text-wa-green flex-shrink-0" size={20} />
            ) : (
              <Circle className="text-gray-400 flex-shrink-0" size={20} />
            )}

            <span className={`flex-1 ${item.completed ? 'line-through opacity-70' : ''}`}>
              {item.title}
            </span>
          </button>
          {item.messageId && (
            <button
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 dark:bg-blue-900 text-blue-700 dark:text-blue-200 hover:opacity-90 text-xs flex-shrink-0"
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                  await whatsappService.request('OPEN_MESSAGE', { messageId: item.messageId });
                } catch (error) {
                  debugLogger.error('Failed to open message:', error);
                }
              }}
              title={t('openMessage') || 'Open message'}
            >
              <MessageSquare size={14} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {item.contactIds?.length > 0 ? (
            <button
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:opacity-90"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleManage(item.id);
              }}
            >
              <Users size={16} />
              <span className="ml-1 text-xs">{item.contactIds.length}</span>
            </button>
          ) : (
            <span
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500 text-xs cursor-pointer hover:opacity-80"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleManage(item.id);
              }}
            >
              {t('selectContacts') || 'Select Contacts'}
            </span>
          )}
          <button
            className="p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onEditItem(item);
            }}
            title={t('edit') || 'Edit'}
          >
            <Edit2 size={16} />
          </button>
          <button
            className="p-2 rounded hover:bg-red-100 dark:hover:bg-red-700 text-red-500"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete(item.id);
            }}
            title={t('delete') || 'Delete'}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {/* Auto-execute indicator */}
      {item.autoExecute && (
        <div className="mt-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-purple-50 dark:bg-purple-900 border border-purple-200 dark:border-purple-700">
            <Clock size={14} className="text-purple-600 dark:text-purple-300" />
            <span className="text-xs font-medium text-purple-700 dark:text-purple-200">
              {t('autoExecute') || 'Auto-execute'}
            </span>
            {item.executionConfig?.type === 'message' && (
              <span className="inline-flex items-center gap-1 text-xs text-purple-600 dark:text-purple-300">
                <MessageSquare size={12} />
                {t('message') || 'Message'}
              </span>
            )}
            {item.executionConfig?.type === 'workflow' && (
              <span className="inline-flex items-center gap-1 text-xs text-purple-600 dark:text-purple-300">
                <Zap size={12} />
                {t('workflow') || 'Workflow'}
              </span>
            )}
            {/* Execution status */}
            {item.executed && (
              <span className="inline-flex items-center gap-1 text-xs text-green-600 dark:text-green-400" title={t('executedAt') + ': ' + new Date(item.executedAt).toLocaleString()}>
                <CheckCircle size={12} />
                {t('executed') || 'Executed'}
              </span>
            )}
            {item.executionError && (
              <span className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400" title={item.executionError}>
                <AlertCircle size={12} />
                {t('failed') || 'Failed'}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Contact tags and overdue indicator */}
      <div className="mt-2 flex flex-wrap gap-2 items-center">
        {/* Overdue indicator */}
        {item.dueDate && new Date(item.dueDate) < new Date() && !item.completed && (
          <span className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-orange-50 dark:bg-orange-900 text-orange-700 dark:text-orange-200 rounded border border-orange-200 dark:border-orange-600">
            <Calendar size={12} />
            {formatDueDate(item.dueDate)}
          </span>
        )}

        {/* Contact tags */}
        {Array.isArray(item.contactIds) && item.contactIds.length > 0 && (
          item.contactIds.map(contactId => (
            <span
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                  await whatsappService.request('OPEN_CHAT', { contactId });
                } catch (error) {
                  debugLogger.error('Failed to open chat:', error);
                }
              }}
              key={contactId}
              className="inline-flex items-center gap-1 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer text-xs px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-full border border-gray-200 dark:border-gray-600"
            >
              <Users size={10} />
              {GetDisplayNameFromContact(contactsById.get(contactId)?.contactInfo)}
            </span>
          ))
        )}
      </div>

      {/* Contact manager */}
      {isManaging && (
        <div className="mt-3">
          <ContactSelector
            inline
            contacts={contacts}
            value={item.contactIds || []}
            onChange={(ids) => onUpdateContacts(item.id, ids)}
            className="border border-dashed border-gray-300 dark:border-gray-700 rounded"
          />
        </div>
      )}
    </>
  );
};

export default TodoItem;
