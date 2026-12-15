import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Eye, MoreHorizontal, Send, Trash2, Workflow } from 'lucide-react';
import { getMessageType, parseStructuredMessage } from '../../../utils/functions';
import { getMediaCaptionText } from '../../BulkMessage/utils/mediaCaption';

/** One line that says what the template sends. */
export const summarizeTemplate = (template, t) => {
  const type = getMessageType(template.content);
  const parsed = parseStructuredMessage(template.content);
  switch (type) {
    case 'list':
      return t('tpSummaryList', { title: parsed?.title || '', count: parsed?.sections?.length || 0 });
    case 'event':
      return t('tpSummaryEvent', { name: parsed?.name || '' });
    case 'random-text':
      return Array.isArray(parsed)
        ? t('tpSummaryVersions', { count: parsed.length, text: String(parsed[0] || '') })
        : '';
    case 'media': {
      const files = parsed?.mediaFiles || [];
      const caption = files.map((file) => getMediaCaptionText(file?.caption)).find((text) => text.trim()) || '';
      return caption
        ? t('tpSummaryMediaCaption', { count: files.length, text: caption })
        : t('tpSummaryMedia', { count: files.length });
    }
    default:
      return String(template.content || '');
  }
};

const TemplateRow = ({
  template,
  workflows,
  categoryLabel,
  t,
  onOpen,
  onPreview,
  onDuplicate,
  onBulkMessage,
  onDelete,
  canUpdate = true,
  canDelete = true,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const summary = useMemo(() => summarizeTemplate(template, t).replace(/\s+/g, ' '), [template, t]);
  const workflowName = template.workflowId
    ? (workflows.find((w) => w.id === template.workflowId)?.name || t('unknownWorkflow'))
    : null;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const menuItem = (Icon, label, onClick, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => { setMenuOpen(false); onClick(template); }}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-700 ${
        danger ? 'text-[#B42318] dark:text-red-400' : 'text-gray-700 dark:text-gray-200'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <li className="flex items-center gap-3 px-6 py-3 hover:bg-white dark:hover:bg-gray-800/60">
      <button type="button" onClick={() => onOpen(template)} className="min-w-0 flex-1 text-left focus:outline-none">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-[#16132B] dark:text-gray-100">{template.name}</span>
          {categoryLabel && (
            <span className="flex-none rounded-full border border-gray-200 px-2 py-0.5 text-xs text-gray-600 dark:border-gray-600 dark:text-gray-300">
              {categoryLabel}
            </span>
          )}
          {workflowName && (
            <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[#F3F0FF] px-2 py-0.5 text-xs text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
              <Workflow className="h-3 w-3 flex-none" aria-hidden="true" />
              <span className="truncate">{workflowName}</span>
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-sm text-gray-500 dark:text-gray-400">{summary}</span>
      </button>

      <button
        type="button"
        onClick={() => onBulkMessage(template)}
        aria-label={t('tpUseInBulk')}
        title={t('tpUseInBulk')}
        className="inline-flex h-8 flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 px-2.5 text-sm text-gray-700 hover:border-[#B9A8FF] hover:text-[#4A2BC9] dark:border-gray-600 dark:text-gray-200 dark:hover:text-[#B9A8FF]"
      >
        <Send className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden md:inline">{t('tpUseInBulk')}</span>
      </button>

      <div className="relative flex-none" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={t('tpMoreActions', { name: template.name })}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
        {menuOpen && (
          <div role="menu" className="absolute right-0 z-30 mt-1 w-44 rounded-xl border border-gray-100 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
            {menuItem(Eye, t('tpPreview'), onPreview)}
            {canUpdate && menuItem(Copy, t('tpDuplicate'), onDuplicate)}
            {canDelete && menuItem(Trash2, t('tpDelete'), onDelete, true)}
          </div>
        )}
      </div>
    </li>
  );
};

export default TemplateRow;
