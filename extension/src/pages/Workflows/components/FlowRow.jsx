import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, ChevronRight, Clock, CornerDownRight, Info, MoreHorizontal, Trash2 } from 'lucide-react';
import { getIcon } from '../../../config/iconConfig';
import { formatDateTime } from '../../../utils/localFormat';
import { failureText, isUnsure } from '../../../utils/failureText';

const Chip = ({ icon: Icon, title, children }) => (
  <span title={title} className="inline-flex max-w-full items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">
    <Icon className="h-3 w-3 flex-none" aria-hidden="true" />
    <span className="truncate">{children}</span>
  </span>
);

const RowMenu = ({ onMoveUp, onMoveDown, onDelete, t }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item = (Icon, label, onClick, danger) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ${
        danger
          ? 'text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20'
          : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t('fpMore')}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-800">
          {onMoveUp && item(ArrowUp, t('fpMoveUp'), onMoveUp)}
          {onMoveDown && item(ArrowDown, t('fpMoveDown'), onMoveDown)}
          {onDelete && item(Trash2, t('lbDelete'), onDelete, true)}
        </div>
      )}
    </div>
  );
};

const shortTime = (date) => formatDateTime(date, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** One flow as a plain sentence. Built-in flows are shown but not editable. */
const FlowRow = ({ workflow, sentence, nextName, waitsForChats, onOpen, onMoveUp, onMoveDown, onDelete, t }) => {
  const Icon = getIcon(workflow.icon);
  const builtIn = workflow.isDefault;
  const skipped = sentence.skippedRunAt && t('fpSkippedRun', { time: shortTime(sentence.skippedRunAt), ran: shortTime(sentence.lastRunAt) });
  const body = (
    <>
      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[#16132B] dark:text-gray-50">{workflow.name}</span>
        {builtIn ? (
          <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('fpBuiltInNote')}</span>
        ) : (
          <span className="mt-0.5 block text-sm leading-6 text-gray-600 dark:text-gray-300">
            {t('flowRowSentence', { when: sentence.when, then: sentence.then })}
          </span>
        )}
        {!builtIn && (nextName || sentence.nextRunAt || workflow.description) && (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {nextName && <Chip icon={CornerDownRight}>{t('fpThenRuns', { name: nextName })}</Chip>}
            {sentence.nextRunAt && <Chip icon={Clock}>{t('fpNextRun', { time: shortTime(sentence.nextRunAt) })}</Chip>}
            {waitsForChats && <Chip icon={Info} title={t('fpWaitingForChats')}>{t('fpWaitingForChats')}</Chip>}
            {skipped && <Chip icon={Info} title={skipped}>{skipped}</Chip>}
            {workflow.description && <span className="truncate text-xs text-gray-400 dark:text-gray-500">{workflow.description}</span>}
          </span>
        )}
        {!builtIn && sentence.lastError && (
          <span className="mt-1 flex items-start gap-1 text-xs leading-5 text-[#B42318] dark:text-red-300">
            <AlertCircle className="mt-1 h-3 w-3 flex-none" aria-hidden="true" />
            <span className="min-w-0 break-words">{isUnsure(sentence.lastError)
              ? t('fpLastRunUnsure', { reason: failureText(sentence.lastError, t) })
              : t('fpLastRunError', { reason: failureText(sentence.lastError, t) })}</span>
          </span>
        )}
      </span>
    </>
  );

  return (
    <li className="flex items-center gap-2 px-3 py-1">
      {builtIn ? (
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5">{body}</div>
      ) : (
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40">
          {body}
          <ChevronRight className="h-4 w-4 flex-none text-gray-300 dark:text-gray-600" aria-hidden="true" />
        </button>
      )}
      {(onMoveUp || onMoveDown || onDelete) && <RowMenu onMoveUp={onMoveUp} onMoveDown={onMoveDown} onDelete={onDelete} t={t} />}
    </li>
  );
};

export default FlowRow;
