import React, { useEffect, useRef } from 'react';
import { MessageSquare, Trash2, Workflow, X } from 'lucide-react';
import { formatDateTime } from '../../../utils/localFormat';

/**
 * Side panel for one quick reply: its name, and either the text to send or the
 * workflow to run. Used for both a new reply and an existing one.
 */
const QuickReplyEditor = ({
  isNew,
  draft,
  onChange,
  workflows,
  onSave,
  onDelete,
  onClose,
  closeOnEscape = true,
  t,
}) => {
  const titleRef = useRef(null);
  const answerType = draft.answerType || 'text';

  useEffect(() => {
    if (isNew) titleRef.current?.focus();
  }, [isNew]);

  useEffect(() => {
    if (!closeOnEscape) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closeOnEscape, onClose]);

  const typeButton = (type, Icon, label) => {
    const on = answerType === type;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        onClick={() => {
          if (on) return;
          // A workflow reply keeps the workflow id in `answer`, so start the text empty.
          onChange(type === 'text' ? { answerType: 'text', workflowId: '', answer: '' } : { answerType: 'workflow', answer: '' });
        }}
        className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-sm transition-colors ${
          on
            ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-600 dark:text-gray-50'
            : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
        }`}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
        {label}
      </button>
    );
  };

  const titleHint = draft.title?.trim()
    ? t('lbSlashHint', { text: draft.title.trim().slice(0, 12) })
    : t('lbSlashHintEmpty');

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">
          {isNew ? t('lbNewReply') : (draft.title || t('lbUntitled'))}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <div>
          <label htmlFor="qr-title" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('lbName')}
          </label>
          <input
            id="qr-title"
            ref={titleRef}
            type="text"
            value={draft.title || ''}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder={t('lbNamePlaceholder')}
            className="input-field"
          />
          {answerType === 'text' && <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{titleHint}</p>}
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('lbReplyWith')}</span>
          <div role="radiogroup" aria-label={t('lbReplyWith')} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-700">
            {typeButton('text', MessageSquare, t('lbTypeText'))}
            {typeButton('workflow', Workflow, t('lbTypeWorkflow'))}
          </div>
        </div>

        {answerType === 'text' ? (
          <div>
            <label htmlFor="qr-answer" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('lbText')}
            </label>
            <textarea
              id="qr-answer"
              value={draft.answer || ''}
              onChange={(e) => onChange({ answer: e.target.value })}
              placeholder={t('lbTextPlaceholder')}
              rows={8}
              className="input-field resize-y leading-6"
            />
          </div>
        ) : (
          <div>
            <label htmlFor="qr-workflow" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('lbWorkflow')}
            </label>
            <select
              id="qr-workflow"
              value={draft.workflowId || ''}
              onChange={(e) => onChange({ workflowId: e.target.value })}
              className="input-field"
            >
              <option value="">{t('lbPickWorkflow')}</option>
              {workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              {workflows.length === 0 ? t('lbNoWorkflows') : t('lbWorkflowHint')}
            </p>
          </div>
        )}

        {!isNew && draft.createdAt && (
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {t('lbCreatedAt', { date: formatDateTime(draft.createdAt) })}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        {!isNew && onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t('lbDelete')}
          </button>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          className="h-10 rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={onSave}
          className="btn-primary h-10 rounded-xl px-5 py-0 text-sm"
        >
          {isNew ? t('lbAdd') : t('lbSave')}
        </button>
      </div>
    </div>
  );
};

export default QuickReplyEditor;
