import { useCallback, useEffect, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { settingService } from '../../../services/settingService';
import { timeBasedReplyService } from '../../../services/timeBasedReplyService';
import { contactService } from '../../../services/contactService';
import { getDataProvider } from '../../../services/dataProvider';
import whatsappService from '../../../services/whatsapp';
import { loadMessageForwardRules, saveMessageForwardRules } from '../../../services/messageForwardingRules';
import { parseActionData } from '../../Workflows/utils/workflowHelpers';

export const DEFAULT_CALL_SETTINGS = {
  missed: { enabled: false, source: 'knowledge', customMessage: '' },
  rejected: { enabled: false, source: 'knowledge', customMessage: '' },
};

export const normalizeCallSettings = (settings) => {
  let parsed = settings;
  if (typeof settings === 'string') {
    try {
      parsed = JSON.parse(settings);
    } catch (_error) {
      parsed = {};
    }
  }
  return {
    missed: { ...DEFAULT_CALL_SETTINGS.missed, ...(parsed?.missed || {}) },
    rejected: { ...DEFAULT_CALL_SETTINGS.rejected, ...(parsed?.rejected || {}) },
  };
};

const contactLabel = (contact) => {
  const info = contact?.contactInfo || contact || {};
  return info.displayName || info.name || info.formattedName || info.pushname || info.notifyName || info.formattedPhone || '';
};

/**
 * Everything the Automation page shows, read from the same places the content
 * script reads it: settings for auto-reply and calls, the time-based reply,
 * forwarding and workflow tables.
 */
export const useAutomationRules = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabledState] = useState(false);
  const [fallbackMessage, setFallbackMessage] = useState('');
  const [callSettings, setCallSettings] = useState(DEFAULT_CALL_SETTINGS);
  const [timeRules, setTimeRules] = useState([]);
  const [forwardRules, setForwardRules] = useState([]);
  const [scheduledFlows, setScheduledFlows] = useState([]);
  const [chatNames, setChatNames] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const [enabled, message, calls, rules, forwards, actions] = await Promise.all([
        settingService.getSetting('autoReplyEnabled', false),
        settingService.getSetting('autoReplyMessage', ''),
        settingService.getSetting('callAutoReplySettings', DEFAULT_CALL_SETTINGS),
        timeBasedReplyService.list(),
        loadMessageForwardRules(),
        getDataProvider().actions.list().catch(() => []),
      ]);
      setAutoReplyEnabledState(enabled === true || enabled === 'true');
      setFallbackMessage(message || '');
      setCallSettings(normalizeCallSettings(calls));
      setTimeRules(rules || []);
      setForwardRules(forwards || []);
      setScheduledFlows(
        (actions || [])
          .map((workflow) => ({ workflow, schedule: parseActionData(workflow.action).schedule }))
          .filter(({ schedule }) => schedule?.enabled),
      );

      const ids = new Set((forwards || []).flatMap((rule) => [rule.sourceChatId, rule.targetChatId]).filter(Boolean));
      if (ids.size > 0) {
        const contacts = await contactService.list().catch(() => []);
        const names = {};
        contacts.forEach((contact) => {
          const id = contact?.id || contact?.contactInfo?.id;
          if (ids.has(id)) names[id] = contactLabel(contact);
        });
        setChatNames(names);
      }
    } catch (err) {
      debugLogger.error('Automation: failed to load rules', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setAutoReplyEnabled = useCallback(async (enabled) => {
    setAutoReplyEnabledState(enabled);
    try {
      await settingService.setSetting('autoReplyEnabled', enabled);
      whatsappService.sendToContent('AUTO_REPLY_STATE_CHANGED', { autoReplyEnabled: enabled });
    } catch (err) {
      setAutoReplyEnabledState(!enabled);
      throw err;
    }
  }, []);

  const saveFallbackMessage = useCallback(async (message) => {
    await settingService.setSetting('autoReplyMessage', message);
    setFallbackMessage(message);
    whatsappService.sendToContent('AUTO_REPLY_STATE_CHANGED', { autoReplyMessage: message });
  }, []);

  const saveCallSetting = useCallback(async (kind, patch) => {
    const next = { ...callSettings, [kind]: { ...callSettings[kind], ...patch } };
    await settingService.setSetting('callAutoReplySettings', next);
    setCallSettings(next);
    whatsappService.sendToContent('AUTO_REPLY_STATE_CHANGED', { callAutoReplySettings: next });
  }, [callSettings]);

  const saveTimeRule = useCallback(async (rule) => {
    const payload = {
      name: rule.name?.trim() || '',
      startTime: rule.startTime,
      endTime: rule.endTime,
      message: rule.message.trim(),
      daysOfWeek: rule.daysOfWeek,
      enabled: rule.enabled !== false,
    };
    if (rule.id) {
      await timeBasedReplyService.update(rule.id, payload);
    } else {
      await timeBasedReplyService.create(payload);
    }
    setTimeRules(await timeBasedReplyService.list());
  }, []);

  const setTimeRuleEnabled = useCallback(async (id, enabled) => {
    setTimeRules((rules) => rules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)));
    try {
      await timeBasedReplyService.update(id, { enabled });
    } catch (err) {
      setTimeRules((rules) => rules.map((rule) => (rule.id === id ? { ...rule, enabled: !enabled } : rule)));
      throw err;
    }
  }, []);

  const deleteTimeRule = useCallback(async (id) => {
    await timeBasedReplyService.delete(id);
    setTimeRules((rules) => rules.filter((rule) => rule.id !== id));
  }, []);

  const setForwardRuleEnabled = useCallback(async (id, enabled) => {
    const next = forwardRules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule));
    setForwardRules(next);
    try {
      await saveMessageForwardRules(next);
    } catch (err) {
      setForwardRules(forwardRules);
      throw err;
    }
  }, [forwardRules]);

  const nameOfChat = useCallback((chatId) => chatNames[chatId] || String(chatId || '').split('@')[0], [chatNames]);

  return {
    loading,
    error,
    reload: load,
    autoReplyEnabled,
    setAutoReplyEnabled,
    fallbackMessage,
    saveFallbackMessage,
    callSettings,
    saveCallSetting,
    timeRules,
    saveTimeRule,
    setTimeRuleEnabled,
    deleteTimeRule,
    forwardRules,
    setForwardRuleEnabled,
    scheduledFlows,
    nameOfChat,
  };
};
