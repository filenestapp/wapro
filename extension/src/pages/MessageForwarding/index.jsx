import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Save, Trash2, Forward } from 'lucide-react';
import { useNotification } from '../../contexts/NotificationContext';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { useTranslation } from '../../hooks/useTranslation';
import { contactService } from '../../services/contactService';
import whatsappService from '../../services/whatsapp';
import ContactSelector from '../../components/ContactSelector';
import {
  loadMessageForwardRules,
  saveMessageForwardRules,
} from '../../services/messageForwardingRules';

const MESSAGE_TYPE_OPTIONS = [
  { value: 'chat', labelKey: 'messageForwardingTypeText', fallback: 'Text' },
  { value: 'image', labelKey: 'messageForwardingTypeImage', fallback: 'Image' },
  { value: 'video', labelKey: 'messageForwardingTypeVideo', fallback: 'Video' },
  { value: 'audio', labelKey: 'messageForwardingTypeAudio', fallback: 'Audio' },
  { value: 'document', labelKey: 'messageForwardingTypeDocument', fallback: 'Document' },
  { value: 'sticker', labelKey: 'messageForwardingTypeSticker', fallback: 'Sticker' },
  { value: 'album', labelKey: 'messageForwardingTypeAlbum', fallback: 'Album' },
  { value: 'location', labelKey: 'messageForwardingTypeLocation', fallback: 'Location' },
  { value: 'vcard', labelKey: 'messageForwardingTypeContact', fallback: 'Contact' },
  { value: 'event', labelKey: 'messageForwardingTypeEvent', fallback: 'Event' },
];

const createEmptyMatcher = () => ({
  senderId: '',
  containsText: '',
  regexText: '',
  messageTypes: [],
});

const createEmptyRule = () => ({
  id: `forward-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  name: '',
  enabled: true,
  sourceChatId: '',
  targetChatId: '',
  matchers: [createEmptyMatcher()],
  caseSensitive: false,
});

const getContactName = (contact) => {
  const info = contact?.contactInfo || contact || {};
  return info.displayName || info.name || info.formattedName || info.pushname || info.notifyName || contact?.id || info.id || '';
};

const getContactPhone = (contact) => {
  const info = contact?.contactInfo || contact || {};
  return info.formattedPhone || info.phone || '';
};

const getContactId = (contact) => {
  const info = contact?.contactInfo || contact || {};
  return contact?.id || info.id || '';
};

const isGroupChatId = (chatId) => String(chatId || '').includes('@g.us');

const TextInput = ({ label, value, onChange, placeholder, disabled, mono = false, hint, list }) => (
  <label className="block">
    <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{label}</span>
    <input
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      disabled={disabled}
      list={list}
      className={`input-field w-full ${mono ? 'font-mono text-sm' : ''}`}
    />
    {hint ? <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">{hint}</span> : null}
  </label>
);

const ChatIdInput = ({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  contacts,
  t,
}) => {
  const [selectorOpen, setSelectorOpen] = useState(false);
  const selectedContact = contacts.find((contact) => contact.id === value);
  const handleSelect = (ids) => {
    const nextId = ids.find((id) => id !== value) || ids[ids.length - 1] || '';
    onChange(nextId);
    if (nextId) {
      setSelectorOpen(false);
    }
  };

  return (
    <div className="space-y-2">
      <TextInput
        label={label}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
        mono
        hint={t('messageForwardingManualInputHint')}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSelectorOpen((open) => !open)}
          disabled={disabled}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('messageForwardingSelectContact')}
        </button>
        {selectedContact ? (
          <span className="text-xs text-gray-500 dark:text-gray-400 truncate">
            {getContactName(selectedContact)}{getContactPhone(selectedContact) ? ` · ${getContactPhone(selectedContact)}` : ''}
          </span>
        ) : null}
      </div>
      {selectorOpen ? (
        <ContactSelector
          contacts={contacts}
          value={value ? [value] : []}
          onChange={handleSelect}
          inline
          className="mt-2"
        />
      ) : null}
    </div>
  );
};

const SenderIdInput = ({
  rule,
  value,
  onChange,
  disabled,
  datalistId,
  participants,
  loading,
  error,
  t,
}) => {
  const participantOptions = useMemo(() => {
    return (participants || [])
      .map((participant) => ({
        id: getContactId(participant),
        name: getContactName(participant),
        phone: getContactPhone(participant),
      }))
      .filter((participant) => participant.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [participants]);

  const isGroup = isGroupChatId(rule.sourceChatId);
  const hint = (() => {
    if (!isGroup) return t('messageForwardingSenderNonGroupHint');
    if (loading) return t('messageForwardingLoadingGroupMembers');
    if (error) return t('messageForwardingLoadGroupMembersFailed');
    if (participantOptions.length === 0) return t('messageForwardingNoGroupMembers');
    return t('messageForwardingSenderGroupHint');
  })();

  return (
    <>
      <TextInput
        label={t('messageForwardingSenderId')}
        value={value}
        onChange={onChange}
        placeholder={isGroup ? t('messageForwardingSenderPlaceholderGroup') : t('messageForwardingSenderPlaceholder')}
        disabled={disabled}
        mono
        list={isGroup ? datalistId : undefined}
        hint={hint}
      />
      {isGroup ? (
        <datalist id={datalistId}>
          {participantOptions.map((participant) => (
            <option
              key={participant.id}
              value={participant.id}
              label={`${participant.name || participant.id}${participant.phone ? ` · ${participant.phone}` : ''}`}
            />
          ))}
        </datalist>
      ) : null}
    </>
  );
};

const MessageTypeSelector = ({ value = [], onChange, disabled, t }) => {
  const selectedTypes = Array.isArray(value) ? value : [];
  const toggleType = (type) => {
    if (selectedTypes.includes(type)) {
      onChange(selectedTypes.filter((item) => item !== type));
    } else {
      onChange([...selectedTypes, type]);
    }
  };

  return (
    <div>
      <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        {t('messageForwardingMessageTypes')}
      </span>
      <div className="flex flex-wrap gap-2">
        {MESSAGE_TYPE_OPTIONS.map((option) => {
          const checked = selectedTypes.includes(option.value);
          return (
            <label
              key={option.value}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm cursor-pointer transition-colors ${
                checked
                  ? 'border-wa-green bg-wa-green/10 text-wa-green'
                  : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-wa-green/60'
              } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleType(option.value)}
                disabled={disabled}
                className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
              />
              {t(option.labelKey) || option.fallback}
            </label>
          );
        })}
      </div>
      <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
        {t('messageForwardingMessageTypesHint')}
      </span>
    </div>
  );
};

const MessageForwarding = () => {
  const { showAlert } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const { t } = useTranslation();
  const canUpdate = hasOperation('message-forwarding:update');
  const [rules, setRules] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [groupParticipantsByChatId, setGroupParticipantsByChatId] = useState({});
  const [loadingGroupMembers, setLoadingGroupMembers] = useState({});
  const [groupMemberLoadErrors, setGroupMemberLoadErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    const loadRules = async () => {
      try {
        const [loadedRules, loadedContacts] = await Promise.all([
          loadMessageForwardRules(),
          contactService.list().catch(() => []),
        ]);
        if (mounted) {
          setRules(loadedRules);
          setContacts(loadedContacts || []);
        }
      } catch (error) {
        showAlert({
          title: t('messageForwardingLoadFailed'),
          message: error?.message || t('messageForwardingLoadFailedMessage'),
          type: 'error',
        });
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    loadRules();
    return () => {
      mounted = false;
    };
  }, [showAlert]);

  useEffect(() => {
    let cancelled = false;
    const groupChatIds = [...new Set(rules.map((rule) => rule.sourceChatId).filter(isGroupChatId))];
    const missingGroupChatIds = groupChatIds.filter((chatId) => !groupParticipantsByChatId[chatId] && !loadingGroupMembers[chatId]);
    if (missingGroupChatIds.length === 0) return undefined;

    missingGroupChatIds.forEach(async (chatId) => {
      setLoadingGroupMembers((previous) => ({ ...previous, [chatId]: true }));
      try {
        const participants = await whatsappService.request('GET_GROUP_PARTICIPANTS', { groupId: chatId });
        const sortedParticipants = (participants || []).sort((a, b) => {
          const getPriority = (member) => {
            if (member?.isSuperAdmin) return 3;
            if (member?.isAdmin) return 2;
            return 1;
          };
          const priorityDiff = getPriority(b) - getPriority(a);
          if (priorityDiff !== 0) return priorityDiff;

          return getContactName(a).toLowerCase().localeCompare(getContactName(b).toLowerCase());
        });
        if (!cancelled) {
          setGroupParticipantsByChatId((previous) => ({ ...previous, [chatId]: sortedParticipants }));
          setGroupMemberLoadErrors((previous) => ({ ...previous, [chatId]: null }));
        }
      } catch (error) {
        if (!cancelled) {
          setGroupParticipantsByChatId((previous) => ({ ...previous, [chatId]: [] }));
          setGroupMemberLoadErrors((previous) => ({ ...previous, [chatId]: error?.message || 'Failed to load group members' }));
        }
      } finally {
        if (!cancelled) {
          setLoadingGroupMembers((previous) => ({ ...previous, [chatId]: false }));
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [rules]);

  const updateRule = (ruleId, patch) => {
    setRules((previous) => previous.map((rule) => (
      rule.id === ruleId ? { ...rule, ...patch } : rule
    )));
  };

  const updateRuleMatcher = (ruleId, matcherIndex, patch) => {
    setRules((previous) => previous.map((rule) => {
      if (rule.id !== ruleId) return rule;
      const matchers = (rule.matchers?.length ? rule.matchers : [createEmptyMatcher()]).map((matcher, index) => (
        index === matcherIndex ? { ...matcher, ...patch } : matcher
      ));
      return { ...rule, matchers };
    }));
  };

  const addRuleMatcher = (ruleId) => {
    setRules((previous) => previous.map((rule) => (
      rule.id === ruleId
        ? { ...rule, matchers: [...(rule.matchers?.length ? rule.matchers : [createEmptyMatcher()]), createEmptyMatcher()] }
        : rule
    )));
  };

  const deleteRuleMatcher = (ruleId, matcherIndex) => {
    setRules((previous) => previous.map((rule) => {
      if (rule.id !== ruleId) return rule;
      const currentMatchers = rule.matchers?.length ? rule.matchers : [createEmptyMatcher()];
      const nextMatchers = currentMatchers.filter((_, index) => index !== matcherIndex);
      return { ...rule, matchers: nextMatchers.length ? nextMatchers : [createEmptyMatcher()] };
    }));
  };

  const addRule = () => {
    setRules((previous) => [{ ...createEmptyRule(), name: t('messageForwardingDefaultRuleName') }, ...previous]);
  };

  const deleteRule = (ruleId) => {
    setRules((previous) => previous.filter((rule) => rule.id !== ruleId));
  };

  const validateRule = (rule) => {
    return Boolean(rule.sourceChatId?.trim() && rule.targetChatId?.trim());
  };

  const persistRules = async (nextRules) => {
    await saveMessageForwardRules(nextRules);
    const refreshedRules = await loadMessageForwardRules();
    setRules(refreshedRules);
  };

  const handleSaveRule = async (ruleId) => {
    const targetRule = rules.find((rule) => rule.id === ruleId);
    if (!targetRule || !validateRule(targetRule)) {
      showAlert({
        title: t('messageForwardingValidationFailed'),
        message: t('messageForwardingSourceTargetRequired'),
        type: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      await persistRules(rules);
      showAlert({
        title: t('messageForwardingSaved'),
        message: t('messageForwardingSavedMessage'),
        type: 'success',
      });
    } catch (error) {
      showAlert({
        title: t('messageForwardingSaveFailed'),
        message: error?.message || t('messageForwardingSaveFailedMessage'),
        type: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-gray-50 dark:bg-gray-900">
      <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4 mb-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-2xl bg-wa-green/10 text-wa-green flex items-center justify-center">
              <Forward size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{t('messageForwardingTitle')}</h1>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('messageForwardingShortDescription')}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-start xl:self-auto">
          <button
            type="button"
            onClick={addRule}
            disabled={!canUpdate}
            className="btn-secondary inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus size={16} />
            {t('messageForwardingAddRule')}
          </button>
        </div>
      </div>

      {rules.length === 0 ? (
        <div className="card text-center py-12">
          <div className="w-14 h-14 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 flex items-center justify-center mx-auto mb-4">
            <Forward size={24} />
          </div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">{t('messageForwardingEmptyTitle')}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            {t('messageForwardingEmptyDescription')}
          </p>
          <button
            type="button"
            onClick={addRule}
            disabled={!canUpdate}
            className="btn-primary inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus size={16} />
            {t('messageForwardingAddFirstRule')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {rules.map((rule, index) => (
            <div key={rule.id} className="card">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full bg-wa-green/10 text-wa-green flex items-center justify-center text-sm font-semibold">
                    {index + 1}
                  </span>
                  <input
                    value={rule.name || ''}
                    onChange={(event) => updateRule(rule.id, { name: event.target.value })}
                    disabled={!canUpdate}
                    className="bg-transparent text-lg font-semibold text-gray-900 dark:text-gray-100 border-none focus:outline-none focus:ring-0 px-0"
                    placeholder={t('messageForwardingRuleName')}
                  />
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleSaveRule(rule.id)}
                    disabled={!canUpdate || saving}
                    className="btn-primary inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Save size={16} />
                    {saving ? t('messageForwardingSaving') : t('messageForwardingSave')}
                  </button>
                  <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                    <input
                      type="checkbox"
                      checked={rule.enabled !== false}
                      onChange={(event) => updateRule(rule.id, { enabled: event.target.checked })}
                      disabled={!canUpdate}
                      className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                    />
                    {t('messageForwardingEnabled')}
                  </label>
                  <button
                    type="button"
                    onClick={() => deleteRule(rule.id)}
                    disabled={!canUpdate}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
                    title={t('messageForwardingDeleteRule')}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <ChatIdInput
                  label={t('messageForwardingSourceChatId')}
                  value={rule.sourceChatId}
                  onChange={(value) => updateRule(rule.id, {
                    sourceChatId: value,
                    matchers: isGroupChatId(value)
                      ? rule.matchers
                      : (rule.matchers || []).map((matcher) => ({ ...matcher, senderId: '' })),
                  })}
                  placeholder="120363111@g.us"
                  disabled={!canUpdate}
                  contacts={contacts}
                  t={t}
                />
                <ChatIdInput
                  label={t('messageForwardingTargetChatId')}
                  value={rule.targetChatId}
                  onChange={(value) => updateRule(rule.id, { targetChatId: value })}
                  placeholder="6580844907@c.us"
                  disabled={!canUpdate}
                  contacts={contacts}
                  t={t}
                />
                <div className="flex items-end">
                  <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 pb-3">
                    <input
                      type="checkbox"
                      checked={Boolean(rule.caseSensitive)}
                      onChange={(event) => updateRule(rule.id, { caseSensitive: event.target.checked })}
                      disabled={!canUpdate}
                      className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                    />
                    {t('messageForwardingCaseSensitive')}
                  </label>
                </div>
              </div>

              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {t('messageForwardingMatchers')}
                    </h3>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {t('messageForwardingMatchersHint')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addRuleMatcher(rule.id)}
                    disabled={!canUpdate}
                    className="btn-secondary inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Plus size={14} />
                    {t('messageForwardingAddMatcher')}
                  </button>
                </div>

                {(rule.matchers?.length ? rule.matchers : [createEmptyMatcher()]).map((matcher, matcherIndex) => (
                  <div
                    key={`${rule.id}-matcher-${matcherIndex}`}
                    className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-4"
                  >
                    <div className="flex items-center justify-between gap-3 mb-4">
                      <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
                        {t('messageForwardingMatcher')} {matcherIndex + 1}
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteRuleMatcher(rule.id, matcherIndex)}
                        disabled={!canUpdate || (rule.matchers?.length || 1) <= 1}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-40 disabled:cursor-not-allowed"
                        title={t('messageForwardingDeleteMatcher')}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <SenderIdInput
                        rule={rule}
                        value={matcher.senderId}
                        onChange={(value) => updateRuleMatcher(rule.id, matcherIndex, { senderId: value })}
                        disabled={!canUpdate}
                        datalistId={`message-forward-sender-${rule.id}-${matcherIndex}`}
                        participants={groupParticipantsByChatId[rule.sourceChatId] || []}
                        loading={Boolean(loadingGroupMembers[rule.sourceChatId])}
                        error={groupMemberLoadErrors[rule.sourceChatId]}
                        t={t}
                      />
                      <MessageTypeSelector
                        value={matcher.messageTypes}
                        onChange={(value) => updateRuleMatcher(rule.id, matcherIndex, { messageTypes: value })}
                        disabled={!canUpdate}
                        t={t}
                      />
                      <TextInput
                        label={t('messageForwardingContainsText')}
                        value={matcher.containsText}
                        onChange={(value) => updateRuleMatcher(rule.id, matcherIndex, { containsText: value })}
                        placeholder="ACTIVATION TICKET"
                        disabled={!canUpdate}
                      />
                      <TextInput
                        label={t('messageForwardingRegexMatch')}
                        value={matcher.regexText}
                        onChange={(value) => updateRuleMatcher(rule.id, matcherIndex, { regexText: value })}
                        placeholder="SN[A-Z]\\d+"
                        disabled={!canUpdate}
                        mono
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default MessageForwarding;
