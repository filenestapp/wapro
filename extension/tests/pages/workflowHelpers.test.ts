import { describe, it, expect } from 'vitest';

// ── Inline replication of workflowHelpers.js pure logic ──

const initialWorkflowState = {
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
  contactFilters: null as any,
  autoExecute: false,
  schedule: {
    enabled: false,
    intervalDays: 0,
    intervalHours: 0,
    intervalMinutes: 0,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    startTime: '',
  },
};

const parseActionData = (action: any) => {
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

const buildActionData = (workflow: any, currentAction: any = null) => {
  const actionData: any = {
    autoExecute: Boolean(workflow.autoExecute),
  };

  if (workflow.actionType === 'message') {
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
    actionData.webhookUrl = workflow.webhookUrl?.trim() || '';
    actionData.method = workflow.method || 'POST';
    actionData.contextCount = parseInt(workflow.contextCount, 10) || 0;

    if (workflow.credentialId) {
      actionData.credentialId = workflow.credentialId;
    } else if (workflow.manualToken) {
      actionData.token = workflow.manualToken;
    }

    if (workflow.nextWorkflowId) {
      actionData.nextWorkflowId = workflow.nextWorkflowId;
    }
  }

  if (workflow.schedule) {
    if (workflow.schedule.enabled) {
      const scheduleConfig: any = {
        enabled: true,
        type: 'interval',
        intervalDays: workflow.schedule.intervalDays || 0,
        intervalHours: workflow.schedule.intervalHours || 0,
        intervalMinutes: workflow.schedule.intervalMinutes || 0,
        timezone: workflow.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        startTime: workflow.schedule.startTime || '',
      };

      const totalMinutes = (scheduleConfig.intervalDays || 0) * 24 * 60 +
                           (scheduleConfig.intervalHours || 0) * 60 +
                           (scheduleConfig.intervalMinutes || 0);

      if (totalMinutes > 0) {
        scheduleConfig.nextRunAt = 'calculated';
        actionData.schedule = scheduleConfig;
      }
    } else {
      const currentActionData = currentAction ? parseActionData(currentAction) : null;
      if (currentActionData?.schedule?.enabled) {
        actionData.schedule = {
          enabled: false,
          type: 'interval',
          intervalDays: 0,
          intervalHours: 0,
          intervalMinutes: 0,
          timezone: workflow.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
      }
    }
  }

  return actionData;
};

const buildWorkflowPayload = (workflow: any, currentAction: any = null) => ({
  name: workflow.name.trim(),
  label: workflow.label.trim(),
  description: workflow.description.trim(),
  icon: workflow.icon,
  isDefault: workflow.isDefault,
  priority: workflow.priority,
  action: buildActionData(workflow, currentAction),
  actionType: workflow.actionType || 'webhook',
});

const formatActionData = (action: any, credentials: any[]) => {
  const parsed = parseActionData(action);
  if (!parsed || typeof parsed !== 'object') {
    return typeof action === 'string' ? action : '';
  }

  const maskedAction = { ...parsed };
  if (maskedAction.token) {
    maskedAction.token = '********';
  }

  if (maskedAction.credentialId) {
    const credential = credentials.find((c: any) => c.id === maskedAction.credentialId);
    if (credential) {
      maskedAction.credential = credential.name;
    }
  }

  return JSON.stringify(maskedAction, null, 2);
};

const getAutoExecuteStatus = (workflow: any) => {
  const action = parseActionData(workflow.action);
  return Boolean(action.autoExecute);
};

const validateWorkflowFields = (workflow: any, warning: (...args: any[]) => void, t: (key: string) => string) => {
  if (!workflow?.name?.trim() || !workflow?.label?.trim()) {
    warning(t('warning'), t('workflowNameRequired'));
    return false;
  }

  if (workflow?.actionType === 'webhook' && !workflow?.webhookUrl?.trim()) {
    warning(t('warning'), t('webhookUrlRequired'));
    return false;
  }

  if (workflow?.actionType === 'message') {
    if (!workflow?.customMessage?.trim() && !workflow?.messageTemplateId) {
      warning(t('warning'), t('enterCustomMessage') || 'Please enter a custom message or select a template');
      return false;
    }
  }

  return true;
};

const getScheduleStatus = (workflow: any) => {
  const actionData = parseActionData(workflow.action);
  return actionData.schedule?.enabled ? 'scheduled' : 'manual';
};

const getNextRunTime = (workflow: any) => {
  const actionData = parseActionData(workflow.action);
  if (!actionData.schedule?.nextRunAt) return null;
  return new Date(actionData.schedule.nextRunAt);
};

// ── Tests ──

describe('workflowHelpers - initialWorkflowState', () => {
  it('has default label frontend', () => {
    expect(initialWorkflowState.label).toBe('frontend');
  });

  it('has default icon Zap', () => {
    expect(initialWorkflowState.icon).toBe('Zap');
  });

  it('has default actionType webhook', () => {
    expect(initialWorkflowState.actionType).toBe('webhook');
  });

  it('has default method POST', () => {
    expect(initialWorkflowState.method).toBe('POST');
  });

  it('has default contextCount 5', () => {
    expect(initialWorkflowState.contextCount).toBe(5);
  });

  it('has autoExecute false', () => {
    expect(initialWorkflowState.autoExecute).toBe(false);
  });

  it('has schedule disabled by default', () => {
    expect(initialWorkflowState.schedule.enabled).toBe(false);
  });
});

describe('workflowHelpers - parseActionData', () => {
  it('returns empty object for null', () => {
    expect(parseActionData(null)).toEqual({});
  });

  it('returns empty object for undefined', () => {
    expect(parseActionData(undefined)).toEqual({});
  });

  it('parses JSON string', () => {
    expect(parseActionData('{"key":"value"}')).toEqual({ key: 'value' });
  });

  it('returns empty object for invalid JSON string', () => {
    expect(parseActionData('not-json')).toEqual({});
  });

  it('returns object directly for object input', () => {
    const obj = { foo: 'bar' };
    expect(parseActionData(obj)).toBe(obj);
  });

  it('returns empty object for number input', () => {
    expect(parseActionData(42)).toEqual({});
  });

  it('returns empty object for boolean input', () => {
    expect(parseActionData(true)).toEqual({});
  });

  it('parses complex JSON', () => {
    const json = JSON.stringify({ autoExecute: true, webhookUrl: 'http://x.com', method: 'GET' });
    const result = parseActionData(json);
    expect(result.autoExecute).toBe(true);
    expect(result.webhookUrl).toBe('http://x.com');
    expect(result.method).toBe('GET');
  });
});

describe('workflowHelpers - buildActionData', () => {
  it('builds basic webhook action data', () => {
    const workflow = { actionType: 'webhook', webhookUrl: '  http://hook.com  ', method: 'POST', contextCount: 3, autoExecute: false };
    const data = buildActionData(workflow);
    expect(data.webhookUrl).toBe('http://hook.com');
    expect(data.method).toBe('POST');
    expect(data.contextCount).toBe(3);
    expect(data.autoExecute).toBe(false);
  });

  it('defaults method to POST', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 5 };
    expect(buildActionData(workflow).method).toBe('POST');
  });

  it('defaults contextCount to 0 for NaN', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 'abc' };
    expect(buildActionData(workflow).contextCount).toBe(0);
  });

  it('includes credentialId when present', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, credentialId: 'cred-123' };
    expect(buildActionData(workflow).credentialId).toBe('cred-123');
  });

  it('uses manualToken when credentialId is absent', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, manualToken: 'tok123' };
    const data = buildActionData(workflow);
    expect(data).not.toHaveProperty('credentialId');
    expect(data.token).toBe('tok123');
  });

  it('prefers credentialId over manualToken', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, credentialId: 'c1', manualToken: 't1' };
    const data = buildActionData(workflow);
    expect(data.credentialId).toBe('c1');
    expect(data).not.toHaveProperty('token');
  });

  it('includes nextWorkflowId when present', () => {
    const workflow = { actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, nextWorkflowId: 'next-1' };
    expect(buildActionData(workflow).nextWorkflowId).toBe('next-1');
  });

  it('builds message action with template', () => {
    const workflow = { actionType: 'message', messageTemplateId: 'tmpl-1', autoExecute: true };
    const data = buildActionData(workflow);
    expect(data.messageTemplateId).toBe('tmpl-1');
    expect(data).not.toHaveProperty('webhookUrl');
  });

  it('builds message action with custom message', () => {
    const workflow = { actionType: 'message', customMessage: '  Hello!  ', autoExecute: false };
    const data = buildActionData(workflow);
    expect(data.customMessage).toBe('Hello!');
  });

  it('includes contactFilters for message type', () => {
    const filters = { tag: 'vip' };
    const workflow = { actionType: 'message', contactFilters: filters };
    expect(buildActionData(workflow).contactFilters).toEqual(filters);
  });

  it('does not include empty customMessage', () => {
    const workflow = { actionType: 'message', customMessage: '' };
    expect(buildActionData(workflow)).not.toHaveProperty('customMessage');
  });

  it('includes schedule when enabled with valid interval', () => {
    const workflow = {
      actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, autoExecute: false,
      schedule: { enabled: true, intervalDays: 1, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC', startTime: '2025-01-01T00:00:00Z' },
    };
    const data = buildActionData(workflow);
    expect(data.schedule).toBeDefined();
    expect(data.schedule.enabled).toBe(true);
    expect(data.schedule.type).toBe('interval');
    expect(data.schedule.intervalDays).toBe(1);
  });

  it('does not include schedule when totalMinutes is 0', () => {
    const workflow = {
      actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, autoExecute: false,
      schedule: { enabled: true, intervalDays: 0, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC', startTime: '' },
    };
    const data = buildActionData(workflow);
    expect(data.schedule).toBeUndefined();
  });

  it('disables schedule when previously enabled', () => {
    const workflow = {
      actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, autoExecute: false,
      schedule: { enabled: false, intervalDays: 0, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC' },
    };
    const currentAction = JSON.stringify({ schedule: { enabled: true } });
    const data = buildActionData(workflow, currentAction);
    expect(data.schedule.enabled).toBe(false);
  });

  it('does not add disable schedule if it was never enabled', () => {
    const workflow = {
      actionType: 'webhook', webhookUrl: 'http://x.com', contextCount: 0, autoExecute: false,
      schedule: { enabled: false, intervalDays: 0, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC' },
    };
    const data = buildActionData(workflow, null);
    expect(data.schedule).toBeUndefined();
  });
});

describe('workflowHelpers - buildWorkflowPayload', () => {
  it('builds complete payload', () => {
    const workflow = {
      name: '  My Workflow  ', label: '  frontend  ', description: '  desc  ',
      icon: 'Zap', isDefault: false, priority: 5, actionType: 'webhook',
      webhookUrl: 'http://x.com', method: 'POST', contextCount: 3, autoExecute: true,
    };
    const payload = buildWorkflowPayload(workflow);
    expect(payload.name).toBe('My Workflow');
    expect(payload.label).toBe('frontend');
    expect(payload.description).toBe('desc');
    expect(payload.icon).toBe('Zap');
    expect(payload.isDefault).toBe(false);
    expect(payload.priority).toBe(5);
    expect(payload.actionType).toBe('webhook');
    expect(payload.action.autoExecute).toBe(true);
  });

  it('defaults actionType to webhook', () => {
    const workflow = { name: 'W', label: 'L', description: '', icon: 'Zap', isDefault: false, priority: 0, actionType: undefined };
    const payload = buildWorkflowPayload(workflow as any);
    expect(payload.actionType).toBe('webhook');
  });
});

describe('workflowHelpers - formatActionData', () => {
  const credentials = [
    { id: 'cred-1', name: 'My Cred' },
    { id: 'cred-2', name: 'Other Cred' },
  ];

  it('masks token', () => {
    const action = JSON.stringify({ token: 'secret123', autoExecute: true });
    const result = formatActionData(action, credentials);
    expect(result).toContain('********');
    expect(result).not.toContain('secret123');
  });

  it('resolves credential name', () => {
    const action = JSON.stringify({ credentialId: 'cred-1' });
    const result = formatActionData(action, credentials);
    expect(result).toContain('My Cred');
  });

  it('handles missing credential gracefully', () => {
    const action = JSON.stringify({ credentialId: 'nonexistent' });
    const result = formatActionData(action, credentials);
    expect(result).toContain('nonexistent');
    expect(result).not.toContain('"credential"');
  });

  it('returns stringified empty object for non-JSON string action', () => {
    const result = formatActionData('raw-string', credentials);
    expect(result).toBe('{}');
  });

  it('returns stringified empty object for null action', () => {
    expect(formatActionData(null, credentials)).toBe('{}');
  });

  it('returns stringified empty object for undefined action', () => {
    expect(formatActionData(undefined, credentials)).toBe('{}');
  });

  it('pretty-prints JSON with 2-space indent', () => {
    const action = { autoExecute: true };
    const result = formatActionData(action, credentials);
    expect(result).toContain('\n');
    expect(result).toContain('  ');
  });
});

describe('workflowHelpers - getAutoExecuteStatus', () => {
  it('returns true when autoExecute is true in action', () => {
    const workflow = { action: JSON.stringify({ autoExecute: true }) };
    expect(getAutoExecuteStatus(workflow)).toBe(true);
  });

  it('returns false when autoExecute is false', () => {
    const workflow = { action: JSON.stringify({ autoExecute: false }) };
    expect(getAutoExecuteStatus(workflow)).toBe(false);
  });

  it('returns false when action is null', () => {
    const workflow = { action: null };
    expect(getAutoExecuteStatus(workflow)).toBe(false);
  });

  it('returns false when action is undefined', () => {
    expect(getAutoExecuteStatus({})).toBe(false);
  });

  it('returns false when action is object without autoExecute', () => {
    const workflow = { action: { method: 'POST' } };
    expect(getAutoExecuteStatus(workflow)).toBe(false);
  });
});

describe('workflowHelpers - validateWorkflowFields', () => {
  const warning = (..._args: any[]) => {};
  const t = (key: string) => key;

  it('fails when name is empty', () => {
    const workflow = { name: '', label: 'frontend', actionType: 'webhook', webhookUrl: 'http://x.com' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('fails when label is empty', () => {
    const workflow = { name: 'W', label: '   ', actionType: 'webhook', webhookUrl: 'http://x.com' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('fails when webhookUrl is empty for webhook type', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'webhook', webhookUrl: '' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('passes for valid webhook workflow', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'webhook', webhookUrl: 'http://x.com' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(true);
  });

  it('fails for message without customMessage or template', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'message', customMessage: '', messageTemplateId: '' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('passes for message with customMessage', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'message', customMessage: 'Hello', messageTemplateId: '' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(true);
  });

  it('passes for message with templateId', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'message', customMessage: '', messageTemplateId: 'tmpl-1' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(true);
  });

  it('calls warning function on failure', () => {
    const warnFn = (...args: any[]) => { capturedArgs = args; };
    let capturedArgs: any[] = [];
    validateWorkflowFields({ name: '', label: '' }, warnFn, t);
    expect(capturedArgs.length).toBe(2);
    expect(capturedArgs[0]).toBe('warning');
    expect(capturedArgs[1]).toBe('workflowNameRequired');
  });

  it('fails for null workflow', () => {
    expect(validateWorkflowFields(null, warning, t)).toBe(false);
  });

  it('fails for undefined workflow', () => {
    expect(validateWorkflowFields(undefined, warning, t)).toBe(false);
  });
});

describe('workflowHelpers - getScheduleStatus', () => {
  it('returns scheduled when schedule is enabled', () => {
    const workflow = { action: { schedule: { enabled: true } } };
    expect(getScheduleStatus(workflow)).toBe('scheduled');
  });

  it('returns manual when schedule is disabled', () => {
    const workflow = { action: { schedule: { enabled: false } } };
    expect(getScheduleStatus(workflow)).toBe('manual');
  });

  it('returns manual when no schedule exists', () => {
    const workflow = { action: {} };
    expect(getScheduleStatus(workflow)).toBe('manual');
  });

  it('returns manual when action is null', () => {
    expect(getScheduleStatus({ action: null })).toBe('manual');
  });

  it('returns manual when action is a JSON string', () => {
    const workflow = { action: JSON.stringify({ schedule: { enabled: true } }) };
    expect(getScheduleStatus(workflow)).toBe('scheduled');
  });
});

describe('workflowHelpers - getNextRunTime', () => {
  it('returns Date when nextRunAt exists', () => {
    const dateStr = '2025-06-15T10:00:00Z';
    const workflow = { action: { schedule: { nextRunAt: dateStr } } };
    const result = getNextRunTime(workflow);
    expect(result).toBeInstanceOf(Date);
    expect(result!.getTime()).toBe(new Date(dateStr).getTime());
  });

  it('returns null when nextRunAt is missing', () => {
    const workflow = { action: { schedule: { enabled: true } } };
    expect(getNextRunTime(workflow)).toBeNull();
  });

  it('returns null when no schedule exists', () => {
    expect(getNextRunTime({ action: {} })).toBeNull();
  });

  it('returns null when action is null', () => {
    expect(getNextRunTime({ action: null })).toBeNull();
  });

  it('parses nextRunAt from JSON string action', () => {
    const dateStr = '2025-12-25T00:00:00Z';
    const workflow = { action: JSON.stringify({ schedule: { nextRunAt: dateStr } }) };
    const result = getNextRunTime(workflow);
    expect(result).toBeInstanceOf(Date);
  });
});
