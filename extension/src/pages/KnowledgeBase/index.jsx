import React, { useState, useEffect, useCallback } from 'react';
import { debugLogger } from '../../utils/debug';
import { Loader } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { settingService } from '../../services/settingService';
import { timeBasedReplyService } from '../../services/timeBasedReplyService';
import { knowledgeService } from '../../services/knowledgeService';
import whatsappService from '../../services/whatsapp';
import knowledgeTranslationService from '../../services/knowledgeTranslationService';
import { authService } from '../../services/authService';
import { LANGUAGES } from '../../config/languageConfig';
import { Constants } from '../../constants/Contants';
import { getDataProvider } from '../../services/dataProvider';
import LanguageSelector from '../../components/ui/LanguageSelector';
import Switch from '../../components/ui/Switch';
import { useNotification } from '../../contexts/NotificationContext';

// Import utils
import { checkTimeRulesOverlap, formatDaysOfWeek, formatTimeRange } from './utils/timeUtils';
import { exportToCSV, parseCSV, handleCSVImport } from './utils/csvUtils';

// Import components
import SettingSection from './components/SettingSection';
import AutoReplySettings from './components/AutoReplySettings';
import TimeRulesManager from './components/TimeRulesManager';
import KnowledgeEntriesManager from './components/KnowledgeEntriesManager';
import TranslationManagement from './components/TranslationManagement';

const DEFAULT_CALL_AUTO_REPLY_SETTINGS = {
  missed: {
    enabled: false,
    source: 'knowledge',
    customMessage: ''
  },
  rejected: {
    enabled: false,
    source: 'knowledge',
    customMessage: ''
  }
};

const normalizeCallAutoReplySettings = (settings = {}) => {
  const parsedSettings = typeof settings === 'string'
    ? (() => {
      try {
        return JSON.parse(settings);
      } catch (_error) {
        return {};
      }
    })()
    : settings;

  return {
    missed: {
      ...DEFAULT_CALL_AUTO_REPLY_SETTINGS.missed,
      ...(parsedSettings?.missed || {})
    },
    rejected: {
      ...DEFAULT_CALL_AUTO_REPLY_SETTINGS.rejected,
      ...(parsedSettings?.rejected || {})
    }
  };
};

/**
 * Check if two time-based rules have overlapping time ranges
 * @param {Object} rule1 - First rule with startTime, endTime, daysOfWeek
 * @param {Object} rule2 - Second rule with startTime, endTime, daysOfWeek
 * @returns {boolean} - True if rules overlap, false otherwise
 */
const KnowledgeBase = () => {
  const { t, language, changeLanguage } = useTranslation();
  const { showToast, showConfirm } = useNotification();

  // UI state
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('knowledge');

  // Auto-reply state
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [autoReplyMessage, setAutoReplyMessage] = useState('');
  const [editingAutoReply, setEditingAutoReply] = useState(false);
  const [callAutoReplySettings, setCallAutoReplySettings] = useState(DEFAULT_CALL_AUTO_REPLY_SETTINGS);

  // Time-based replies state
  const [timeBasedReplies, setTimeBasedReplies] = useState([]);
  const [editingTimeRule, setEditingTimeRule] = useState(null);
  const [showNewTimeRuleForm, setShowNewTimeRuleForm] = useState(false);
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [newTimeRule, setNewTimeRule] = useState({
    name: '',
    startTime: '09:00',
    endTime: '17:00',
    message: '',
    daysOfWeek: [1, 2, 3, 4, 5] // Monday to Friday
  });

  // Knowledge entries state
  const [knowledgeEntries, setKnowledgeEntries] = useState([]);
  const [workflows, setWorkflows] = useState([]);
  const [editingEntry, setEditingEntry] = useState(null);
  const [showNewEntryForm, setShowNewEntryForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [newEntry, setNewEntry] = useState({
    title: '',
    answer: '',
    answerType: 'text',
    workflowId: ''
  });

  // Translation state
  const [translatedLanguages, setTranslatedLanguages] = useState([]);
  const [showTranslationDialog, setShowTranslationDialog] = useState(false);
  const [selectedLanguageForTranslation, setSelectedLanguageForTranslation] = useState('');
  const [isTranslating, setIsTranslating] = useState(false);
  const [viewingTranslation, setViewingTranslation] = useState(null); // { languageCode, data }
  const [showTranslationViewDialog, setShowTranslationViewDialog] = useState(false);
  const [retranslatingLanguages, setRetranslatingLanguages] = useState(new Set());

  
  const dataProvider = getDataProvider();

  // Load initial data
  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);

      // Load auto-reply settings
      const autoReplyEnabledSetting = await settingService.getSetting('autoReplyEnabled', false);
      const autoReplyMessageSetting = await settingService.getSetting('autoReplyMessage', '');
      const callAutoReplySetting = await settingService.getSetting('callAutoReplySettings', DEFAULT_CALL_AUTO_REPLY_SETTINGS);
      setAutoReplyEnabled(autoReplyEnabledSetting === true || autoReplyEnabledSetting === 'true');
      setAutoReplyMessage(autoReplyMessageSetting);
      setCallAutoReplySettings(normalizeCallAutoReplySettings(callAutoReplySetting));

      // Load time-based replies
      const timeRules = await timeBasedReplyService.list();
      setTimeBasedReplies(timeRules);

      // Load knowledge entries
      const entries = await knowledgeService.list();
      setKnowledgeEntries(entries);

      // Load workflows (filter to show only custom workflows)
      const workflowsList = await dataProvider.actions.list();
      const customWorkflows = workflowsList.filter(workflow => !workflow.isDefault);
      setWorkflows(customWorkflows);

      // Load translated languages
      const translatedLangCodes = await knowledgeTranslationService.getTranslatedLanguageCodes();
      setTranslatedLanguages(translatedLangCodes);

    } catch (error) {
      debugLogger.error('Failed to load data:', error);
      showToast({
        type: 'error',
        title: 'Error',
        message: t('failedToLoadData')
      });
    } finally {
      setLoading(false);
    }
  };

  // Auto-reply functions
  const handleAutoReplyToggle = async (e) => {
    const newEnabled = e.target.checked;
    setAutoReplyEnabled(newEnabled);

    try {
      await settingService.setSetting('autoReplyEnabled', newEnabled.toString());
      whatsappService.sendToContent('AUTO_REPLY_STATE_CHANGED', {
        autoReplyEnabled: newEnabled
      });
    } catch (err) {
      debugLogger.error('Failed to save auto-reply state:', err);
      setAutoReplyEnabled(!newEnabled);
      showToast({
        type: 'error',
        title: 'Error',
        message: t('failedToSaveSettings')
      });
    }
  };

  const saveAutoReplySettings = async () => {
    setSaving(true);
    try {
      await Promise.all([
        settingService.setSetting('autoReplyEnabled', autoReplyEnabled.toString()),
        settingService.setSetting('autoReplyMessage', autoReplyMessage)
      ]);

      setEditingAutoReply(false);
      whatsappService.sendToContent('AUTO_REPLY_STATE_CHANGED', {
        autoReplyEnabled,
        autoReplyMessage
      });

      showToast({
        type: 'success',
        title: 'Success',
        message: t('autoReplySettingsSaved')
      });
    } catch (err) {
      debugLogger.error('Failed to save auto-reply settings:', err);
      showToast({
        type: 'error',
        title: 'Error',
        message: t('failedToSaveSettings')
      });
    } finally {
      setSaving(false);
    }
  };

  // Time rules functions
  const addTimeRule = async () => {
    if (!newTimeRule.name.trim() || !newTimeRule.message.trim()) {
      showToast({
        type: 'warning',
        title: 'Warning',
        message: t('pleaseProvideTimeRuleDetails')
      });
      return;
    }

    const rule = {
      name: newTimeRule.name.trim(),
      startTime: newTimeRule.startTime,
      endTime: newTimeRule.endTime,
      message: newTimeRule.message.trim(),
      daysOfWeek: newTimeRule.daysOfWeek,
      enabled: true
    };

    if (!allowOverlap) {
      const conflictingRules = timeBasedReplies.filter(existingRule =>
        checkTimeRulesOverlap(rule, existingRule)
      );

      if (conflictingRules.length > 0) {
        showConfirm({
          title: t('timeConflictDetected'),
          message: t('timeConflictMessage').replace('{0}', conflictingRules.map(r => `"${r.name}"`).join(', ')),
          type: 'warning',
          onConfirm: async () => {
            await saveTimeRule(rule);
          }
        });
        return;
      }
    }

    await saveTimeRule(rule);
  };

  const saveTimeRule = async (rule) => {
    try {
      const id = await timeBasedReplyService.addTimeBasedReply(rule);
      const newRule = { ...rule, id };
      setTimeBasedReplies([...timeBasedReplies, newRule]);
      setNewTimeRule({
        name: '',
        startTime: '09:00',
        endTime: '17:00',
        message: '',
        daysOfWeek: [1, 2, 3, 4, 5]
      });
      setShowNewTimeRuleForm(false);

      showToast({
        type: 'success',
        message: t('timeRuleAdded')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToAddTimeRule')
      });
    }
  };

  const updateTimeRule = async (ruleId, updatedData) => {
    try {
      await timeBasedReplyService.updateTimeBasedReply(ruleId, updatedData);
      const updatedRules = timeBasedReplies.map(rule =>
        rule.id === ruleId ? { ...rule, ...updatedData } : rule
      );
      setTimeBasedReplies(updatedRules);
      setEditingTimeRule(null);

      showToast({
        type: 'success',
        message: t('timeRuleUpdated')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToUpdateTimeRule')
      });
    }
  };

  const deleteTimeRule = async (ruleId) => {
    showConfirm({
      title: t('deleteTimeRule'),
      message: t('confirmDeleteTimeRule'),
      type: 'danger',
      onConfirm: async () => {
        try {
          await timeBasedReplyService.deleteTimeBasedReply(ruleId);
          const updatedRules = timeBasedReplies.filter(rule => rule.id !== ruleId);
          setTimeBasedReplies(updatedRules);

          showToast({
            type: 'success',
            message: t('timeRuleDeleted')
          });
        } catch (err) {
          showToast({
            type: 'error',
            message: t('failedToDeleteTimeRule')
          });
        }
      }
    });
  };

  // Knowledge entries functions
  const addKnowledgeEntry = async () => {
    if (!newEntry.title.trim()) {
      showToast({
        type: 'warning',
        message: t('pleaseProvideTitle')
      });
      return;
    }

    if (newEntry.answerType === 'workflow') {
      if (!newEntry.workflowId) {
        showToast({
          type: 'warning',
          message: t('pleaseSelectWorkflow')
        });
        return;
      }
    } else {
      if (!newEntry.answer.trim()) {
        showToast({
          type: 'warning',
          message: t('pleaseProvideAnswer')
        });
        return;
      }
    }

    try {
      await knowledgeService.create({
        id: authService.generateUniqueId('knowledge'),
        title: newEntry.title.trim(),
        answer: newEntry.answerType === 'text' ? newEntry.answer.trim() : newEntry.workflowId,
        answerType: newEntry.answerType,
        workflowId: newEntry.answerType === 'workflow' ? newEntry.workflowId : undefined,
        tags: []
      });

      const entries = await knowledgeService.list();
      setKnowledgeEntries(entries);
      setNewEntry({ title: '', answer: '', answerType: 'text', workflowId: '' });
      setShowNewEntryForm(false);

      showToast({
        type: 'success',
        message: t('knowledgeEntryAdded')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToAddEntry')
      });
    }
  };

  const updateKnowledgeEntry = async (entryId, updatedData) => {
    try {
      // Fix the answer field for workflow types
      const dataToUpdate = {
        ...updatedData,
        answer: updatedData.answerType === 'workflow' ? updatedData.workflowId : updatedData.answer
      };

      const updatedEntry = await knowledgeService.update(entryId, dataToUpdate);
      if (!updatedEntry) {
        showToast({
          type: 'warning',
          message: t('failedToUpdateEntry')
        });
        return;
      }

      const entries = await knowledgeService.list();
      setKnowledgeEntries(entries);
      setEditingEntry(null);

      showToast({
        type: 'success',
        message: t('knowledgeEntryUpdated')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToUpdateEntry')
      });
    }
  };

  const deleteKnowledgeEntry = async (entryId) => {
    try {
      const confirmed = await showConfirm({
        title: t('deleteEntry'),
        message: t('confirmDeleteEntry'),
        type: 'danger',
        confirmText: t('delete'),
        cancelText: t('cancel')
      });

      if (!confirmed) return false;

      await knowledgeService.delete(entryId);
      const entries = await knowledgeService.list();
      setKnowledgeEntries(entries);

      showToast({
        type: 'success',
        message: t('knowledgeEntryDeleted')
      });
      return true;
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToDeleteEntry')
      });
      return false;
    }
  };

  const deleteKnowledgeEntries = async (entryIds) => {
    const ids = Array.from(new Set(entryIds)).filter(Boolean);
    if (ids.length === 0) return [];

    const confirmed = await showConfirm({
      title: t('deleteSelectedEntries'),
      message: t('confirmDeleteSelectedEntries', { count: ids.length }),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });

    if (!confirmed) return [];

    try {
      const results = await Promise.allSettled(
        ids.map((entryId) => knowledgeService.delete(entryId))
      );
      const deletedIds = ids.filter((_, index) => results[index].status === 'fulfilled');
      const failedCount = results.length - deletedIds.length;
      const entries = await knowledgeService.list();
      setKnowledgeEntries(entries);

      if (failedCount > 0) {
        showToast({
          type: 'error',
          message: t('failedToDeleteSelectedEntries', { count: failedCount })
        });
      } else {
        showToast({
          type: 'success',
          message: t('selectedEntriesDeleted', { count: deletedIds.length })
        });
      }

      return deletedIds;
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToDeleteSelectedEntries', { count: ids.length })
      });
      return [];
    }
  };

  // Translation functions
  const addTranslation = async () => {
    if (!newTranslation.key.trim() || !newTranslation.en.trim() || !newTranslation.zh.trim()) {
      showToast({
        type: 'warning',
        message: t('pleaseProvideAllFields')
      });
      return;
    }

    try {
      await knowledgeTranslationService.create({
        key: newTranslation.key.trim(),
        en: newTranslation.en.trim(),
        zh: newTranslation.zh.trim()
      });

      const allTranslations = await knowledgeTranslationService.list();
      setTranslations(allTranslations);
      setNewTranslation({ key: '', en: '', zh: '' });
      setShowNewTranslationForm(false);

      showToast({
        type: 'success',
        message: t('translationAdded')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToAddTranslation')
      });
    }
  };

  const updateTranslation = async () => {
    try {
      await knowledgeTranslationService.update(editingTranslation.id, editingTranslation);
      const allTranslations = await knowledgeTranslationService.list();
      setTranslations(allTranslations);
      setEditingTranslation(null);

      showToast({
        type: 'success',
        message: t('translationUpdated')
      });
    } catch (err) {
      showToast({
        type: 'error',
        message: t('failedToUpdateTranslation')
      });
    }
  };

  // Auto-translation functions (from original)
  const handleTranslateToLanguage = async () => {
    if (!selectedLanguageForTranslation) {
      showToast({
        type: 'warning',
        title: 'Warning',
        message: 'Please select a language'
      });
      return;
    }

    setIsTranslating(true);
    try {
      const knowledgeData = {
        autoReplyMessage,
        timeBasedReplies,
        knowledgeEntries,
        knowledgeReplyMessage: Constants.KNOWLEDGE_REPLY_MESSAGE,
      };

      debugLogger.log('Knowledge data to translate:', knowledgeData);

      showToast({
        type: 'info',
        title: 'Info',
        message: `Translating to ${getLanguageName(selectedLanguageForTranslation)}...`
      });

      const translatedData = await knowledgeTranslationService.translateKnowledgeBase(
        selectedLanguageForTranslation,
        knowledgeData
      );

      await knowledgeTranslationService.saveTranslation(
        selectedLanguageForTranslation,
        translatedData
      );

      const translatedLangCodes = await knowledgeTranslationService.getTranslatedLanguageCodes();
      setTranslatedLanguages(translatedLangCodes);

      showToast({
        type: 'success',
        title: 'Success',
        message: `Successfully translated to ${getLanguageName(selectedLanguageForTranslation)}`
      });
      setShowTranslationDialog(false);
      setSelectedLanguageForTranslation('');
    } catch (err) {
      debugLogger.error('Translation failed:', err);
      showToast({
        type: 'error',
        title: 'Error',
        message: `Translation failed: ${err.message}`
      });
    } finally {
      setIsTranslating(false);
    }
  };

  const handleDeleteTranslation = async (langCode) => {
    const langName = getLanguageName(langCode);
    const confirmed = await showConfirm({
      title: t('deleteTranslation'),
      message: t('confirmDeleteTranslation').replace('{0}', langName),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });

    if (confirmed) {
      try {
        await knowledgeTranslationService.deleteTranslation(langCode);
        const translatedLangCodes = await knowledgeTranslationService.getTranslatedLanguageCodes();
        setTranslatedLanguages(translatedLangCodes);
        showToast({
          type: 'success',
          message: t('translationDeleted').replace('{0}', langName)
        });
      } catch (err) {
        debugLogger.error('Failed to delete translation:', err);
        showToast({
          type: 'error',
          message: t('failedToDeleteTranslation').replace('{0}', err.message)
        });
      }
    }
  };

  const getLanguageName = (code) => {
    const lang = LANGUAGES.find(l => l.code === code);
    return lang ? lang.nativeName : code;
  };

  const getAvailableLanguagesForTranslation = () => {
    return LANGUAGES.filter(lang => !translatedLanguages.includes(lang.code));
  };

  const handleViewTranslation = async (langCode) => {
    try {
      const translationData = await knowledgeTranslationService.getTranslation(langCode);
      if (translationData) {
        setViewingTranslation({
          languageCode: langCode,
          data: translationData
        });
        setShowTranslationViewDialog(true);
      } else {
        showToast({
          type: 'warning',
          message: t('translationNotFound')
        });
      }
    } catch (err) {
      debugLogger.error('Failed to load translation:', err);
      showToast({
        type: 'error',
        message: t('failedToLoadTranslation').replace('{0}', err.message)
      });
    }
  };

  const handleRetranslate = async (langCode) => {
    const langName = getLanguageName(langCode);
    const confirmed = await showConfirm({
      title: t('retranslate'),
      message: t('confirmRetranslate').replace('{0}', langName),
      type: 'warning',
      confirmText: t('retranslate'),
      cancelText: t('cancel')
    });

    if (confirmed) {
      // Add this language to the retranslating set
      setRetranslatingLanguages(prev => new Set(prev).add(langCode));

      try {
        const knowledgeData = {
          autoReplyMessage,
          timeBasedReplies,
          knowledgeEntries,
        };

        showToast({
          type: 'info',
          title: 'Info',
          message: t('translating') + ' ' + langName + '...'
        });

        const translatedData = await knowledgeTranslationService.translateKnowledgeBase(
          langCode,
          knowledgeData
        );

        await knowledgeTranslationService.saveTranslation(
          langCode,
          translatedData
        );

        // Update viewing translation if it's currently open
        if (viewingTranslation && viewingTranslation.languageCode === langCode) {
          setViewingTranslation({
            languageCode: langCode,
            data: translatedData
          });
        }

        showToast({
          type: 'success',
          message: t('successfullyRetranslated').replace('{0}', langName)
        });
      } catch (err) {
        debugLogger.error('Re-translation failed:', err);
        showToast({
          type: 'error',
          message: t('retranslationFailed').replace('{0}', err.message)
        });
      } finally {
        // Remove this language from the retranslating set
        setRetranslatingLanguages(prev => {
          const next = new Set(prev);
          next.delete(langCode);
          return next;
        });
      }
    }
  };

  const getWorkflowById = (workflowId) => {
    return workflows.find(w => w.id === workflowId);
  };

  const filteredEntries = knowledgeEntries.filter(entry =>
    entry.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
    entry.answer.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const dayNames = [
    t('sunday'),
    t('monday'),
    t('tuesday'),
    t('wednesday'),
    t('thursday'),
    t('friday'),
    t('saturday')
  ];

  
  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-64">
        <Loader className="animate-spin" size={32} />
      </div>
    );
  }

  const tabs = [
    { key: 'knowledge', label: t('lbTabReplies') },
    { key: 'autoreply', label: t('lbTabAutoReply') },
    { key: 'translation', label: t('lbTabLanguages') }
  ];

  return (
    <div className="theme-grape flex min-h-0 flex-1 flex-col bg-[#FAF9FF] dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-6 pb-4 pt-6">
        <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">
          {t('lbTitle')}
          <span className="ml-2 text-base font-normal tabular-nums text-gray-500 dark:text-gray-400">{knowledgeEntries.length}</span>
        </h1>
        <div role="tablist" aria-label={t('lbTitle')} className="ml-auto flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
          {tabs.map((tab) => {
            const on = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setActiveTab(tab.key)}
                className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm transition-colors ${
                  on
                    ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                    : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'knowledge' ? (
        <KnowledgeEntriesManager
          filteredEntries={filteredEntries}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          showNewEntryForm={showNewEntryForm}
          editingEntry={editingEntry}
          newEntry={newEntry}
          setNewEntry={setNewEntry}
          workflows={workflows}
          onSaveEntry={addKnowledgeEntry}
          onUpdateEntry={updateKnowledgeEntry}
          onDeleteEntry={deleteKnowledgeEntry}
          onDeleteEntries={deleteKnowledgeEntries}
          onCancelEntry={() => {
            setEditingEntry(null);
            setShowNewEntryForm(false);
          }}
          setShowNewEntryForm={setShowNewEntryForm}
          setEditingEntry={setEditingEntry}
          showToast={showToast}
          showConfirm={showConfirm}
          t={t}
          getWorkflowById={getWorkflowById}
          knowledgeEntries={knowledgeEntries}
          setKnowledgeEntries={setKnowledgeEntries}
        />
      ) : (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
      <div className="max-w-4xl">
        {/* Tab Content */}
        <div className="space-y-6">
          {/* Auto Reply Tab */}
          {activeTab === 'autoreply' && (
            <>
              <SettingSection
                title={t('autoReply')}
                description={t('autoReplyDescription')}
              >
                <AutoReplySettings
                  autoReplyEnabled={autoReplyEnabled}
                  setAutoReplyEnabled={setAutoReplyEnabled}
                  autoReplyMessage={autoReplyMessage}
                  setAutoReplyMessage={setAutoReplyMessage}
                  callAutoReplySettings={callAutoReplySettings}
                  setCallAutoReplySettings={setCallAutoReplySettings}
                  saving={saving}
                  setSaving={setSaving}
                  onAutoReplyStateChange={() => {}}
                  showToast={showToast}
                  t={t}
                />
              </SettingSection>

              <SettingSection
                title={t('timeBasedAutoReply')}
                description={t('timeBasedAutoReplyDescription')}
              >
                <TimeRulesManager
                  timeBasedReplies={timeBasedReplies}
                  editingTimeRule={editingTimeRule}
                  showNewTimeRuleForm={showNewTimeRuleForm}
                  allowOverlap={allowOverlap}
                  newTimeRule={newTimeRule}
                  setNewTimeRule={setNewTimeRule}
                  setAllowOverlap={setAllowOverlap}
                  setEditingTimeRule={setEditingTimeRule}
                  setShowNewTimeRuleForm={setShowNewTimeRuleForm}
                  addTimeRule={addTimeRule}
                  updateTimeRule={updateTimeRule}
                  deleteTimeRule={deleteTimeRule}
                  dayNames={dayNames}
                  showToast={showToast}
                  showConfirm={showConfirm}
                  t={t}
                />
              </SettingSection>
            </>
          )}

          {/* Translation Management Tab */}
          {activeTab === 'translation' && (
            <SettingSection
              title={t('translationManagement')}
              description={t('translationManagementDescription')}
            >
              <TranslationManagement
                autoReplyMessage={autoReplyMessage}
                timeBasedReplies={timeBasedReplies}
                knowledgeEntries={knowledgeEntries}
                translatedLanguages={translatedLanguages}
                showTranslationDialog={showTranslationDialog}
                selectedLanguageForTranslation={selectedLanguageForTranslation}
                isTranslating={isTranslating}
                viewingTranslation={viewingTranslation}
                showTranslationViewDialog={showTranslationViewDialog}
                retranslatingLanguages={retranslatingLanguages}
                setSelectedLanguageForTranslation={setSelectedLanguageForTranslation}
                setShowTranslationDialog={setShowTranslationDialog}
                setShowTranslationViewDialog={setShowTranslationViewDialog}
                setViewingTranslation={setViewingTranslation}
                setRetranslatingLanguages={setRetranslatingLanguages}
                getLanguageName={getLanguageName}
                getAvailableLanguagesForTranslation={getAvailableLanguagesForTranslation}
                handleTranslateToLanguage={handleTranslateToLanguage}
                handleViewTranslation={handleViewTranslation}
                handleRetranslate={handleRetranslate}
                handleDeleteTranslation={handleDeleteTranslation}
                t={t}
              />
            </SettingSection>
          )}
        </div>
      </div>
      </div>
      )}
    </div>
  );
};

export default KnowledgeBase;
