import React from 'react';
import { AlertCircle, Calendar, CheckCircle, CheckCircle2, Circle, Clock, Edit2, MessageSquare, Trash2, Users, Zap } from 'lucide-react';
import { debugLogger } from '../../../utils/debug';
import ContactSelector from '../../../components/ContactSelector';
import whatsappService from '../../../services/whatsapp';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { runsHere } from '../../../services/todoDevice';
import { formatDateTime } from '../../../utils/localFormat';
import { failureText, isUnsure } from '../../../utils/failureText';

const formatDue = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return formatDateTime(date, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const iconButton = 'flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700';
const pill = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs';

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
  const overdue = Boolean(item.dueDate) && !item.completed && new Date(item.dueDate) < new Date();
  const contactIds = Array.isArray(item.contactIds) ? item.contactIds : [];
  const nameOf = (contactId) => GetDisplayNameFromContact(contactsById.get(contactId)?.contactInfo, contactId.split(/[@_]/)[0]);
  const stop = (fn) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };
  const openInWhatsApp = async (type, payload) => {
    try {
      await whatsappService.request(type, payload);
    } catch (error) {
      debugLogger.error(`[Todos] ${type} failed:`, error);
    }
  };

  return (
    <>
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onToggle(item.id, item.completed)}
          aria-pressed={Boolean(item.completed)}
          aria-label={item.completed ? t('tdMarkNotDone', { title: item.title }) : t('tdMarkDone', { title: item.title })}
          className="mt-0.5 flex-none rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]/40"
        >
          {item.completed
            ? <CheckCircle2 className="h-5 w-5 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
            : <Circle className="h-5 w-5 text-gray-300 hover:text-[#5B3BEA] dark:text-gray-500" aria-hidden="true" />}
        </button>

        <div className="min-w-0 flex-1">
          <p className={`whitespace-pre-wrap break-words text-sm ${item.completed ? 'text-gray-400 line-through dark:text-gray-500' : 'text-[#16132B] dark:text-gray-100'}`}>
            {item.title}
          </p>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {item.dueDate && (
              <span className={`${pill} ${overdue ? 'bg-red-50 text-[#B42318] dark:bg-red-900/30 dark:text-red-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
                <Calendar className="h-3 w-3" aria-hidden="true" />
                {formatDue(item.dueDate)}
              </span>
            )}
            {item.autoExecute && (
              <span className={`${pill} bg-[#F3F0FF] text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]`}>
                {item.executionConfig?.type === 'workflow' ? <Zap className="h-3 w-3" aria-hidden="true" /> : <Clock className="h-3 w-3" aria-hidden="true" />}
                {item.executionConfig?.type === 'workflow' ? t('tdAutoFlow') : t('tdAutoMessage')}
                {!item.executed && !runsHere(item) && <span title={t('tdOtherDeviceHint')}>· {t('tdOtherDevice')}</span>}
                {item.executed && (
                  <span className="inline-flex items-center gap-0.5" title={item.executedAt ? `${t('executedAt')}: ${formatDateTime(item.executedAt)}` : undefined}>
                    · <CheckCircle className="h-3 w-3" aria-hidden="true" /> {t('executed')}
                  </span>
                )}
                {item.executionError && (
                  <span className="inline-flex items-center gap-0.5 text-[#B42318] dark:text-red-300" title={failureText(item.executionError, t, nameOf)}>
                    · <AlertCircle className="h-3 w-3" aria-hidden="true" /> {t(isUnsure(item.executionError) ? 'runUnconfirmed' : 'failed')}
                  </span>
                )}
              </span>
            )}
            {contactIds.map((contactId) => (
              <button
                key={contactId}
                type="button"
                onClick={stop(() => openInWhatsApp('OPEN_CHAT', { contactId }))}
                title={t('tdOpenChat')}
                className={`${pill} max-w-[12rem] border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700`}
              >
                <Users className="h-3 w-3 flex-none" aria-hidden="true" />
                <span className="truncate">{GetDisplayNameFromContact(contactsById.get(contactId)?.contactInfo) || contactId}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-none items-center gap-0.5">
          {item.messageId && (
            <button type="button" onClick={stop(() => openInWhatsApp('OPEN_MESSAGE', { messageId: item.messageId }))} title={t('openMessage')} aria-label={t('openMessage')} className={iconButton}>
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={stop(() => onToggleManage(item.id))} aria-expanded={isManaging} title={t('tdPeople')} aria-label={t('tdPeople')} className={iconButton}>
            <Users className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={stop(() => onEditItem(item))} title={t('edit')} aria-label={t('edit')} className={iconButton}>
            <Edit2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={stop(() => onDelete(item.id))} title={t('delete')} aria-label={t('delete')} className={`${iconButton} hover:!bg-red-50 hover:text-[#B42318] dark:hover:!bg-red-900/20`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {isManaging && (
        <div className="mt-3 pl-8">
          <ContactSelector
            inline
            contacts={contacts}
            value={contactIds}
            onChange={(ids) => onUpdateContacts(item.id, ids)}
            className="rounded-xl border border-dashed border-gray-300 dark:border-gray-700"
          />
        </div>
      )}
    </>
  );
};

export default TodoItem;
