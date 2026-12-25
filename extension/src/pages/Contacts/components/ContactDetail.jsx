import React, { useEffect, useRef, useState } from 'react';
import {
  Cake, Download, Edit, FileText, Languages, Mail, MessageCircle, MoreHorizontal,
  PhoneIncoming, PhoneOutgoing, Pin, PinOff, Send, Trash2, Users, X,
} from 'lucide-react';
import { GetDisplayNameFromContact, isBirthdayToday } from '../../../utils/functions';
import { getLanguageName } from '../../../config/languageConfig';
import { avatarTone, describeContract, initialOf } from '../contactsModel';
import TagChip from './TagChip';
import { formatDate, formatDateTime } from '../../../utils/localFormat';

const Field = ({ icon: Icon, label, children }) => (
  <div className="flex gap-3 py-2">
    <Icon className="mt-0.5 h-4 w-4 flex-none text-gray-400" aria-hidden="true" />
    <div className="min-w-0 flex-1">
      <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
      <div className="mt-0.5 break-words text-sm text-[#16132B] dark:text-gray-100">{children}</div>
    </div>
  </div>
);

const MenuItem = ({ icon: Icon, children, onClick, danger, disabled }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    disabled={disabled}
    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm disabled:opacity-40 ${
      danger
        ? 'text-[#B42318] hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/30'
        : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700'
    }`}
  >
    <Icon className="h-4 w-4" aria-hidden="true" />
    {children}
  </button>
);

/**
 * The right-hand side of the Contacts page: one contact's details, history and actions.
 */
const ContactDetail = ({
  contact,
  tagColors,
  calls,
  todos,
  syncState,
  uploadInfo,
  canUpdate,
  canDelete,
  canSyncMessages,
  onClose,
  onOpenChat,
  onAddToBulk,
  onEdit,
  onTogglePin,
  onViewGroupMembers,
  onSyncMessages,
  onCancelSync,
  onDelete,
  closeOnEscape = true,
  initialHistoryTab = 'todos',
  historyTabKey,
  t,
}) => {
  const [historyTab, setHistoryTab] = useState(initialHistoryTab);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [contact?.id]);

  // Opening a contact (or asking for its calls) picks the history tab to show.
  useEffect(() => {
    setHistoryTab(initialHistoryTab);
  }, [contact?.id, initialHistoryTab, historyTabKey]);

  // Escape closes the actions menu first, then the details.
  useEffect(() => {
    if (!contact || !onClose || !closeOnEscape) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || menuOpen) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [contact, onClose, closeOnEscape, menuOpen]);

  if (!contact) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-sm text-gray-500 dark:text-gray-400">
        {t('ctPickContact')}
      </div>
    );
  }

  const info = contact.contactInfo || {};
  const data = contact.customData || {};
  const name = GetDisplayNameFromContact(info, contact.id?.split('@')[0]);
  const phone = info.formattedPhone || info.phone || '';
  const tags = data.customTags || [];
  const contract = describeContract(data.ced);
  const isGroup = info.isGroup === true;
  const hasChat = info.hasChat === true;
  const isSyncing = syncState?.syncing === true;

  const runFromMenu = (fn) => () => {
    setMenuOpen(false);
    fn();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-3 border-b border-gray-100 p-4 dark:border-gray-700">
        {data.profilePicThumb ? (
          <img src={data.profilePicThumb} alt="" className="h-12 w-12 flex-none rounded-full object-cover" />
        ) : (
          <span className={`flex h-12 w-12 flex-none items-center justify-center rounded-full text-lg font-semibold ${avatarTone(name)}`} aria-hidden="true">
            {initialOf(name)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-[#16132B] dark:text-gray-50">{name}</h2>
          {phone && <p className="truncate text-sm text-gray-500 dark:text-gray-400">{phone}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onOpenChat(contact)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#5B3BEA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4A2BC9]"
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {t('ctOpenChat')}
            </button>
            {!isGroup && (
              <button
                type="button"
                onClick={() => onAddToBulk([contact.id])}
                className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-[#4A2BC9] hover:border-[#5B3BEA] hover:bg-[#F3F0FF] dark:border-gray-600 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/20"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {t('ctAddToBulk')}
              </button>
            )}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={t('ctMoreActions')}
                className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute left-0 top-9 z-20 w-56 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-600 dark:bg-gray-800">
                  <MenuItem icon={info.pin ? PinOff : Pin} onClick={runFromMenu(() => onTogglePin(contact.id, !info.pin))}>
                    {info.pin ? t('unpinContact') : t('pinContact')}
                  </MenuItem>
                  {isGroup && (
                    <MenuItem icon={Users} onClick={runFromMenu(() => onViewGroupMembers(contact))}>
                      {t('viewGroupMembers')}
                    </MenuItem>
                  )}
                  {/* Of a group only what came in since it was switched on is saved. */}
                  {canSyncMessages && hasChat && !isSyncing && !isGroup && (
                    <MenuItem icon={Download} onClick={runFromMenu(() => onSyncMessages(contact, 'full', true))}>
                      {t('ctSyncMessages')}
                    </MenuItem>
                  )}
                  {canSyncMessages && hasChat && !isSyncing && uploadInfo?.hasUploads && (
                    <MenuItem icon={Download} onClick={runFromMenu(() => onSyncMessages(contact, 'incremental', true))}>
                      {t('ctSyncNewOnly')}
                    </MenuItem>
                  )}
                  {canDelete && (
                    <MenuItem icon={Trash2} danger onClick={runFromMenu(() => onDelete(contact))}>
                      {t('deleteContactTitle')}
                    </MenuItem>
                  )}
                </div>
              )}
            </div>
          </div>
          {isSyncing && (
            <p className="mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              {syncState?.syncedMessages ? `${syncState.syncedMessages} ${t('messagesSynced')}` : t('syncing')}
              <button type="button" onClick={() => onCancelSync(contact.id)} className="text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                {t('cancel')}
              </button>
            </p>
          )}
          {!isSyncing && uploadInfo?.refusedCount > 0 && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
              {t('messagesNotStored', { count: uploadInfo.refusedCount })}
            </p>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5 py-2">
          {tags.map((tag) => (
            <TagChip key={tag} tag={tag} color={tagColors?.[tag]} />
          ))}
          {canUpdate && (
            <button
              type="button"
              onClick={() => onEdit(contact)}
              className="rounded-full border border-dashed border-gray-300 px-2 text-xs leading-5 text-gray-500 hover:border-[#5B3BEA] hover:text-[#4A2BC9] dark:border-gray-600 dark:text-gray-400"
            >
              {tags.length ? t('ctEditTags') : t('ctAddTag')}
            </button>
          )}
        </div>

        {contract && (
          <Field icon={FileText} label={t('ctContractEnds')}>
            <span className={contract.urgent ? 'font-medium text-[#B42318] dark:text-red-300' : ''}>
              {t(contract.key, { count: contract.days, date: contract.date })}
            </span>
          </Field>
        )}
        {data.birthday && (
          <Field icon={Cake} label={t('birthday')}>
            {formatDate(data.birthday, { month: 'long', day: 'numeric' })}
            {isBirthdayToday(data.birthday) && <span className="ml-2 text-[#B7791F]">{t('ctBirthdayToday')}</span>}
          </Field>
        )}
        {data.email && (
          <Field icon={Mail} label={t('email')}>{data.email}</Field>
        )}
        {data.language && (
          <Field icon={Languages} label={t('language')}>{getLanguageName(data.language) || data.language.toUpperCase()}</Field>
        )}
        {data.notes && (
          <Field icon={Edit} label={t('notes')}>
            <span className="whitespace-pre-wrap">{data.notes}</span>
          </Field>
        )}
        {canUpdate && (
          <button
            type="button"
            onClick={() => onEdit(contact)}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]"
          >
            <Edit className="h-3.5 w-3.5" aria-hidden="true" />
            {t('ctEditDetails')}
          </button>
        )}

        <section className="mt-5">
          <h3 className="text-sm font-semibold text-[#16132B] dark:text-gray-100">{t('ctHistory')}</h3>
          <div role="tablist" className="mt-2 flex gap-4 border-b border-gray-100 dark:border-gray-700">
            {[
              ['todos', t('ctHistoryTodos'), todos.length],
              ['calls', t('ctHistoryCalls'), calls.length],
            ].map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={historyTab === id}
                onClick={() => setHistoryTab(id)}
                className={`-mb-px border-b-2 pb-2 text-xs font-medium ${
                  historyTab === id
                    ? 'border-[#5B3BEA] text-[#4A2BC9] dark:text-[#B9A8FF]'
                    : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
                }`}
              >
                {label}{count > 0 ? ` ${count}` : ''}
              </button>
            ))}
          </div>
          {historyTab === 'todos' ? (
            todos.length === 0 ? (
              <p className="py-3 text-xs text-gray-500 dark:text-gray-400">{t('ctNoTodos')}</p>
            ) : (
              <ul className="py-1">
                {todos.map((todo) => (
                  <li key={todo.id} className="py-1.5 text-sm text-[#16132B] dark:text-gray-100">
                    {todo.title}
                    {todo.dueDate && (
                      <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                        {formatDateTime(todo.dueDate, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )
          ) : calls.length === 0 ? (
            <p className="py-3 text-xs text-gray-500 dark:text-gray-400">{t('ctNoCalls')}</p>
          ) : (
            <ul className="py-1">
              {calls.map((call) => {
                const Icon = call.fromMe ? PhoneOutgoing : PhoneIncoming;
                return (
                  <li key={call.id} className="flex items-center gap-2 py-1.5 text-sm text-[#16132B] dark:text-gray-100">
                    <Icon className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
                    <span>{formatDateTime(call.timestamp, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    {call.callDuration > 0 && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">{t('ctCallMinutes', { count: Math.max(1, Math.round(call.callDuration / 60)) })}</span>
                    )}
                    {call.isVideoCall && <span className="text-xs text-gray-500 dark:text-gray-400">{t('ctVideoCall')}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

export default ContactDetail;
