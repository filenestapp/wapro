import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import ContactSelector from '../../../components/ContactSelector';
import Switch from '../../../components/ui/Switch';

const Field = ({ label, hint, htmlFor, children }) => (
  <div>
    {label && <label htmlFor={htmlFor} className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{label}</label>}
    {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    <div className={label || hint ? 'mt-2' : ''}>{children}</div>
  </div>
);

const Choice = ({ name, value, checked, onChange, title }) => (
  <label
    className={`flex flex-1 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${
      checked
        ? 'border-wa-green bg-[#F3F0FF] text-[#16132B] dark:border-[#7C63F7] dark:bg-[#7C63F7]/15 dark:text-gray-100'
        : 'border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700/40'
    }`}
  >
    <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="accent-[#5B3BEA]" />
    {title}
  </label>
);

/** Drawer form for adding or editing a to-do. All state lives in useTodoManager. */
const TodoEditor = ({
  onClose,
  onSubmit,
  input,
  onInputChange,
  contacts,
  selectedContactIds,
  onContactsChange,
  dueDate,
  onDueDateChange,
  autoExecute,
  onAutoExecuteChange,
  executionType,
  onExecutionTypeChange,
  templateId,
  onTemplateIdChange,
  customMessage,
  onCustomMessageChange,
  workflowId,
  onWorkflowIdChange,
  messageTemplates,
  workflows,
  isEditing = false,
  t,
}) => {
  const titleRef = useRef(null);

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const executionReady = !autoExecute
    || (executionType === 'message' && Boolean(templateId || customMessage?.trim()))
    || (executionType === 'workflow' && Boolean(workflowId));
  const canSave = Boolean(input.trim()) && executionReady;
  const messageSource = templateId || (customMessage !== undefined ? 'custom' : '');
  const autoNeedsDate = autoExecute && !dueDate;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">
          {isEditing ? t('editTodo') : t('addTodo')}
        </h2>
        <button type="button" onClick={onClose} aria-label={t('close')} className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <Field label={t('tdWhat')} htmlFor="td-title">
          <textarea
            id="td-title"
            ref={titleRef}
            rows={3}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={t('newTodoPlaceholder')}
            className="input-field min-h-[80px] resize-y"
          />
        </Field>

        <Field label={t('tdWhen')} hint={t('tdWhenHint')} htmlFor="td-due">
          <input id="td-due" type="datetime-local" step="1800" value={dueDate} onChange={(e) => onDueDateChange(e.target.value)} className="input-field dark:[color-scheme:dark]" />
        </Field>

        <Field label={t('tdWho')} hint={t('tdWhoHint')}>
          <ContactSelector contacts={contacts} value={selectedContactIds} onChange={onContactsChange} buttonLabel={t('selectContacts')} />
        </Field>

        <section className="rounded-xl border border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{t('tdAuto')}</span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('tdAutoHint')}</span>
            </span>
            <Switch checked={Boolean(autoExecute)} onChange={onAutoExecuteChange} ariaLabel={t('tdAuto')} size="sm" />
          </div>

          {autoExecute && (
            <div className="space-y-4 border-t border-gray-100 px-4 py-4 dark:border-gray-700">
              {autoNeedsDate && <p className="text-xs text-[#B42318] dark:text-red-400">{t('tdAutoNeedsDate')}</p>}
              <div className="flex gap-2" role="radiogroup" aria-label={t('tdAutoWhat')}>
                <Choice name="td-exec" value="message" checked={executionType === 'message'} onChange={() => onExecutionTypeChange('message')} title={t('tdAutoSend')} />
                <Choice name="td-exec" value="workflow" checked={executionType === 'workflow'} onChange={() => onExecutionTypeChange('workflow')} title={t('tdAutoRunFlow')} />
              </div>

              {executionType === 'message' && (
                <>
                  <Field label={t('tdMessage')} htmlFor="td-source">
                    <select
                      id="td-source"
                      value={messageSource}
                      onChange={(e) => {
                        if (e.target.value === 'custom') {
                          onTemplateIdChange('');
                          onCustomMessageChange(customMessage || '');
                        } else {
                          onTemplateIdChange(e.target.value);
                          onCustomMessageChange('');
                        }
                      }}
                      className="input-field"
                    >
                      <option value="custom">{t('tdWriteMessage')}</option>
                      {messageTemplates?.map((template) => (
                        <option key={template.id} value={template.id}>{template.name || template.content || template.id}</option>
                      ))}
                    </select>
                  </Field>
                  {!templateId && (
                    <textarea
                      aria-label={t('customMessage')}
                      rows={3}
                      value={customMessage || ''}
                      onChange={(e) => onCustomMessageChange(e.target.value)}
                      placeholder={t('enterCustomMessage')}
                      className="input-field min-h-[80px] resize-y"
                    />
                  )}
                </>
              )}

              {executionType === 'workflow' && (
                <Field label={t('tdFlow')} htmlFor="td-flow">
                  <select id="td-flow" value={workflowId || ''} onChange={(e) => onWorkflowIdChange(e.target.value)} className="input-field">
                    <option value="">{t('selectWorkflow')}</option>
                    {workflows?.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}
                  </select>
                </Field>
              )}
            </div>
          )}
        </section>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        <button type="button" onClick={onClose} className="h-10 rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
          {t('cancel')}
        </button>
        <button type="button" onClick={onSubmit} disabled={!canSave} className="btn-primary h-10 rounded-xl px-5 py-0 text-sm disabled:cursor-not-allowed disabled:opacity-50">
          {isEditing ? t('save') : t('addTodo')}
        </button>
      </div>
    </div>
  );
};

export default TodoEditor;
