import workflowSchedulerService from '../../../services/workflowSchedulerService';

export const initialWorkflowState = {
  name: '',
  label: 'frontend',
  description: '',
  icon: 'Zap',
  isDefault: false,
  priority: 0,
  actionType: 'webhook',
  webhookUrl: '',
  credentialId: '',
  manualToken: '',
  method: 'POST',
  contextCount: 5,
  messageTemplateId: '',
  customMessage: '',
  contactFilters: null,
  autoExecute: false,
  schedule: {
    enabled: false,
    intervalDays: 0,
    intervalHours: 0,
    intervalMinutes: 0,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    startTime: ''
  }
};

export const parseActionData = (action) => {
  if (!action) return {};
  if (typeof action === 'string') {
    try {
      return JSON.parse(action);
    } catch (err) {
      return {};
    }
  }
  if (typeof action === 'object' && action !== null) {
    return action;
  }
  return {};
};

export const buildActionData = (workflow, currentAction = null) => {
  const actionData = {
    autoExecute: Boolean(workflow.autoExecute),
  };

  // Handle action type specific configuration
  if (workflow.actionType === 'workflowGraph') {
    // Steps live in the flow chart; keep them when other fields are saved here.
    const current = currentAction ? parseActionData(currentAction) : {};
    if (current.workflowGraph) actionData.workflowGraph = current.workflowGraph;
    if (current.nextWorkflowId) actionData.nextWorkflowId = current.nextWorkflowId;
  } else if (workflow.actionType === 'message') {
    // Message type configuration
    if (workflow.messageTemplateId) {
      actionData.messageTemplateId = workflow.messageTemplateId;
    }
    if (workflow.customMessage) {
      actionData.customMessage = workflow.customMessage.trim();
    }
    if (workflow.contactFilters) {
      actionData.contactFilters = workflow.contactFilters;
    }
  } else {
    // Webhook type configuration (default)
    actionData.webhookUrl = workflow.webhookUrl?.trim() || '';
    actionData.method = workflow.method || 'POST';
    actionData.contextCount = parseInt(workflow.contextCount, 10) || 0;

    if (workflow.credentialId) {
      actionData.credentialId = workflow.credentialId;
    } else if (workflow.manualToken) {
      actionData.token = workflow.manualToken;
    }

    // Add linked workflow
    if (workflow.nextWorkflowId) {
      actionData.nextWorkflowId = workflow.nextWorkflowId;
    }
  }

  // Handle schedule configuration
  if (workflow.schedule) {
    if (workflow.schedule.enabled) {
      // Schedule is being enabled
      const scheduleConfig = {
        enabled: true,
        type: 'interval',
        intervalDays: workflow.schedule.intervalDays || 0,
        intervalHours: workflow.schedule.intervalHours || 0,
        intervalMinutes: workflow.schedule.intervalMinutes || 0,
        timezone: workflow.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        startTime: workflow.schedule.startTime || ''
      };

      // Only add schedule if it has a valid interval
      const totalMinutes = (scheduleConfig.intervalDays || 0) * 24 * 60 +
                           (scheduleConfig.intervalHours || 0) * 60 +
                           (scheduleConfig.intervalMinutes || 0);

      if (totalMinutes > 0) {
        // Calculate next run time for the scheduler using workflowSchedulerService
        scheduleConfig.nextRunAt = workflowSchedulerService.calculateNextRun(scheduleConfig);
        actionData.schedule = scheduleConfig;
      }
    } else {
      // Schedule is being disabled - check if it was previously enabled
      const currentActionData = currentAction ? parseActionData(currentAction) : null;
      if (currentActionData?.schedule?.enabled) {
        // Explicitly disable the schedule
        actionData.schedule = {
          enabled: false,
          type: 'interval',
          intervalDays: 0,
          intervalHours: 0,
          intervalMinutes: 0,
          timezone: workflow.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
        };
      }
    }
  }

  return actionData;
};

export const buildWorkflowPayload = (workflow, currentAction = null) => ({
  name: workflow.name.trim(),
  label: workflow.label.trim(),
  description: workflow.description.trim(),
  icon: workflow.icon,
  isDefault: workflow.isDefault,
  priority: workflow.priority,
  action: buildActionData(workflow, currentAction),
  actionType: workflow.actionType || 'webhook',
});

export const formatActionData = (action, credentials) => {
  const parsed = parseActionData(action);
  if (!parsed || typeof parsed !== 'object') {
    return typeof action === 'string' ? action : '';
  }

  const maskedAction = { ...parsed };
  if (maskedAction.token) {
    maskedAction.token = '********';
  }

  if (maskedAction.credentialId) {
    const credential = credentials.find(c => c.id === maskedAction.credentialId);
    if (credential) {
      maskedAction.credential = credential.name;
    }
  }

  return JSON.stringify(maskedAction, null, 2);
};

export const getAutoExecuteStatus = (workflow) => {
  const action = parseActionData(workflow.action);
  return Boolean(action.autoExecute);
};

export const validateWorkflowFields = (workflow, warning, t) => {
  if (!workflow?.name?.trim() || !workflow?.label?.trim()) {
    warning(t('warning'), t('workflowNameRequired'));
    return false;
  }

  // Only validate webhookUrl for webhook action type
  if (workflow?.actionType === 'webhook' && !workflow?.webhookUrl?.trim()) {
    warning(t('warning'), t('webhookUrlRequired'));
    return false;
  }

  // For message action type, validate required fields
  if (workflow?.actionType === 'message') {
    // Must have either custom message or template selected
    if (!workflow?.customMessage?.trim() && !workflow?.messageTemplateId) {
      warning(t('warning'), t('enterCustomMessage') || 'Please enter a custom message or select a template');
      return false;
    }
  }

  return true;
};

/**
 * Get schedule status of a workflow
 * @param {Object} workflow - Workflow object
 * @returns {string} - 'scheduled' or 'manual'
 */
export const getScheduleStatus = (workflow) => {
  const actionData = parseActionData(workflow.action);
  return actionData.schedule?.enabled ? 'scheduled' : 'manual';
};

/**
 * Get next run time for a scheduled workflow
 * @param {Object} workflow - Workflow object
 * @returns {Date|null} - Next run date or null if not scheduled
 */
export const getNextRunTime = (workflow) => {
  const actionData = parseActionData(workflow.action);
  if (!actionData.schedule?.nextRunAt) return null;
  return new Date(actionData.schedule.nextRunAt);
};
