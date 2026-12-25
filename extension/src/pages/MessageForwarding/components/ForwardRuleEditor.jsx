import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2, X } from 'lucide-react';
import ContactSelector from '../../../components/ContactSelector';
import { memberName, memberPhone } from '../../../utils/groupMembers';
import { MESSAGE_TYPES, emptyMatcher, isGroupChatId, ruleMatchers, ruleProblem, typeLabelKey } from '../utils/forwardRules';

const contactInfo = (contact) => contact?.contactInfo || contact || {};
export const contactName = (contact) => {
  const info = contactInfo(contact);
  return info.displayName || info.name || info.formattedName || info.pushname || info.notifyName || contact?.id || info.id || '';
};
const contactId = (contact) => contact?.id || contactInfo(contact).id || '';

const Field = ({ label, hint, htmlFor, children }) => (
  <div>
    {label && <label htmlFor={htmlFor} className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{label}</label>}
    {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    <div className={label || hint ? 'mt-2' : ''}>{children}</div>
  </div>
);

const ChipToggle = ({ on, onClick, children }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={`inline-flex h-8 items-center rounded-full border px-3 text-sm ${
      on
        ? 'border-wa-green bg-[#F3F0FF] text-[#4A2BC9] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
        : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700'
    }`}
  >
    {children}
  </button>
);

/** Pick a chat from contacts, or paste a raw chat ID. */
const ChatPicker = ({ id, label, hint, value, onChange, contacts, t }) => {
  const [picking, setPicking] = useState(false);
  const [typing, setTyping] = useState(false);
  const chosen = contacts.find((contact) => contact.id === value);
  const choose = (ids) => {
    const next = ids.find((item) => item !== value) || ids[ids.length - 1] || '';
    onChange(next);
    if (next) setPicking(false);
  };

  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <div className="flex items-center gap-2">
        <div id={id} className="flex h-10 min-w-0 flex-1 items-center rounded-xl border border-gray-200 px-3 text-sm dark:border-gray-600">
          {value ? (
            <span className="min-w-0 truncate text-[#16132B] dark:text-gray-100">
              {chosen ? contactName(chosen) : value}
              {chosen && contactPhone(chosen) ? <span className="text-gray-500 dark:text-gray-400"> · {contactPhone(chosen)}</span> : null}
            </span>
          ) : (
            <span className="text-gray-400">{t('fwNoChat')}</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setPicking((open) => !open)}
          aria-expanded={picking}
          className="h-10 whitespace-nowrap rounded-xl border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          {value ? t('fwChangeChat') : t('fwPickChat')}
        </button>
      </div>
      {picking && <ContactSelector inline contacts={contacts} value={value ? [value] : []} onChange={choose} className="mt-2" />}
      {typing ? (
        <input
          aria-label={t('fwChatIdLabel')}
          value={value || ''}
          onChange={(e) => onChange(e.target.value.trim())}
          placeholder="120363000000000000@g.us"
          className="input-field mt-2 font-mono text-sm"
        />
      ) : (
        <button type="button" onClick={() => setTyping(true)} className="mt-1.5 text-xs font-medium text-[#5B3BEA] hover:underline dark:text-[#B9A8FF]">
          {t('fwChatIdLabel')}
        </button>
      )}
    </Field>
  );
};

/** One set of conditions; all filled-in conditions inside it must match. */
const MatcherFields = ({ idPrefix, matcher, onChange, sourceIsGroup, participants, members, t, showBasics = true, showAdvanced = true }) => {
  const set = (patch) => onChange({ ...matcher, ...patch });
  const types = matcher.messageTypes || [];
  const toggleType = (type) => set({ messageTypes: types.includes(type) ? types.filter((item) => item !== type) : [...types, type] });
  const listId = `${idPrefix}-members`;

  return (
    <div className="space-y-4">
      {showBasics && (
        <>
          <Field label={t('fwContains')} htmlFor={`${idPrefix}-contains`}>
            <input id={`${idPrefix}-contains`} value={matcher.containsText || ''} onChange={(e) => set({ containsText: e.target.value })} placeholder={t('fwContainsPlaceholder')} className="input-field" />
          </Field>
          <Field label={t('fwTypes')} hint={t('fwTypesHint')}>
            <div className="flex flex-wrap gap-2">
              {MESSAGE_TYPES.map((type) => (
                <ChipToggle key={type} on={types.includes(type)} onClick={() => toggleType(type)}>{t(typeLabelKey(type))}</ChipToggle>
              ))}
            </div>
          </Field>
        </>
      )}
      {showAdvanced && (
        <>
          {sourceIsGroup && (
            <Field label={t('fwSender')} hint={members.hint} htmlFor={`${idPrefix}-sender`}>
              <input id={`${idPrefix}-sender`} list={listId} value={matcher.senderId || ''} onChange={(e) => set({ senderId: e.target.value })} placeholder={t('messageForwardingSenderPlaceholderGroup')} className="input-field font-mono text-sm" />
              <datalist id={listId}>
                {participants.map((p) => <option key={p.id} value={p.id} label={p.label} />)}
              </datalist>
              {members.retry && (
                <button type="button" onClick={members.retry} className="mt-2 rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-[#4A2BC9] hover:border-[#5B3BEA] dark:border-gray-600 dark:text-[#B9A8FF]">
                  {t('ctMembersRetry')}
                </button>
              )}
            </Field>
          )}
          <Field label={t('fwPattern')} hint={t('fwPatternHint')} htmlFor={`${idPrefix}-regex`}>
            <input id={`${idPrefix}-regex`} value={matcher.regexText || ''} onChange={(e) => set({ regexText: e.target.value })} placeholder="SN[A-Z]\d+" className="input-field font-mono text-sm" />
          </Field>
        </>
      )}
    </div>
  );
};

const ForwardRuleEditor = ({ mode, rule, contacts, groupMembers, onNeedMembers, canUpdate, saving, onSave, onDelete, onClose, t }) => {
  const [draft, setDraft] = useState(rule);
  const [problem, setProblem] = useState('');
  const matchers = ruleMatchers(draft);
  const hasAdvanced = Boolean(draft.caseSensitive || matchers.length > 1 || matchers[0].senderId?.trim() || matchers[0].regexText?.trim());
  const [advancedOpen, setAdvancedOpen] = useState(hasAdvanced);
  const nameRef = useRef(null);
  const sourceIsGroup = isGroupChatId(draft.sourceChatId);

  useEffect(() => {
    if (mode === 'create') nameRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  useEffect(() => {
    if (sourceIsGroup) onNeedMembers(draft.sourceChatId);
  }, [sourceIsGroup, draft.sourceChatId, onNeedMembers]);

  const change = (patch) => {
    setProblem('');
    setDraft((current) => ({ ...current, ...patch }));
  };
  const changeMatcher = (index, next) => change({ matchers: matchers.map((m, i) => (i === index ? next : m)) });
  const removeMatcher = (index) => {
    const next = matchers.filter((_, i) => i !== index);
    change({ matchers: next.length ? next : [emptyMatcher()] });
  };
  const changeSource = (value) => change({
    sourceChatId: value,
    // A sender filter only means something inside a group.
    matchers: isGroupChatId(value) ? matchers : matchers.map((m) => ({ ...m, senderId: '' })),
  });

  const membersState = groupMembers(draft.sourceChatId);
  const participants = useMemo(
    () => (membersState.list || [])
      .map((p) => ({ id: contactId(p), label: [...new Set([memberName(p), memberPhone(p)])].filter(Boolean).join(' · ') || t('ctNumberHidden') }))
      .filter((p) => p.id),
    [membersState.list, t],
  );
  const members = {
    retry: membersState.error ? () => onNeedMembers(draft.sourceChatId) : undefined,
    hint: membersState.loading
      ? t('messageForwardingLoadingGroupMembers')
      : membersState.error
        ? t('messageForwardingLoadGroupMembersFailed')
        : participants.length ? t('fwSenderHint') : t('messageForwardingNoGroupMembers'),
  };

  const save = () => {
    const issue = ruleProblem(draft);
    if (issue) {
      setProblem(t(issue));
      return;
    }
    onSave({ ...draft, name: draft.name?.trim() || t('messageForwardingDefaultRuleName') });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[#16132B] dark:text-gray-50">
          {mode === 'create' ? t('fwNewRule') : t('fwEditRule')}
        </h2>
        <button type="button" onClick={onClose} aria-label={t('close')} className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <fieldset disabled={!canUpdate || saving} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <Field label={t('fwName')} htmlFor="fw-name">
          <input id="fw-name" ref={nameRef} value={draft.name || ''} onChange={(e) => change({ name: e.target.value })} placeholder={t('messageForwardingDefaultRuleName')} className="input-field" />
        </Field>

        <section className="space-y-4">
          <ChatPicker id="fw-from" label={t('fwFrom')} hint={t('fwFromHint')} value={draft.sourceChatId} onChange={changeSource} contacts={contacts} t={t} />
          <ChatPicker id="fw-to" label={t('fwTo')} hint={t('fwToHint')} value={draft.targetChatId} onChange={(value) => change({ targetChatId: value })} contacts={contacts} t={t} />
        </section>

        <section className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#16132B] dark:text-gray-100">{t('fwWhich')}</h3>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t('fwWhichHint')}</p>
          </div>
          <MatcherFields idPrefix="fw-m0" matcher={matchers[0]} onChange={(next) => changeMatcher(0, next)} sourceIsGroup={sourceIsGroup} participants={participants} members={members} t={t} showAdvanced={false} />
        </section>

        <section className="rounded-xl border border-gray-200 dark:border-gray-700">
          <button type="button" onClick={() => setAdvancedOpen((open) => !open)} aria-expanded={advancedOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-[#16132B] dark:text-gray-100">{t('fwAdvanced')}</span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('fwAdvancedHint')}</span>
            </span>
            <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {advancedOpen && (
            <div className="space-y-5 border-t border-gray-100 px-4 py-4 dark:border-gray-700">
              <MatcherFields idPrefix="fw-m0a" matcher={matchers[0]} onChange={(next) => changeMatcher(0, next)} sourceIsGroup={sourceIsGroup} participants={participants} members={members} t={t} showBasics={false} />

              <label className="flex cursor-pointer items-center gap-2 text-sm text-[#16132B] dark:text-gray-100">
                <input type="checkbox" checked={Boolean(draft.caseSensitive)} onChange={(e) => change({ caseSensitive: e.target.checked })} className="accent-[#5B3BEA]" />
                {t('fwCaseSensitive')}
              </label>

              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-medium text-[#16132B] dark:text-gray-100">{t('fwAlsoWhen')}</h4>
                  <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t('fwAlsoWhenHint')}</p>
                </div>
                {matchers.slice(1).map((matcher, offset) => {
                  const index = offset + 1;
                  return (
                    <div key={index} className="space-y-4 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">{t('fwCondition', { n: index + 1 })}</span>
                        <button type="button" onClick={() => removeMatcher(index)} aria-label={t('fwRemoveCondition')} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20">
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      <MatcherFields idPrefix={`fw-m${index}`} matcher={matcher} onChange={(next) => changeMatcher(index, next)} sourceIsGroup={sourceIsGroup} participants={participants} members={members} t={t} />
                    </div>
                  );
                })}
                <button type="button" onClick={() => change({ matchers: [...matchers, emptyMatcher()] })} className="inline-flex h-9 items-center gap-2 rounded-xl border border-dashed border-gray-300 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('fwAddCondition')}
                </button>
              </div>
            </div>
          )}
        </section>

        {problem && <p role="alert" className="text-sm text-[#B42318] dark:text-red-400">{problem}</p>}
      </fieldset>

      <div className="flex items-center gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-700">
        {onDelete && canUpdate && (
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
            {saving ? t('messageForwardingSaving') : mode === 'create' ? t('lbAdd') : t('lbSave')}
          </button>
        )}
      </div>
    </div>
  );
};

export default ForwardRuleEditor;
