import React, { useEffect, useRef } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { INPUT_NAMES, inputLabel } from '../../../components/integrations/actionInputs';
import { row } from '../utils/connectionForm';

export const secondaryButton = 'inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-xl border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700';
export const hintText = 'text-xs text-gray-500 dark:text-gray-400';
export const problemText = 'text-sm text-[#B42318] dark:text-red-400';

/** Tells the page, through the ref `unsaved`, whether the form differs from how it was opened. */
export const useUnsaved = (form, unsaved) => {
  const opened = useRef(form);
  useEffect(() => {
    unsaved.current = JSON.stringify(form) !== JSON.stringify(opened.current);
  }, [form, unsaved]);
  useEffect(() => () => { unsaved.current = false; }, [unsaved]);
};

export const Field = ({ label, hint, htmlFor, children }) => (
  <div>
    <label htmlFor={htmlFor} className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{label}</label>
    {hint && <p className={`mt-0.5 ${hintText}`}>{hint}</p>}
    <div className="mt-2">{children}</div>
  </div>
);

export const Section = ({ title, hint, children }) => (
  <section className="space-y-3">
    <div>
      <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400">{title}</h3>
      {hint && <p className={`mt-0.5 ${hintText}`}>{hint}</p>}
    </div>
    {children}
  </section>
);

/** Pill switch for one of a few options. */
export const Segmented = ({ label, options, value, onChange }) => (
  <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900">
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        role="radio"
        aria-checked={value === option.value}
        onClick={() => onChange(option.value)}
        className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm ${
          value === option.value
            ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
            : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
);

/** Adds one of the values WA Pro knows about a chat to a text. */
export const InsertValue = ({ names = INPUT_NAMES, onInsert, label, t }) => (
  <select value="" aria-label={label} onChange={(event) => onInsert(`{{${event.target.value}}}`)} className="input-field w-full text-sm">
    <option value="">{t('cnInsertValue')}</option>
    {names.map((name) => <option key={name} value={name}>{inputLabel(name, t)}</option>)}
  </select>
);

/** A list of names with values. With `inputs`, values from the chat can be put in. */
export const Rows = ({ label, rows, onChange, namePlaceholder, valuePlaceholder, addLabel, inputs, t }) => {
  const change = (id, patch) => onChange(rows.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  return (
    <div className="space-y-2" role="group" aria-label={label}>
      {rows.map((item) => (
        <div key={item.id} className="rounded-xl border border-gray-200 p-2 dark:border-gray-700">
          <div className="flex items-center gap-2">
            <input aria-label={namePlaceholder} placeholder={namePlaceholder} value={item.name} spellCheck={false} onChange={(event) => change(item.id, { name: event.target.value })} className="input-field min-w-0 flex-1 text-sm" />
            <input aria-label={valuePlaceholder} placeholder={valuePlaceholder} value={item.value} spellCheck={false} onChange={(event) => change(item.id, { value: event.target.value })} className="input-field min-w-0 flex-[1.4] text-sm" />
            <button type="button" aria-label={t('cnRemoveRow')} onClick={() => onChange(rows.filter(({ id }) => id !== item.id))} className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-[#B42318] dark:hover:bg-gray-700">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {inputs && (
            <div className="mt-2">
              {/* A list of messages has no text form, so it is always the whole value. */}
              <InsertValue names={inputs} label={t('cnInsertValue')} t={t} onInsert={(text) => change(item.id, { value: text === '{{chat.messages}}' || item.value === '{{chat.messages}}' ? text : `${item.value}${text}` })} />
            </div>
          )}
        </div>
      ))}
      <button type="button" onClick={() => onChange([...rows, row()])} className={secondaryButton}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        {addLabel}
      </button>
    </div>
  );
};

/** Right-side panel with a title, a scrolling body and a footer. Closes on Esc. */
export const Drawer = ({ title, onClose, footer, children, t }) => {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={onClose} aria-hidden="true" />
      <aside aria-label={title} className="absolute inset-y-0 right-0 z-30 flex w-[480px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800">
        <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('close')} className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="space-y-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">{footer}</div>}
      </aside>
    </>
  );
};

/** Delete on the left, Cancel and Save on the right. */
export const DrawerButtons = ({ saving, isNew, onSave, onDelete, onClose, t }) => (
  <div className="flex items-center gap-2">
    {onDelete && (
      <button type="button" onClick={onDelete} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        {t('lbDelete')}
      </button>
    )}
    <div className="flex-1" />
    <button type="button" onClick={onClose} className="h-10 rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
      {t('cancel')}
    </button>
    <button type="button" onClick={onSave} disabled={saving} className="btn-primary h-10 rounded-xl px-5 py-0 text-sm disabled:opacity-60">
      {isNew ? t('lbAdd') : t('lbSave')}
    </button>
  </div>
);
