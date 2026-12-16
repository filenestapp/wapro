import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const Field = ({ id, label, hint, children }) => (
  <div>
    <label htmlFor={id} className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{label}</label>
    {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    <div className="mt-2">{children}</div>
  </div>
);

/** Side panel for what the AI assistant should know about the business. */
const BusinessEditor = ({ info, canUpdate, onSave, onClose, t }) => {
  const [draft, setDraft] = useState(info);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const firstRef = useRef(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const change = (field, value) => {
    setProblem('');
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const save = async () => {
    if (!draft.role.trim() || !draft.workContent.trim()) {
      setProblem(t('spBusinessNeeded'));
      return;
    }
    setSaving(true);
    try {
      await onSave({
        role: draft.role.trim(),
        workContent: draft.workContent.trim(),
        additionalInfo: draft.additionalInfo.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">{t('spBusinessTitle')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <fieldset disabled={!canUpdate} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">{t('spBusinessIntro')}</p>
        <Field id="sp-role" label={t('spRoleLabel')} hint={t('spRoleHint')}>
          <input
            id="sp-role"
            ref={firstRef}
            value={draft.role}
            maxLength={200}
            onChange={(e) => change('role', e.target.value)}
            placeholder={t('spRolePlaceholder')}
            className="input-field"
          />
        </Field>
        <Field id="sp-work" label={t('spWorkLabel')} hint={t('spWorkHint')}>
          <textarea
            id="sp-work"
            rows={4}
            value={draft.workContent}
            onChange={(e) => change('workContent', e.target.value)}
            placeholder={t('spWorkPlaceholder')}
            className="input-field resize-y leading-6"
          />
        </Field>
        <Field id="sp-extra" label={t('spExtraLabel')} hint={t('spExtraHint')}>
          <textarea
            id="sp-extra"
            rows={4}
            value={draft.additionalInfo}
            onChange={(e) => change('additionalInfo', e.target.value)}
            placeholder={t('spExtraPlaceholder')}
            className="input-field resize-y leading-6"
          />
        </Field>
        {problem && <p role="alert" className="text-sm text-[#B42318] dark:text-red-400">{problem}</p>}
      </fieldset>

      <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        <button
          type="button"
          onClick={onClose}
          className="h-10 rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          {t('cancel')}
        </button>
        {canUpdate && (
          <button type="button" onClick={save} disabled={saving} className="btn-primary h-10 rounded-xl px-5 py-0 text-sm">
            {t('lbSave')}
          </button>
        )}
      </div>
    </div>
  );
};

export default BusinessEditor;
