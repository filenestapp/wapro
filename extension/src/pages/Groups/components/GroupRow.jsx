import React from 'react';
import { formatDate, formatDateTime } from '../../../utils/localFormat';
import { avatarTone, initialOf } from '../../Contacts/contactsModel';
import TagChip from '../../Contacts/components/TagChip';
import { groupMeta } from './groupMeta';

const shownTime = (time) => {
  if (!time) return '';
  return new Date(time).toDateString() === new Date().toDateString()
    ? formatDateTime(time, { hour: '2-digit', minute: '2-digit' })
    : formatDate(time, { month: 'short', day: 'numeric' });
};

/** One group in the list. A click opens its details. */
const GroupRow = ({ group, active, tagColors, onOpen, t }) => {
  const { name, tags, last, time, isSynced } = group;
  const lastText = last.labelKey ? t(last.labelKey) : last.text;
  const meta = groupMeta(group, t);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(group.id)}
        aria-current={active ? 'true' : undefined}
        className={`flex w-full items-center gap-3.5 rounded-xl border px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] ${
          active
            ? 'border-[#5B3BEA] bg-[#F3F0FF] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20'
            : 'border-gray-200 bg-white hover:border-[#5B3BEA]/40 dark:border-gray-700 dark:bg-gray-800 dark:hover:border-[#7C63F7]/50'
        }`}
      >
        <span className={`flex h-11 w-11 flex-none items-center justify-center rounded-full font-semibold ${avatarTone(name)}`} aria-hidden="true">
          {initialOf(name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="max-w-full truncate text-sm font-semibold text-[#16132B] dark:text-gray-100">{name}</span>
            {tags.map((tag) => <TagChip key={tag} tag={tag} color={tagColors[tag]} />)}
          </span>
          {lastText && <span className="truncate text-xs text-gray-600 dark:text-gray-300">{lastText}</span>}
          {meta && <span className="text-xs text-gray-500 dark:text-gray-400">{meta}</span>}
        </span>
        <span className="flex flex-none flex-col items-end gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span>{shownTime(time)}</span>
          {isSynced && <span className="font-medium text-[#4A2BC9] dark:text-[#B9A8FF]">{t('gpSynced')}</span>}
        </span>
      </button>
    </li>
  );
};

export default GroupRow;
