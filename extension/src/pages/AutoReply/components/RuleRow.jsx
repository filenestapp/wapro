import React from 'react';
import { ChevronRight } from 'lucide-react';
import Switch from '../../../components/ui/Switch';

/**
 * One rule as a sentence: "When <when>, <then>". The switch pauses it without
 * deleting; the sentence opens it (in a side panel, or on its own page).
 */
const noteClass = (tone) => (tone === 'warn' ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400');

const RuleRow = ({ when, then, enabled, onToggle, onOpen, note, noteTone = 'muted', linkLabel, toggleLabel, canToggle = true, t }) => (
  <li className={`flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 dark:bg-gray-800 ${
    enabled ? 'border-gray-200 dark:border-gray-700' : 'border-dashed border-gray-200 dark:border-gray-700'
  }`}
  >
    {onToggle ? (
      <Switch checked={enabled} onChange={onToggle} disabled={!canToggle} size="sm" className="flex-none" ariaLabel={toggleLabel} />
    ) : (
      <span className="w-8 flex-none" aria-hidden="true" />
    )}
    <button
      type="button"
      onClick={onOpen}
      className={`min-w-0 flex-1 rounded-lg text-left text-sm leading-8 focus:outline-none focus-visible:ring-2 focus-visible:ring-wa-green ${
        enabled ? '' : 'opacity-60'
      }`}
    >
      <span className="text-gray-500 dark:text-gray-400">{t('arWhen')}</span>{' '}
      <span className="inline-block max-w-full rounded-md border border-gray-200 bg-gray-50 px-2 leading-6 text-[#16132B] dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100">
        {when}
      </span>
      <span className="text-gray-500 dark:text-gray-400">{t('arThen')}</span>{' '}
      <span className="inline-block max-w-full rounded-md border border-[#D0C5FF] bg-[#F3F0FF] px-2 leading-6 text-[#4A2BC9] dark:border-[#7C63F7]/40 dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
        {then}
      </span>
      {(note || linkLabel) && (
        <span className={`mt-0.5 block text-xs md:hidden ${noteClass(noteTone)}`}>{note || linkLabel}</span>
      )}
    </button>
    {(note || linkLabel) && (
      <span className={`hidden max-w-[140px] flex-none text-right text-xs md:block ${noteClass(noteTone)}`}>
        {note || linkLabel}
      </span>
    )}
    {linkLabel && <ChevronRight className="h-4 w-4 flex-none text-gray-400" aria-hidden="true" />}
  </li>
);

export default RuleRow;
