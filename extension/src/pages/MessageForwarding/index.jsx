import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, Forward, Loader, Plus } from 'lucide-react';
import { useNotification } from '../../contexts/NotificationContext';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { useTranslation } from '../../hooks/useTranslation';
import { contactService } from '../../services/contactService';
import whatsappService from '../../services/whatsapp';
import Switch from '../../components/ui/Switch';
import Confirm from '../../components/ui/Confirm';
import { loadMessageForwardRules, saveMessageForwardRules } from '../../services/messageForwardingRules';
import ForwardRuleEditor, { contactName } from './components/ForwardRuleEditor';
import { describeMatch, isGroupChatId, newRule } from './utils/forwardRules';
import { errorText } from '../../utils/failureText';

const memberRank = (member) => (member?.isSuperAdmin ? 3 : member?.isAdmin ? 2 : 1);

const MessageForwarding = () => {
  const { showAlert } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const { t } = useTranslation();
  const canUpdate = hasOperation('message-forwarding:update');

  const [rules, setRules] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [members, setMembers] = useState({}); // chatId -> { list, loading, error }
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState(null); // { mode, rule }
  const [confirm, setConfirm] = useState({ isOpen: false });

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [loadedRules, loadedContacts] = await Promise.all([
          loadMessageForwardRules(),
          contactService.list().catch(() => []),
        ]);
        if (mounted) {
          setRules(loadedRules);
          setContacts(loadedContacts || []);
        }
      } catch (err) {
        showAlert({ title: t('messageForwardingLoadFailed'), message: errorText(err, t, t('messageForwardingLoadFailedMessage')), type: 'error' });
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAlert]);

  // Group members are loaded on demand, once per group, when a rule editor needs them.
  const loadMembers = useCallback(async (chatId) => {
    setMembers((previous) => ({ ...previous, [chatId]: { list: [], loading: true, error: null } }));
    try {
      const participants = await whatsappService.request('GET_GROUP_PARTICIPANTS', { groupId: chatId });
      const sorted = [...(participants || [])].sort((a, b) =>
        memberRank(b) - memberRank(a) || contactName(a).toLowerCase().localeCompare(contactName(b).toLowerCase()));
      setMembers((previous) => ({ ...previous, [chatId]: { list: sorted, loading: false, error: null } }));
    } catch (err) {
      setMembers((previous) => ({ ...previous, [chatId]: { list: [], loading: false, error: err?.message || 'failed' } }));
    }
  }, []);

  const groupMembers = useCallback((chatId) => members[chatId] || { list: [], loading: false, error: null }, [members]);

  const requestedGroups = useRef(new Set());
  const ensureMembers = useCallback((chatId) => {
    if (!isGroupChatId(chatId) || requestedGroups.current.has(chatId)) return;
    requestedGroups.current.add(chatId);
    loadMembers(chatId);
  }, [loadMembers]);

  const chatLabel = useCallback((chatId) => {
    if (!chatId) return t('fwNotSet');
    const contact = contacts.find((item) => item.id === chatId);
    return contact ? contactName(contact) : chatId;
  }, [contacts, t]);

  const persist = async (nextRules, successMessage) => {
    setSaving(true);
    try {
      await saveMessageForwardRules(nextRules);
      setRules(await loadMessageForwardRules());
      if (successMessage) showAlert({ title: t('messageForwardingSaved'), message: successMessage, type: 'success' });
      return true;
    } catch (err) {
      showAlert({ title: t('messageForwardingSaveFailed'), message: errorText(err, t, t('messageForwardingSaveFailedMessage')), type: 'error' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openNew = () => setEditor({ mode: 'create', rule: newRule(t('messageForwardingDefaultRuleName')) });
  const openEdit = (rule) => setEditor({ mode: 'edit', rule });
  const closeEditor = useCallback(() => setEditor(null), []);

  const saveRule = async (draft) => {
    if (!canUpdate) return;
    const exists = rules.some((rule) => rule.id === draft.id);
    const next = exists ? rules.map((rule) => (rule.id === draft.id ? draft : rule)) : [draft, ...rules];
    if (await persist(next, t('messageForwardingSavedMessage'))) setEditor(null);
  };

  const toggleRule = (rule, enabled) => {
    if (!canUpdate) return;
    persist(rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item)));
  };

  const askDelete = (rule) => {
    if (!canUpdate) return;
    setConfirm({
      isOpen: true,
      title: t('fwDeleteTitle', { name: rule.name || t('messageForwardingDefaultRuleName') }),
      message: t('fwDeleteBody'),
      onConfirm: async () => {
        setConfirm({ isOpen: false });
        if (await persist(rules.filter((item) => item.id !== rule.id))) {
          setEditor((current) => (current?.rule?.id === rule.id ? null : current));
        }
      },
    });
  };

  const rows = useMemo(() => rules.map((rule) => ({ rule, match: describeMatch(rule, t) })), [rules, t]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#FAF9FF] dark:bg-gray-900">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
          <header className="flex flex-wrap items-center gap-3">
            <div className="mr-auto min-w-0">
              <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('fwTitle')}</h1>
              <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('fwSubtitle')}</p>
            </div>
            {canUpdate && rules.length > 0 && (
              <button type="button" onClick={openNew} className="btn-primary inline-flex h-10 items-center gap-2 rounded-xl px-4 py-0 text-sm">
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('fwNewRule')}
              </button>
            )}
          </header>

          {rules.length === 0 ? (
            <section className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-800">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                <Forward className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-[#16132B] dark:text-gray-50">{t('fwEmptyTitle')}</h2>
              <p className="mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{t('fwEmptyBody')}</p>
              {canUpdate && (
                <button type="button" onClick={openNew} className="btn-primary mt-5 inline-flex h-10 items-center gap-2 rounded-xl px-4 py-0 text-sm">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('fwNewRule')}
                </button>
              )}
            </section>
          ) : (
            <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-label={t('fwTitle')}>
              <ul className="divide-y divide-gray-100 dark:divide-gray-700/70">
                {rows.map(({ rule, match }) => {
                  const enabled = rule.enabled !== false;
                  return (
                    <li key={rule.id} className="flex items-center gap-3 px-5 py-3.5">
                      <button type="button" onClick={() => openEdit(rule)} className="group flex min-w-0 flex-1 items-center gap-3 text-left">
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-sm font-medium ${enabled ? 'text-[#16132B] dark:text-gray-100' : 'text-gray-400 dark:text-gray-500'}`}>
                            {rule.name || t('messageForwardingDefaultRuleName')}
                          </span>
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                            <span className="truncate">{chatLabel(rule.sourceChatId)}</span>
                            <ArrowRight className="h-3 w-3 flex-none" aria-label={t('fwArrow')} />
                            <span className="truncate">{chatLabel(rule.targetChatId)}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-gray-500 dark:text-gray-400">{match || t('fwEveryMessage')}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 flex-none text-gray-300 group-hover:text-gray-500" aria-hidden="true" />
                      </button>
                      <Switch
                        checked={enabled}
                        onChange={(value) => toggleRule(rule, value)}
                        disabled={!canUpdate || saving}
                        ariaLabel={t('fwToggle', { name: rule.name || t('messageForwardingDefaultRuleName') })}
                        size="sm"
                        className="flex-none"
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {!canUpdate && <p className="text-xs text-gray-500 dark:text-gray-400">{t('fwReadOnly')}</p>}
        </div>
      </div>

      {editor && (
        <>
          <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={closeEditor} aria-hidden="true" />
          <aside
            aria-label={editor.mode === 'create' ? t('fwNewRule') : t('fwEditRule')}
            className="absolute inset-y-0 right-0 z-30 flex w-[460px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          >
            <ForwardRuleEditor
              key={editor.rule.id}
              mode={editor.mode}
              rule={editor.rule}
              contacts={contacts}
              groupMembers={groupMembers}
              onNeedMembers={ensureMembers}
              canUpdate={canUpdate}
              saving={saving}
              onSave={saveRule}
              onDelete={editor.mode === 'edit' ? () => askDelete(editor.rule) : null}
              onClose={closeEditor}
              t={t}
            />
          </aside>
        </>
      )}

      <Confirm
        isOpen={confirm.isOpen}
        onClose={() => setConfirm({ isOpen: false })}
        onConfirm={confirm.onConfirm}
        title={confirm.title}
        message={confirm.message}
        confirmText={t('lbDelete')}
        cancelText={t('cancel')}
        type="danger"
      />
    </div>
  );
};

export default MessageForwarding;
