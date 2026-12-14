import React, { useState, useEffect } from 'react';
import { ChevronDown, Key, Clock, Globe, MessageSquare, Calendar, Tag, Users } from 'lucide-react';
import { debugLogger } from '../../../utils/debug';
import Modal from '../../../components/ui/Modal';
import IconPicker from '../../../components/IconPicker';
import WorkflowIcon from './WorkflowIcon';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';

const WorkflowModal = ({
  t,
  isOpen,
  mode,
  workflow,
  setWorkflow,
  onClose,
  onSubmit,
  isSubmitting,
  showIconPicker,
  setShowIconPicker,
  credentials,
  onOpenCredentialModal,
  messageTemplates = [],
  availableLabels = [],
  availableCustomTags = [],
  availableWorkflows = [], // 新增：可用的workflow列表
}) => {
  // Local state for schedule configuration
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [intervalDays, setIntervalDays] = useState(0);
  const [intervalHours, setIntervalHours] = useState(0);
  const [intervalMinutes, setIntervalMinutes] = useState(0);
  const [startTime, setStartTime] = useState('');

  // Action type state
  const [actionType, setActionType] = useState('webhook');

  // Debug: Log available labels and tags
  useEffect(() => {
    if (actionType === 'message') {
      debugLogger.log('[WorkflowModal] availableLabels:', availableLabels);
      debugLogger.log('[WorkflowModal] availableCustomTags:', availableCustomTags);
    }
  }, [actionType, availableLabels, availableCustomTags]);

  // Sync schedule state with workflow when workflow changes
  useEffect(() => {
    if (workflow?.schedule) {
      setScheduleEnabled(workflow.schedule.enabled || false);
      setIntervalDays(workflow.schedule.intervalDays || 0);
      setIntervalHours(workflow.schedule.intervalHours || 0);
      setIntervalMinutes(workflow.schedule.intervalMinutes || 0);
      setStartTime(workflow.schedule.startTime || '');
    } else {
      setScheduleEnabled(false);
      setIntervalDays(0);
      setIntervalHours(0);
      setIntervalMinutes(0);
      setStartTime('');
    }
  }, [workflow?.schedule, isOpen]);

  // Sync action type with workflow when workflow changes
  useEffect(() => {
    if (workflow?.actionType) {
      setActionType(workflow.actionType);
    } else if (workflow?.webhookUrl) {
      setActionType('webhook');
    } else {
      setActionType('webhook');
    }
  }, [workflow?.actionType, workflow?.webhookUrl, isOpen]);

  // Initialize contactFilters if not present (for editing workflows)
  useEffect(() => {
    if (actionType === 'message' && !workflow?.contactFilters) {
      setWorkflow(prev => ({
        ...prev,
        contactFilters: {
          birthdayFilter: '',
          birthdayDays: 7,
          cedFilter: '',
          cedDays: 30,
          selectedLabels: [],
          selectedTags: [],
          minAge: '',
          maxAge: ''
        }
      }));
    }
  }, [actionType, workflow?.contactFilters, setWorkflow]);

  // Handle schedule configuration changes
  const handleScheduleChange = (updates) => {
    const newSchedule = {
      enabled: updates.enabled !== undefined ? updates.enabled : scheduleEnabled,
      intervalDays: updates.intervalDays !== undefined ? updates.intervalDays : intervalDays,
      intervalHours: updates.intervalHours !== undefined ? updates.intervalHours : intervalHours,
      intervalMinutes: updates.intervalMinutes !== undefined ? updates.intervalMinutes : intervalMinutes,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      startTime: updates.startTime !== undefined ? updates.startTime : startTime
    };

    setWorkflow(prev => ({
      ...prev,
      schedule: newSchedule
    }));

    // Update local state
    if (updates.enabled !== undefined) setScheduleEnabled(updates.enabled);
    if (updates.intervalDays !== undefined) setIntervalDays(updates.intervalDays);
    if (updates.intervalHours !== undefined) setIntervalHours(updates.intervalHours);
    if (updates.intervalMinutes !== undefined) setIntervalMinutes(updates.intervalMinutes);
    if (updates.startTime !== undefined) setStartTime(updates.startTime);
  };

  // Handle action type changes
  const handleActionTypeChange = (newActionType) => {
    setActionType(newActionType);
    setWorkflow(prev => ({
      ...prev,
      actionType: newActionType,
      // Clear fields from the other type
      ...(newActionType === 'webhook' ? {
        messageTemplateId: '',
        customMessage: '',
        contactFilters: null
      } : {
        webhookUrl: '',
        credentialId: '',
        manualToken: '',
        method: 'POST',
        // Initialize contactFilters for message type
        contactFilters: prev.contactFilters || {
          birthdayFilter: '',
          birthdayDays: 7,
          cedFilter: '',
          cedDays: 30,
          selectedLabels: [],
          selectedTags: [],
          minAge: undefined,
          maxAge: undefined
        }
      })
    }));
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'create' ? t('addWorkflow') : t('editWorkflow')}
      size="lg"
      footer={
        <div className="flex gap-3">
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="btn-secondary flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('cancel')}
          </button>
          <button
            onClick={onSubmit}
            disabled={isSubmitting}
            className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting
              ? (t('saving') || 'Saving...')
              : (mode === 'create' ? t('addWorkflow') : t('save'))}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('workflowName')} *
            </label>
            <input
              type="text"
              value={workflow?.name || ''}
              onChange={(e) => setWorkflow(prev => ({ ...prev, name: e.target.value }))}
              placeholder={t('enterWorkflowName')}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('workflowLabel')} *
            </label>
            <select
              value={workflow?.label || 'frontend'}
              onChange={(e) => setWorkflow(prev => ({ ...prev, label: e.target.value }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
            >
              <option value="frontend">{t('workflowLabelFrontend') || 'Frontend'}</option>
              <option value="backend">{t('workflowLabelBackend') || 'Backend'}</option>
            </select>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('workflowLabelDescription') || 'Frontend: Visible in chat UI | Backend: Webhook only'}
            </p>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('workflowDescription')}
          </label>
          <textarea
            value={workflow?.description || ''}
            onChange={(e) => setWorkflow(prev => ({ ...prev, description: e.target.value }))}
            placeholder={t('enterWorkflowDescription')}
            className="w-full h-20 p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="relative">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('workflowIcon')}
            </label>
            <button
              type="button"
              onClick={() => setShowIconPicker(!showIconPicker)}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              <div className="flex items-center gap-2">
                <WorkflowIcon icon={workflow?.icon || 'Zap'} name={workflow?.name || 'W'} />
                <span className="text-sm">{workflow?.icon || 'Zap'}</span>
              </div>
              <ChevronDown size={16} className="text-gray-400" />
            </button>
            {showIconPicker && (
              <IconPicker
                selectedIcon={workflow?.icon || 'Zap'}
                onSelectIcon={(icon) => setWorkflow(prev => ({ ...prev, icon }))}
                onClose={() => setShowIconPicker(false)}
              />
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('workflowPriority')}
            </label>
            <input
              type="number"
              value={workflow?.priority || 0}
              onChange={(e) => setWorkflow(prev => ({ ...prev, priority: parseInt(e.target.value, 10) || 0 }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
            />
          </div>
          <div className="flex items-end">
            <label className="flex items-center space-x-3 cursor-pointer">
              <input
                type="checkbox"
                checked={workflow?.isDefault || false}
                onChange={(e) => setWorkflow(prev => ({ ...prev, isDefault: e.target.checked }))}
                className="w-4 h-4 text-wa-green focus:ring-wa-green border-gray-300 rounded focus:ring-2"
              />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('isDefault')}
              </span>
            </label>
          </div>
        </div>

        <div className="border-t border-gray-200 dark:border-gray-600 pt-4 mt-2">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('actionConfiguration')}
          </h3>

          {/* Action Type Tabs */}
          <UnifiedTabs
            tabs={[
              {
                key: 'webhook',
                label: t('webhook') || 'Webhook',
                icon: <Globe size={16} />
              },
              {
                key: 'message',
                label: t('sendMessage') || 'Send Message',
                icon: <MessageSquare size={16} />
              }
            ]}
            activeTab={actionType}
            onTabChange={handleActionTypeChange}
            style="underline"
            className="mb-4"
          />

          {/* Webhook Configuration */}
          {actionType === 'webhook' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('webhookUrl')} *
                </label>
                <input
                  type="url"
                  value={workflow?.webhookUrl || ''}
                  onChange={(e) => setWorkflow(prev => ({ ...prev, webhookUrl: e.target.value }))}
                  placeholder="https://example.com/webhook"
                  className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('authentication')}
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <select
                    value={workflow?.credentialId || ''}
                    onChange={(e) => setWorkflow(prev => ({
                      ...prev,
                      credentialId: e.target.value,
                      manualToken: e.target.value ? '' : prev.manualToken,
                    }))}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  >
                    <option value="">{t('selectCredential')}</option>
                    {credentials.map(cred => (
                      <option key={cred.id} value={cred.id}>{cred.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={onOpenCredentialModal}
                    className="btn-secondary flex items-center justify-center text-sm"
                  >
                    <Key size={14} className="mr-2" />
                    {t('newCredential')}
                  </button>
                </div>
              </div>

              {!workflow?.credentialId && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('token')} ({t('optional')})
                  </label>
                  <input
                    type="password"
                    value={workflow?.manualToken || ''}
                    onChange={(e) => setWorkflow(prev => ({ ...prev, manualToken: e.target.value }))}
                    placeholder={t('enterToken')}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('httpMethod')}
                  </label>
                  <select
                    value={workflow?.method || 'POST'}
                    onChange={(e) => setWorkflow(prev => ({ ...prev, method: e.target.value }))}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {t('contextCount')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    value={workflow?.contextCount || 0}
                    onChange={(e) => setWorkflow(prev => ({ ...prev, contextCount: parseInt(e.target.value, 10) || 0 }))}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('nextWorkflow') || 'Linked Workflow'}
                </label>
                <select
                  value={workflow?.nextWorkflowId || ''}
                  onChange={(e) => setWorkflow(prev => ({ ...prev, nextWorkflowId: e.target.value }))}
                  className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                >
                  <option value="">{t('noLinkedWorkflow') || 'No Linked Workflow'}</option>
                  {availableWorkflows
                    .filter(wf => wf.id !== workflow?.id) // 排除当前workflow
                    .map(wf => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name}
                      </option>
                    ))}
                </select>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  {t('nextWorkflowDescription') || 'Execute this workflow after the current one completes'}
                </p>
              </div>
            </div>
          )}

          {/* Message Configuration */}
          {actionType === 'message' && (
            <div className="space-y-4">
              {/* Message Source and Contact Filters - Side by Side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Left Column: Message Source & Custom Message */}
                <div className="space-y-4">
                  {/* Message Source */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      {t('messageSource') || 'Message Source'}
                    </label>
                    <select
                      value={workflow?.messageTemplateId || 'custom'}
                      onChange={(e) => {
                        if (e.target.value === 'custom') {
                          setWorkflow(prev => ({
                            ...prev,
                            messageTemplateId: '',
                            customMessage: prev.customMessage || ''
                          }));
                        } else {
                          setWorkflow(prev => ({
                            ...prev,
                            messageTemplateId: e.target.value,
                            customMessage: ''
                          }));
                        }
                      }}
                      className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                    >
                      <option value="custom">{t('customMessage') || 'Custom Message'}</option>
                      {messageTemplates?.map(template => (
                        <option key={template.id} value={template.id}>
                          {template.template || `${t('template') || 'Template'} ${template.id}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Custom Message Input - Show when custom is selected */}
                  {(!workflow?.messageTemplateId || workflow?.messageTemplateId === 'custom') && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        {t('customMessage') || 'Custom Message'}
                      </label>
                      <textarea
                        className="w-full min-h-[120px] p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                        placeholder={t('enterCustomMessage') || 'Enter your custom message...'}
                        value={workflow?.customMessage || ''}
                        onChange={(e) => setWorkflow(prev => ({ ...prev, customMessage: e.target.value }))}
                        rows={5}
                      />
                    </div>
                  )}
                </div>

                {/* Right Column: Contact Filter Configuration */}
                <div>
                <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3 flex items-center gap-2">
                  <Users size={16} />
                  {t('contactFilters') || 'Contact Filters'}
                </h4>

                <div className="space-y-4">
                  {/* Birthday and CED Filters - Same Row */}
                  <div className="grid grid-cols-2 gap-2">
                    {/* Birthday Filter */}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2">
                        <Calendar size={14} />
                        {t('birthdayFilter') || 'Birthday Filter'}
                      </label>
                      <select
                        value={workflow?.contactFilters?.birthdayFilter || ''}
                        onChange={(e) => setWorkflow(prev => ({
                          ...prev,
                          contactFilters: {
                            ...prev.contactFilters,
                            birthdayFilter: e.target.value,
                            birthdayDays: e.target.value === 'custom' ? (prev.contactFilters?.birthdayDays || 7) : undefined
                          }
                        }))}
                        className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 text-sm"
                      >
                        <option value="">{t('noFilter') || 'No Filter'}</option>
                        <option value="today">{t('today') || 'Today'}</option>
                        <option value="week">{t('thisWeek') || 'This Week'}</option>
                        <option value="month">{t('thisMonth') || 'This Month'}</option>
                        <option value="custom">{t('customDays') || 'Custom Days'}</option>
                      </select>

                      {workflow?.contactFilters?.birthdayFilter === 'custom' && (
                        <div className="mt-2">
                          <input
                            type="number"
                            min="1"
                            max="365"
                            value={workflow?.contactFilters?.birthdayDays ?? 7}
                            onChange={(e) => setWorkflow(prev => ({
                              ...prev,
                              contactFilters: {
                                ...prev.contactFilters,
                                birthdayDays: e.target.value ? parseInt(e.target.value) : 7
                              }
                            }))}
                            className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 text-sm"
                            placeholder="7"
                          />
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {t('withinDays') || 'Within X days'}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Contract Expiration Date Filter */}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2">
                        <Calendar size={14} />
                        {t('cedFilter') || 'Contract Expiration Filter'}
                      </label>
                      <select
                        value={workflow?.contactFilters?.cedFilter || ''}
                        onChange={(e) => setWorkflow(prev => ({
                          ...prev,
                          contactFilters: {
                            ...prev.contactFilters,
                            cedFilter: e.target.value,
                            cedDays: e.target.value === 'custom' ? (prev.contactFilters?.cedDays || 30) : undefined
                          }
                        }))}
                        className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 text-sm"
                      >
                        <option value="">{t('noFilter') || 'No Filter'}</option>
                        <option value="today">{t('today') || 'Today'}</option>
                        <option value="week">{t('thisWeek') || 'This Week'}</option>
                        <option value="month">{t('thisMonth') || 'This Month'}</option>
                        <option value="custom">{t('customDays') || 'Custom Days'}</option>
                      </select>

                      {workflow?.contactFilters?.cedFilter === 'custom' && (
                        <div className="mt-2">
                          <input
                            type="number"
                            min="1"
                            max="365"
                            value={workflow?.contactFilters?.cedDays ?? 30}
                            onChange={(e) => setWorkflow(prev => ({
                              ...prev,
                              contactFilters: {
                                ...prev.contactFilters,
                                cedDays: e.target.value ? parseInt(e.target.value) : 30
                              }
                            }))}
                            className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 text-sm"
                            placeholder="30"
                          />
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {t('withinDays') || 'Within X days'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* WhatsApp Labels Filter */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2">
                      <Tag size={14} />
                      {t('whatsappLabels') || 'WhatsApp Labels'}
                      {availableLabels?.length > 0 && (
                        <span className="text-xs text-gray-500 dark:text-gray-400">({availableLabels.length})</span>
                      )}
                    </label>
                    {availableLabels?.length > 0 ? (
                      <div className="space-y-2 max-h-32 overflow-y-auto border border-gray-300 dark:border-gray-600 rounded p-2">
                        {availableLabels.map(label => {
                          const labelId = label.id;
                          const isSelected = workflow?.contactFilters?.selectedLabels?.includes(labelId);
                          return (
                            <label key={labelId} className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  const currentLabels = workflow?.contactFilters?.selectedLabels || [];
                                  if (e.target.checked) {
                                    setWorkflow(prev => ({
                                      ...prev,
                                      contactFilters: {
                                        ...prev.contactFilters,
                                        selectedLabels: [...currentLabels, labelId]
                                      }
                                    }));
                                  } else {
                                    setWorkflow(prev => ({
                                      ...prev,
                                      contactFilters: {
                                        ...prev.contactFilters,
                                        selectedLabels: currentLabels.filter(id => id !== labelId)
                                      }
                                    }));
                                  }
                                }}
                                className="w-4 h-4 text-wa-green focus:ring-wa-green border-gray-300 rounded focus:ring-2"
                              />
                              <span
                                className="w-3 h-3 rounded-full flex-shrink-0"
                                style={{ backgroundColor: label.labelColor || '#3b82f6' }}
                              />
                              <span className="text-sm text-gray-700 dark:text-gray-300">
                                {label.name || labelId}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                        {t('noLabelsAvailable') || 'No WhatsApp labels available'}
                      </p>
                    )}
                  </div>

                  {/* Custom Tags Filter */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2">
                      <Tag size={14} />
                      {t('customTags') || 'Custom Tags'}
                      {availableCustomTags?.length > 0 && (
                        <span className="text-xs text-gray-500 dark:text-gray-400">({availableCustomTags.length})</span>
                      )}
                    </label>
                    {availableCustomTags?.length > 0 ? (
                      <div className="space-y-2 max-h-32 overflow-y-auto border border-gray-300 dark:border-gray-600 rounded p-2">
                        {availableCustomTags.map(tag => {
                          const isSelected = workflow?.contactFilters?.selectedTags?.includes(tag);
                          return (
                            <label key={tag} className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  const currentTags = workflow?.contactFilters?.selectedTags || [];
                                  if (e.target.checked) {
                                    setWorkflow(prev => ({
                                      ...prev,
                                      contactFilters: {
                                        ...prev.contactFilters,
                                        selectedTags: [...currentTags, tag]
                                      }
                                    }));
                                  } else {
                                    setWorkflow(prev => ({
                                      ...prev,
                                      contactFilters: {
                                        ...prev.contactFilters,
                                        selectedTags: currentTags.filter(t => t !== tag)
                                      }
                                    }));
                                  }
                                }}
                                className="w-4 h-4 text-wa-green focus:ring-wa-green border-gray-300 rounded focus:ring-2"
                              />
                              <span className="text-sm text-gray-700 dark:text-gray-300">
                                {tag}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                        {t('noTagsAvailable') || 'No custom tags available'}
                      </p>
                    )}
                  </div>

                  {/* Age Filter */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-2">
                      <Calendar size={14} />
                      {t('ageFilter') || 'Age Filter'}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                          {t('minAge') || 'Min Age'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          value={workflow?.contactFilters?.minAge ?? ''}
                          onChange={(e) => setWorkflow(prev => ({
                            ...prev,
                            contactFilters: {
                              ...prev.contactFilters,
                              minAge: e.target.value ? parseInt(e.target.value) : undefined
                            }
                          }))}
                          className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                          placeholder={t('minAge') || 'Min'}
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                          {t('maxAge') || 'Max Age'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="150"
                          value={workflow?.contactFilters?.maxAge ?? ''}
                          onChange={(e) => setWorkflow(prev => ({
                            ...prev,
                            contactFilters: {
                              ...prev.contactFilters,
                              maxAge: e.target.value ? parseInt(e.target.value) : undefined
                            }
                          }))}
                          className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                          placeholder={t('maxAge') || 'Max'}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              </div>  {/* End grid */}
            </div>
          )}

          {/* Auto Execute checkbox - for both webhook and message */}
          <div>
            <label className="flex items-center space-x-3 cursor-pointer">
              <input
                type="checkbox"
                checked={workflow?.autoExecute || false}
                onChange={(e) => setWorkflow(prev => ({ ...prev, autoExecute: e.target.checked }))}
                className="w-4 h-4 text-wa-green focus:ring-wa-green border-gray-300 rounded focus:ring-2"
              />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('autoExecute') || 'Auto Execute'}
              </span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t('autoExecuteDescription') || '当chat绑定了此workflow, 收到新消息，会自动执行'}
            </p>
          </div>

          {/* Schedule Configuration - Only for custom workflows */}
          {!workflow?.isDefault && (
            <div className="border-t border-gray-200 dark:border-gray-600 pt-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                    <Clock size={16} />
                    {t('periodicExecution') || 'Periodic Execution'}
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t('periodicExecutionDescription') || 'Configure automatic execution on schedule'}
                  </p>
                </div>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scheduleEnabled}
                    onChange={(e) => handleScheduleChange({ enabled: e.target.checked })}
                    className="w-4 h-4 text-wa-green focus:ring-wa-green border-gray-300 rounded focus:ring-2"
                  />
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('enableSchedule')}
                  </span>
                </label>
              </div>

              {scheduleEnabled && (
                <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {t('executionInterval')}
                    </label>
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                          {t('days')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={intervalDays}
                          onChange={(e) => handleScheduleChange({ intervalDays: parseInt(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-600 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                          {t('hours')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="23"
                          value={intervalHours}
                          onChange={(e) => handleScheduleChange({ intervalHours: parseInt(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-600 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
                          {t('minutes')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="59"
                          value={intervalMinutes}
                          onChange={(e) => handleScheduleChange({ intervalMinutes: parseInt(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-600 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                        />
                      </div>
                    </div>

                    {/* Interval preview */}
                    {(intervalDays > 0 || intervalHours > 0 || intervalMinutes > 0) && (
                      <div className="text-xs text-gray-600 dark:text-gray-400 mt-2">
                        {t('nextRunIn')}: {formatInterval(
                          (intervalDays || 0) * 24 * 60 +
                          (intervalHours || 0) * 60 +
                          (intervalMinutes || 0)
                        )}
                      </div>
                    )}
                  </div>

                  {/* Start Time Configuration */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {t('startTime')}
                    </label>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => handleScheduleChange({ startTime: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-600 dark:text-gray-100 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                    />
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      {t('startTimeHelp')}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </Modal>
  )};

  // Helper function to format interval
  function formatInterval(minutes) {
    if (minutes >= 1440) {
      const days = Math.floor(minutes / 1440);
      const remainingHours = Math.floor((minutes % 1440) / 60);
      if (remainingHours > 0) {
        return `${days} ${days === 1 ? 'day' : 'days'} and ${remainingHours} ${remainingHours === 1 ? 'hour' : 'hours'}`;
      }
      return `${days} ${days === 1 ? 'day' : 'days'}`;
    } else if (minutes >= 60) {
      const hours = Math.floor(minutes / 60);
      const remainingMinutes = minutes % 60;
      if (remainingMinutes > 0) {
        return `${hours} ${hours === 1 ? 'hour' : 'hours'} and ${remainingMinutes} ${remainingMinutes === 1 ? 'minute' : 'minutes'}`;
      }
      return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    } else {
      return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    }
  }

  export default WorkflowModal;
