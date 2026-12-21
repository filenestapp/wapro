import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, GitBranch, Trash2, X } from 'lucide-react';
import { AVAILABLE_ICONS, getIcon } from '../../../config/iconConfig';
import { TRIGGERS, applyTrigger, describeAudience, flowTrigger, isWaproPath } from '../utils/flowSentences';

const EMPTY_FILTERS = {
  birthdayFilter: '',
  birthdayDays: 7,
  cedFilter: '',
  cedDays: 30,
  selectedLabels: [],
  selectedTags: [],
  minAge: '',
  maxAge: '',
};

const Field = ({ label, hint, htmlFor, children }) => (
  <div>
    {label && (
      <label htmlFor={htmlFor} className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{label}</label>
    )}
    {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    <div className={label || hint ? 'mt-2' : ''}>{children}</div>
  </div>
);

const Section = ({ title, children }) => (
  <section className="space-y-4">
    {title && <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400">{title}</h3>}
    {children}
  </section>
);

const Choice = ({ name, value, checked, onChange, title, hint, disabled }) => (
  <label
    className={`flex cursor-pointer gap-3 rounded-xl border px-3 py-2.5 ${
      checked
        ? 'border-wa-green bg-[#F3F0FF] dark:border-[#7C63F7] dark:bg-[#7C63F7]/15'
        : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700/40'
    } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
  >
    <input type="radio" name={name} value={value} checked={checked} onChange={onChange} disabled={disabled} className="mt-1 accent-[#5B3BEA]" />
    <span className="min-w-0">
      <span className="block text-sm text-[#16132B] dark:text-gray-100">{title}</span>
      {hint && <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
    </span>
  </label>
);

const NumberInput = ({ value, onChange, min = 0, max, id, className = 'w-20' }) => (
  <input
    id={id}
    type="number"
    min={min}
    max={max}
    value={value ?? ''}
    onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
    className={`input-field ${className}`}
  />
);

const ChipToggle = ({ on, onClick, children }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm ${
      on
        ? 'border-wa-green bg-[#F3F0FF] text-[#4A2BC9] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
        : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700'
    }`}
  >
    {children}
  </button>
);

/** Who receives a "send a message" flow. */
const AudienceFields = ({ filters, onChange, labels, tags, t }) => {
  const f = { ...EMPTY_FILTERS, ...(filters || {}) };
  const set = (patch) => onChange({ ...f, ...patch });
  const toggle = (key, value) => {
    const list = f[key] || [];
    set({ [key]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value] });
  };
  const labelName = (id) => labels.find((label) => label.id === id)?.name || id;
  const everyone = describeAudience(f, t, labelName) === t('fpWhoEveryone');

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
      <p className={`text-sm ${everyone ? 'text-[#B42318] dark:text-red-300' : 'text-[#16132B] dark:text-gray-100'}`}>
        {everyone ? t('fpEveryoneWarning') : t('fpAudienceNow', { who: describeAudience(f, t, labelName) })}
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fpBirthday')} htmlFor="fp-birthday">
          <div className="flex items-center gap-2">
            <select id="fp-birthday" value={f.birthdayFilter} onChange={(e) => set({ birthdayFilter: e.target.value })} className="input-field">
              <option value="">{t('fpAny')}</option>
              <option value="today">{t('fpBirthdayOpt_today')}</option>
              <option value="week">{t('fpBirthdayOpt_week')}</option>
              <option value="month">{t('fpBirthdayOpt_month')}</option>
              <option value="custom">{t('fpBirthdayOpt_custom')}</option>
            </select>
            {f.birthdayFilter === 'custom' && <NumberInput min={1} value={f.birthdayDays} onChange={(v) => set({ birthdayDays: v })} />}
          </div>
        </Field>
        <Field label={t('fpContract')} htmlFor="fp-contract">
          <div className="flex items-center gap-2">
            <select id="fp-contract" value={f.cedFilter} onChange={(e) => set({ cedFilter: e.target.value })} className="input-field">
              <option value="">{t('fpAny')}</option>
              <option value="today">{t('fpContractOpt_today')}</option>
              <option value="week">{t('fpContractOpt_week')}</option>
              <option value="month">{t('fpContractOpt_month')}</option>
              <option value="custom">{t('fpContractOpt_custom')}</option>
            </select>
            {f.cedFilter === 'custom' && <NumberInput min={1} value={f.cedDays} onChange={(v) => set({ cedDays: v })} />}
          </div>
        </Field>
      </div>

      {(tags.length > 0 || labels.length > 0) && (
        <Field label={t('fpTags')} hint={t('fpTagsHint')}>
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <ChipToggle key={`tag-${tag}`} on={f.selectedTags.includes(tag)} onClick={() => toggle('selectedTags', tag)}>{tag}</ChipToggle>
            ))}
            {labels.map((label) => (
              <ChipToggle key={`label-${label.id}`} on={f.selectedLabels.includes(label.id)} onClick={() => toggle('selectedLabels', label.id)}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: label.labelColor || '#94a3b8' }} aria-hidden="true" />
                {label.name || label.id}
              </ChipToggle>
            ))}
          </div>
        </Field>
      )}

      <Field label={t('fpAge')}>
        <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <NumberInput value={f.minAge} onChange={(v) => set({ minAge: v })} />
          <span>{t('fpAgeTo')}</span>
          <NumberInput value={f.maxAge} onChange={(v) => set({ maxAge: v })} />
          <span>{t('fpAgeYears')}</span>
        </div>
      </Field>
    </div>
  );
};

/** Side panel for creating or editing one flow. */
const FlowEditor = ({
  mode,
  form,
  setForm,
  saving,
  canUpdate,
  locked = false,
  integrationsAllowed = false,
  credentialsAllowed = false,
  workflows,
  messageTemplates,
  labels,
  tags,
  credentials,
  onNewCredential,
  onOpenChart,
  onSave,
  onDelete,
  onClose,
  t,
}) => {
  const [problem, setProblem] = useState('');
  const [iconsOpen, setIconsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [trigger, setTrigger] = useState(() => flowTrigger(form));
  const triggerTouched = useRef(false);
  const nameRef = useRef(null);
  const isChart = form.actionType === 'workflowGraph';
  const Icon = getIcon(form.icon);

  useEffect(() => {
    if (mode === 'create') nameRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const change = (patch) => {
    setProblem('');
    setForm((current) => ({ ...current, ...patch }));
  };

  const chooseTrigger = (value) => {
    triggerTouched.current = true;
    setTrigger(value);
    setProblem('');
  };

  const changeSchedule = (patch) => change({ schedule: { ...(form.schedule || {}), ...patch } });

  const chooseType = (type) => {
    if (type === form.actionType) return;
    if (type === 'webhook' && !integrationsAllowed) return;
    change(type === 'message'
      ? { actionType: 'message', webhookUrl: '', credentialId: '', manualToken: '', method: 'POST', nextWorkflowId: '', contactFilters: form.contactFilters || { ...EMPTY_FILTERS } }
      : { actionType: 'webhook', messageTemplateId: '', customMessage: '', contactFilters: null });
  };

  const otherFlows = useMemo(
    () => workflows.filter((workflow) => !workflow.isDefault && workflow.id !== form.id),
    [workflows, form.id],
  );

  const validate = (draft) => {
    if (!draft.name?.trim()) return t('fpNeedName');
    if (draft.actionType === 'webhook' && !integrationsAllowed) return t('fpIntegrationLocked');
    if (draft.actionType === 'webhook' && !credentialsAllowed && (draft.credentialId || draft.manualToken)) return t('fpIntegrationLocked');
    if (draft.actionType === 'webhook' && !draft.webhookUrl?.trim()) return t('fpNeedAddress');
    if (draft.actionType === 'message' && !draft.messageTemplateId && !draft.customMessage?.trim()) return t('fpNeedMessage');
    if (trigger === 'schedule') {
      const s = draft.schedule || {};
      if (!((s.intervalDays || 0) * 1440 + (s.intervalHours || 0) * 60 + (s.intervalMinutes || 0))) return t('fpNeedInterval');
    }
    return '';
  };

  const save = () => {
    const draft = triggerTouched.current ? applyTrigger(form, trigger) : form;
    const issue = validate(draft);
    if (issue) {
      setProblem(issue);
      return;
    }
    onSave(draft);
  };

  const s = form.schedule || {};
  const waproPath = isWaproPath(form.webhookUrl);
  const missingKey = Boolean(form.credentialId) && !credentials.some((credential) => credential.id === form.credentialId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">
          {mode === 'create' ? t('fpNewFlow') : t('fpEditFlow')}
        </h2>
        <button type="button" onClick={onClose} aria-label={t('close')} className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <fieldset disabled={!canUpdate} className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5">
        {locked && (
          <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200">
            {t('fpIntegrationLocked')}
          </p>
        )}
        <Section>
          <div>
          <label htmlFor="fp-name" className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{t('fpName')}</label>
          <div className="mt-2 flex items-center gap-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setIconsOpen((open) => !open)}
                aria-label={t('fpIcon')}
                aria-expanded={iconsOpen}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-[#5B3BEA] hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-[#B9A8FF]"
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </button>
              {iconsOpen && (
                <div className="absolute left-0 top-12 z-10 grid w-64 grid-cols-6 gap-1 rounded-2xl border border-gray-100 bg-white p-2 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                  {AVAILABLE_ICONS.map(({ name, component: IconOption }) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        change({ icon: name });
                        setIconsOpen(false);
                      }}
                      aria-label={name}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg ${form.icon === name ? 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]' : 'text-gray-500 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'}`}
                    >
                      <IconOption className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <input id="fp-name" ref={nameRef} value={form.name || ''} onChange={(e) => change({ name: e.target.value })} placeholder={t('fpNamePlaceholder')} className="input-field min-w-0 flex-1" />
          </div>
          </div>
          <Field label={t('fpDescription')} hint={t('fpDescriptionHint')} htmlFor="fp-desc">
            <input id="fp-desc" value={form.description || ''} onChange={(e) => change({ description: e.target.value })} className="input-field" />
          </Field>
        </Section>

        <Section title={t('fpSecWhat')}>
          {isChart ? (
            <div className="rounded-xl border border-gray-200 p-4 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300">
              <p>{t('fpChartNote')}</p>
              <button type="button" onClick={onOpenChart} className="mt-3 inline-flex h-9 items-center gap-2 rounded-xl border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                <GitBranch className="h-4 w-4" aria-hidden="true" />
                {t('fpOpenChart')}
              </button>
            </div>
          ) : (
            <>
              {(integrationsAllowed || form.actionType !== 'message') && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Choice name="fp-type" value="webhook" checked={form.actionType !== 'message'} onChange={() => chooseType('webhook')} disabled={!integrationsAllowed} title={t('fpTypeWebhook')} hint={t('fpTypeWebhookHint')} />
                  <Choice name="fp-type" value="message" checked={form.actionType === 'message'} onChange={() => chooseType('message')} title={t('fpTypeMessage')} hint={t('fpTypeMessageHint')} />
                </div>
              )}

              {form.actionType !== 'message' ? (
                <>
                  <Field label={t('fpAddress')} hint={t('fpAddressHint')} htmlFor="fp-url">
                    <input id="fp-url" type="text" inputMode="url" spellCheck={false} value={form.webhookUrl || ''} onChange={(e) => change({ webhookUrl: e.target.value })} placeholder="https://" className="input-field" />
                  </Field>
                  <Field label={t('fpContext')} htmlFor="fp-context">
                    <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                      <NumberInput id="fp-context" max={100} value={form.contextCount} onChange={(v) => change({ contextCount: v })} />
                      <span>{t('fpContextUnit')}</span>
                    </div>
                  </Field>
                  <Field label={t('fpNext')} hint={t('fpNextHint')} htmlFor="fp-next">
                    <select id="fp-next" value={form.nextWorkflowId || ''} onChange={(e) => change({ nextWorkflowId: e.target.value })} className="input-field">
                      <option value="">{t('fpNoNext')}</option>
                      {otherFlows.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}
                    </select>
                  </Field>
                </>
              ) : (
                <>
                  <Field label={t('fpMessage')} htmlFor="fp-template">
                    <select
                      id="fp-template"
                      value={form.messageTemplateId || ''}
                      onChange={(e) => change({ messageTemplateId: e.target.value, customMessage: e.target.value ? '' : form.customMessage })}
                      className="input-field"
                    >
                      <option value="">{t('fpOwnText')}</option>
                      {messageTemplates.map((template) => (
                        <option key={template.id} value={template.id}>{template.template || template.name || template.id}</option>
                      ))}
                    </select>
                  </Field>
                  {!form.messageTemplateId && (
                    <textarea
                      aria-label={t('fpOwnText')}
                      rows={4}
                      value={form.customMessage || ''}
                      onChange={(e) => change({ customMessage: e.target.value })}
                      placeholder={t('fpOwnTextPlaceholder')}
                      className="input-field resize-y leading-6"
                    />
                  )}
                  <Field label={t('fpWho')}>
                    <AudienceFields filters={form.contactFilters} onChange={(filters) => change({ contactFilters: filters })} labels={labels} tags={tags} t={t} />
                  </Field>
                </>
              )}
            </>
          )}
        </Section>

        <Section title={t('fpSecWhen')}>
          <div className="space-y-2" role="radiogroup" aria-label={t('fpSecWhen')}>
            {TRIGGERS.map((value) => (
              <Choice
                key={value}
                name="fp-trigger"
                value={value}
                checked={trigger === value}
                onChange={() => chooseTrigger(value)}
                title={t(`fpTrigger_${value}`)}
                hint={t(`fpTriggerHint_${value}`)}
              />
            ))}
          </div>
          {trigger === 'schedule' && (
            <div className="space-y-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
              <Field label={t('fpEvery')}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                  <NumberInput value={s.intervalDays || 0} onChange={(v) => changeSchedule({ intervalDays: Number(v) || 0 })} />
                  <span>{t('fpDaysUnit')}</span>
                  <NumberInput max={23} value={s.intervalHours || 0} onChange={(v) => changeSchedule({ intervalHours: Number(v) || 0 })} />
                  <span>{t('fpHoursUnit')}</span>
                  <NumberInput max={59} value={s.intervalMinutes || 0} onChange={(v) => changeSchedule({ intervalMinutes: Number(v) || 0 })} />
                  <span>{t('fpMinutesUnit')}</span>
                </div>
              </Field>
              <Field label={t('fpStartAt')} hint={t('fpStartAtHint')} htmlFor="fp-start">
                <input id="fp-start" type="time" value={s.startTime || ''} onChange={(e) => changeSchedule({ startTime: e.target.value })} className="input-field w-36 dark:[color-scheme:dark]" />
              </Field>
            </div>
          )}
        </Section>

        {!isChart && form.actionType !== 'message' && integrationsAllowed && (
          <section className="rounded-xl border border-gray-200 dark:border-gray-700">
            <button
              type="button"
              onClick={() => setAdvancedOpen((open) => !open)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{t('fpAdvanced')}</span>
                <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('fpAdvancedHint')}</span>
              </span>
              <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {advancedOpen && (
              <div className="space-y-4 border-t border-gray-100 px-4 py-4 dark:border-gray-700">
                {waproPath ? (
                  <p className="text-sm text-gray-600 dark:text-gray-300">{t('fpWaproSignIn')}</p>
                ) : credentialsAllowed && (
                <>
                <Field label={t('fpSignIn')} hint={t('fpSignInHint')} htmlFor="fp-cred">
                  <div className="flex gap-2">
                    <select id="fp-cred" value={form.credentialId || ''} onChange={(e) => change({ credentialId: e.target.value })} className="input-field">
                      <option value="">{t('fpNoSavedKey')}</option>
                      {missingKey && <option value={form.credentialId}>{t('fpMissingKey')}</option>}
                      {credentials.map((credential) => <option key={credential.id} value={credential.id}>{credential.name}</option>)}
                    </select>
                    {onNewCredential && (
                      <button type="button" onClick={onNewCredential} className="h-10 whitespace-nowrap rounded-xl border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                        {t('fpNewKey')}
                      </button>
                    )}
                  </div>
                </Field>
                {!form.credentialId && (
                  <Field label={t('fpToken')} hint={t('fpTokenHint')} htmlFor="fp-token">
                    <input id="fp-token" type="password" autoComplete="off" value={form.manualToken || ''} onChange={(e) => change({ manualToken: e.target.value })} className="input-field" />
                  </Field>
                )}
                {missingKey && <p className="text-xs text-[#B42318] dark:text-red-400">{t('fpMissingKeyHint')}</p>}
                </>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('fpMethod')} htmlFor="fp-method">
                    <select id="fp-method" value={form.method || 'POST'} onChange={(e) => change({ method: e.target.value })} className="input-field">
                      {['POST', 'GET', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </Field>
                  <Field label={t('fpPriority')} htmlFor="fp-priority">
                    <NumberInput id="fp-priority" value={form.priority ?? 0} onChange={(v) => change({ priority: Number(v) || 0 })} className="w-full" />
                  </Field>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('fpPriorityHint')}</p>
              </div>
            )}
          </section>
        )}

        {problem && <p role="alert" className="text-sm text-[#B42318] dark:text-red-400">{problem}</p>}
      </fieldset>

      <div className="flex items-center gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        {onDelete && (canUpdate || locked) && (
          <button type="button" onClick={onDelete} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t('lbDelete')}
          </button>
        )}
        <div className="flex-1" />
        <button type="button" onClick={onClose} className="h-10 rounded-xl border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
          {t('cancel')}
        </button>
        {canUpdate && (
          <button type="button" onClick={save} disabled={saving} className="btn-primary h-10 rounded-xl px-5 py-0 text-sm">
            {mode === 'create' ? t('lbAdd') : t('lbSave')}
          </button>
        )}
      </div>
    </div>
  );
};

export default FlowEditor;
