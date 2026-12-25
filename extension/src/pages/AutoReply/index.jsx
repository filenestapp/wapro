import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock, Forward, Loader, PhoneMissed, PhoneOff, Plus, Sparkles, Workflow } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import Switch from '../../components/ui/Switch';
import RuleRow from './components/RuleRow';
import RuleEditor from './components/RuleEditor';
import { useAutomationRules } from './hooks/useAutomationRules';
import {
  callRuleSentence,
  forwardRuleSentence,
  quote,
  scheduledFlowSentence,
  timeRuleSentence,
} from './utils/ruleSentences';
import { formatDateTime } from '../../utils/localFormat';

const NEW_TIME_RULE = { daysOfWeek: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '09:00', message: '', enabled: true };

const formatNextRun = (schedule) => {
  if (!schedule?.nextRunAt) return '';
  const date = new Date(schedule.nextRunAt);
  return Number.isNaN(date.getTime())
    ? ''
    : formatDateTime(date, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const AutoReply = ({ onPageChange }) => {
  const { t } = useTranslation();
  const { showToast, showConfirm } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canUpdate = hasOperation('knowledge-base:update');
  const canUpdateForwarding = hasOperation('message-forwarding:update');
  const rules = useAutomationRules();
  const [editing, setEditing] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shownCalls, setShownCalls] = useState(() => new Set());
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (!menuRef.current?.contains(e.target)) setMenuOpen(false);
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

  const failed = useCallback(() => showToast({ type: 'error', message: t('failedToSaveSettings') }), [showToast, t]);
  const run = useCallback(async (action, successKey) => {
    try {
      await action();
      if (successKey) showToast({ type: 'success', message: t(successKey) });
      return true;
    } catch (_error) {
      failed();
      return false;
    }
  }, [failed, showToast, t]);

  const closeEditor = useCallback(() => setEditing(null), []);

  // A call rule stays listed once it is on or has its own text, and for the
  // rest of the visit after it was opened, so switching it off doesn't hide it.
  const visibleCalls = ['missed', 'rejected'].filter((kind) => {
    const setting = rules.callSettings[kind];
    return setting.enabled || setting.customMessage?.trim() || shownCalls.has(kind);
  });

  const keepCallListed = (kind) => setShownCalls((current) => new Set(current).add(kind));

  const openCall = (kind) => {
    setEditing({ kind: 'call', callKind: kind, draft: { ...rules.callSettings[kind], enabled: true } });
  };

  const addMenu = [
    { key: 'time', Icon: Clock, label: t('arAddTime'), onSelect: () => setEditing({ kind: 'time', isNew: true, draft: { ...NEW_TIME_RULE } }), show: canUpdate },
    { key: 'missed', Icon: PhoneMissed, label: t('arAddMissed'), onSelect: () => openCall('missed'), show: canUpdate && !visibleCalls.includes('missed') },
    { key: 'rejected', Icon: PhoneOff, label: t('arAddRejected'), onSelect: () => openCall('rejected'), show: canUpdate && !visibleCalls.includes('rejected') },
    { key: 'forward', Icon: Forward, label: t('arAddForward'), onSelect: () => onPageChange?.('message-forwarding'), show: true },
    { key: 'flow', Icon: Workflow, label: t('arAddFlow'), onSelect: () => onPageChange?.('workflow'), show: true },
  ].filter((item) => item.show);

  const saveEditor = async (draft) => {
    if (editing.kind === 'fallback') {
      if (await run(() => rules.saveFallbackMessage(draft.message.trim()), 'arSaved')) closeEditor();
      return;
    }
    if (editing.kind === 'call') {
      const patch = { enabled: true, source: draft.source, customMessage: draft.customMessage?.trim() || '' };
      if (await run(() => rules.saveCallSetting(editing.callKind, patch), 'arSaved')) {
        keepCallListed(editing.callKind);
        closeEditor();
      }
      return;
    }
    const name = draft.name?.trim() || `${draft.startTime}–${draft.endTime}`;
    if (await run(() => rules.saveTimeRule({ ...draft, name }), editing.isNew ? 'arAdded' : 'arSaved')) closeEditor();
  };

  const deleteFromEditor = () => {
    if (editing?.kind === 'time' && !editing.isNew) {
      showConfirm({
        title: t('deleteTimeRule'),
        message: t('confirmDeleteTimeRule'),
        type: 'danger',
        onConfirm: async () => {
          if (await run(() => rules.deleteTimeRule(editing.draft.id), 'timeRuleDeleted')) closeEditor();
        },
      });
    }
  };

  const timeRows = useMemo(
    () => [...rules.timeRules].sort((a, b) => String(a.startTime).localeCompare(String(b.startTime))),
    [rules.timeRules],
  );
  const ruleCount = timeRows.length + visibleCalls.length + rules.forwardRules.length + rules.scheduledFlows.length;

  if (rules.loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#FAF9FF] dark:bg-gray-900">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
          <header className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('arTitle')}</h1>
              <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('arSubtitle')}</p>
            </div>
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="btn-primary inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-0 text-sm"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('arNewRule')}
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 z-40 mt-2 w-64 rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                  {addMenu.map(({ key, Icon, label, onSelect }) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSelect();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700"
                    >
                      <Icon className="h-4 w-4 flex-none text-gray-500" aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </header>

          {rules.error && (
            <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-[#B42318] dark:bg-red-900/20 dark:text-red-300">
              {t('arLoadFailed')}{' '}
              <button type="button" onClick={rules.reload} className="font-medium underline">{t('retry')}</button>
            </p>
          )}

          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div className="flex items-center gap-4 px-5 py-4">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                <Sparkles className="h-5 w-5 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="ar-ai-title" className="text-sm font-medium text-[#16132B] dark:text-gray-50">{t('arAiTitle')}</h2>
                <p className="mt-0.5 text-xs leading-5 text-gray-500 dark:text-gray-400">{t('arAiBody')}</p>
              </div>
              <Switch
                checked={rules.autoReplyEnabled}
                disabled={!canUpdate}
                ariaLabel={t('arAiTitle')}
                onChange={(next) => run(() => rules.setAutoReplyEnabled(next))}
              />
            </div>
            <button
              type="button"
              onClick={() => setEditing({ kind: 'fallback', draft: { message: rules.fallbackMessage } })}
              className="flex w-full items-center gap-2 border-t border-gray-100 px-5 py-3 text-left text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700/50"
            >
              <span className="flex-none text-gray-500 dark:text-gray-400">{t('arFallbackLead')}</span>
              <span className={`min-w-0 flex-1 truncate ${rules.fallbackMessage.trim() ? 'text-[#16132B] dark:text-gray-100' : 'text-gray-400'}`}>
                {rules.fallbackMessage.trim() ? quote(rules.fallbackMessage, t, 80) : t('arFallbackNone')}
              </span>
              <span className="flex-none text-xs font-medium text-[#5B3BEA] dark:text-[#B9A8FF]">{t('arChange')}</span>
            </button>
          </section>

          {ruleCount === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-300 px-6 py-10 text-center dark:border-gray-600">
              <p className="text-sm font-medium text-[#16132B] dark:text-gray-100">{t('arEmptyTitle')}</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{t('arEmptyBody')}</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5" aria-label={t('arRulesLabel')}>
              {timeRows.map((rule) => {
                const sentence = timeRuleSentence(rule, t);
                const on = rule.enabled !== false;
                return (
                  <RuleRow
                    key={rule.id}
                    {...sentence}
                    enabled={on}
                    canToggle={canUpdate}
                    toggleLabel={t('arToggle', { rule: `${sentence.when}` })}
                    onToggle={(next) => run(() => rules.setTimeRuleEnabled(rule.id, next))}
                    onOpen={() => setEditing({ kind: 'time', draft: { ...rule } })}
                    note={!on ? t('arPaused') : (!rules.autoReplyEnabled ? t('arNeedsAi') : '')}
                    noteTone={on && !rules.autoReplyEnabled ? 'warn' : 'muted'}
                    t={t}
                  />
                );
              })}
              {visibleCalls.map((kind) => {
                const setting = rules.callSettings[kind];
                const sentence = callRuleSentence(kind, setting, t);
                return (
                  <RuleRow
                    key={kind}
                    {...sentence}
                    enabled={setting.enabled}
                    canToggle={canUpdate}
                    toggleLabel={t('arToggle', { rule: sentence.when })}
                    onToggle={(next) => {
                      keepCallListed(kind);
                      run(() => rules.saveCallSetting(kind, { enabled: next }));
                    }}
                    onOpen={() => openCall(kind)}
                    note={setting.enabled ? '' : t('arPaused')}
                    t={t}
                  />
                );
              })}
              {rules.forwardRules.map((rule) => {
                const sentence = forwardRuleSentence(rule, rules.nameOfChat, t);
                return (
                  <RuleRow
                    key={rule.id}
                    {...sentence}
                    enabled={rule.enabled !== false}
                    canToggle={canUpdateForwarding}
                    toggleLabel={t('arToggle', { rule: sentence.when })}
                    onToggle={(next) => run(() => rules.setForwardRuleEnabled(rule.id, next))}
                    onOpen={() => onPageChange?.('message-forwarding')}
                    linkLabel={t('arEditInForwarding')}
                    t={t}
                  />
                );
              })}
              {rules.scheduledFlows.map(({ workflow, schedule }) => {
                const next = formatNextRun(schedule);
                return (
                  <RuleRow
                    key={workflow.id}
                    {...scheduledFlowSentence(workflow, schedule, t)}
                    enabled
                    onOpen={() => onPageChange?.('workflow')}
                    linkLabel={next ? t('arNextRun', { time: next }) : t('arEditInFlows')}
                    t={t}
                  />
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {editing && (
        <>
          <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={closeEditor} aria-hidden="true" />
          <aside
            aria-label={t('arEditorLabel')}
            className="absolute inset-y-0 right-0 z-30 flex w-[420px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          >
            <RuleEditor
              editing={editing}
              timeRules={rules.timeRules}
              canUpdate={canUpdate}
              onSave={saveEditor}
              onDelete={editing.kind === 'time' && !editing.isNew ? deleteFromEditor : null}
              onClose={closeEditor}
              t={t}
            />
          </aside>
        </>
      )}
    </div>
  );
};

export default AutoReply;
