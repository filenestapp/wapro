import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, MessageSquare, Trash2, X } from 'lucide-react';
import { checkTimeRulesOverlap } from '../../KnowledgeBase/utils/timeUtils';

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const Field = ({ label, htmlFor, hint, children }) => (
  <div>
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
      {label}
    </label>
    {children}
    {hint && <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
  </div>
);

const Segmented = ({ label, value, options, onChange }) => (
  <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-700">
    {options.map(({ value: optionValue, label: optionLabel, Icon }) => {
      const on = value === optionValue;
      return (
        <button
          key={optionValue}
          type="button"
          role="radio"
          aria-checked={on}
          onClick={() => onChange(optionValue)}
          className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-sm transition-colors ${
            on
              ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-600 dark:text-gray-50'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
          }`}
        >
          {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
          {optionLabel}
        </button>
      );
    })}
  </div>
);

const TimeRuleFields = ({ draft, onChange, otherRules, t }) => {
  const toggleDay = (day) => {
    const days = draft.daysOfWeek || [];
    onChange({ daysOfWeek: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] });
  };
  const overlapping = draft.startTime && draft.endTime && draft.daysOfWeek?.length
    ? otherRules.filter((rule) => rule.enabled !== false && checkTimeRulesOverlap(draft, rule))
    : [];

  return (
    <>
      <div>
        <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('arDaysLabel')}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('arDaysLabel')}>
          {DAY_ORDER.map((day) => {
            const on = draft.daysOfWeek?.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() => toggleDay(day)}
                className={`h-9 min-w-[44px] rounded-lg border px-2 text-sm transition-colors ${
                  on
                    ? 'border-wa-green bg-wa-green/10 font-medium text-[#4A2BC9] dark:text-[#B9A8FF]'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700'
                }`}
              >
                {t(`arDay${day}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('arFrom')} htmlFor="ar-start">
          <input id="ar-start" type="time" value={draft.startTime || ''} onChange={(e) => onChange({ startTime: e.target.value })} className="input-field dark:[color-scheme:dark]" />
        </Field>
        <Field label={t('arTo')} htmlFor="ar-end">
          <input id="ar-end" type="time" value={draft.endTime || ''} onChange={(e) => onChange({ endTime: e.target.value })} className="input-field dark:[color-scheme:dark]" />
        </Field>
      </div>
      {draft.startTime && draft.endTime && draft.endTime < draft.startTime && (
        <p className="-mt-3 text-xs text-gray-500 dark:text-gray-400">{t('arOvernight')}</p>
      )}

      <Field label={t('arMessageWhenAiCant')} htmlFor="ar-message" hint={t('arTimeRuleHint')}>
        <textarea
          id="ar-message"
          rows={6}
          value={draft.message || ''}
          onChange={(e) => onChange({ message: e.target.value })}
          placeholder={t('arTimeMessagePlaceholder')}
          className="input-field resize-y leading-6"
        />
      </Field>

      {overlapping.length > 0 && (
        <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          {t('arOverlap', { names: overlapping.map((rule) => `${rule.startTime}–${rule.endTime}`).join(t('arListSeparator')) })}
        </p>
      )}
    </>
  );
};

const CallFields = ({ draft, onChange, t }) => (
  <>
    <div>
      <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('lbReplyWith')}</span>
      <Segmented
        label={t('lbReplyWith')}
        value={draft.source}
        onChange={(source) => onChange({ source })}
        options={[
          { value: 'knowledge', label: t('arAiAnswers'), Icon: Sparkles },
          { value: 'custom', label: t('arFixedText'), Icon: MessageSquare },
        ]}
      />
      {draft.source === 'knowledge' && (
        <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{t('arCallAiHint')}</p>
      )}
    </div>
    {draft.source === 'custom' && (
      <Field label={t('lbText')} htmlFor="ar-call-message">
        <textarea
          id="ar-call-message"
          rows={6}
          value={draft.customMessage || ''}
          onChange={(e) => onChange({ customMessage: e.target.value })}
          placeholder={t('arCallMessagePlaceholder')}
          className="input-field resize-y leading-6"
        />
      </Field>
    )}
  </>
);

/**
 * Side panel for one automation rule. `editing.kind` is 'time', 'call' or
 * 'fallback'; the draft is local until Save.
 */
const RuleEditor = ({ editing, timeRules, onSave, onDelete, onClose, canUpdate, t }) => {
  const [draft, setDraft] = useState(editing.draft);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const firstFieldRef = useRef(null);

  useEffect(() => {
    setDraft(editing.draft);
    setProblem('');
  }, [editing]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (editing.kind === 'fallback') firstFieldRef.current?.focus();
  }, [editing.kind]);

  const change = (patch) => {
    setProblem('');
    setDraft((current) => ({ ...current, ...patch }));
  };

  const validate = () => {
    if (editing.kind === 'time') {
      if (!draft.daysOfWeek?.length) return t('arNeedDays');
      if (!draft.startTime || !draft.endTime) return t('arNeedTimes');
      if (draft.startTime === draft.endTime) return t('arSameTimes');
      if (!draft.message?.trim()) return t('arNeedMessage');
    }
    if (editing.kind === 'call' && draft.source === 'custom' && !draft.customMessage?.trim()) {
      return t('arNeedMessage');
    }
    return '';
  };

  const save = async () => {
    const issue = validate();
    if (issue) {
      setProblem(issue);
      return;
    }
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  const titles = {
    time: editing.isNew ? t('arNewTimeRule') : t('arTimeRule'),
    call: t(editing.callKind === 'missed' ? 'arMissedCallRule' : 'arRejectedCallRule'),
    fallback: t('arFallbackTitle'),
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">{titles[editing.kind]}</h2>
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
        {editing.kind === 'time' && (
          <TimeRuleFields
            draft={draft}
            onChange={change}
            otherRules={timeRules.filter((rule) => rule.id !== draft.id)}
            t={t}
          />
        )}
        {editing.kind === 'call' && <CallFields draft={draft} onChange={change} t={t} />}
        {editing.kind === 'fallback' && (
          <Field label={t('arFallbackLabel')} htmlFor="ar-fallback" hint={t('arFallbackHint')}>
            <textarea
              id="ar-fallback"
              ref={firstFieldRef}
              rows={8}
              value={draft.message || ''}
              onChange={(e) => change({ message: e.target.value })}
              placeholder={t('arFallbackPlaceholder')}
              className="input-field resize-y leading-6"
            />
          </Field>
        )}
        {problem && (
          <p role="alert" className="text-sm text-[#B42318] dark:text-red-400">{problem}</p>
        )}
      </fieldset>

      <div className="flex items-center gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        {onDelete && canUpdate && (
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
        {canUpdate && (
          <button type="button" onClick={save} disabled={saving} className="btn-primary h-10 rounded-xl px-5 py-0 text-sm">
            {editing.isNew ? t('lbAdd') : t('lbSave')}
          </button>
        )}
      </div>
    </div>
  );
};

export default RuleEditor;
