import { describe, it, expect } from 'vitest';

import {
  buildActionData,
  buildWorkflowPayload,
  getAutoExecuteStatus,
  getNextRunTime,
  getScheduleStatus,
  initialWorkflowState,
  parseActionData,
  validateWorkflowFields,
} from '../../src/pages/Workflows/utils/workflowHelpers';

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
    const json = JSON.stringify({ autoExecute: true, actionId: 'act-1' });
    const result = parseActionData(json);
    expect(result.autoExecute).toBe(true);
    expect(result.actionId).toBe('act-1');
  });
});

describe('workflowHelpers - buildActionData', () => {
  it('builds basic webhook action data', () => {
    const workflow = { actionType: 'webhook', actionId: 'act-1', contextCount: 3, autoExecute: false };
    const data = buildActionData(workflow);
    expect(data.actionId).toBe('act-1');
    expect(data.contextCount).toBe(3);
    expect(data.autoExecute).toBe(false);
  });

  it('defaults contextCount to 0 for NaN', () => {
    const workflow = { actionType: 'webhook', actionId: 'act-1', contextCount: 'abc' };
    expect(buildActionData(workflow).contextCount).toBe(0);
  });

  it('holds no address, method, key or token', () => {
    const workflow = { actionType: 'webhook', actionId: 'act-1', webhookUrl: 'http://x.com', method: 'PUT', credentialId: 'c1', manualToken: 't1' };
    expect(buildActionData(workflow)).toEqual({ autoExecute: false, actionId: 'act-1', contextCount: 0 });
  });

  it('includes nextWorkflowId when present', () => {
    const workflow = { actionType: 'webhook', actionId: 'act-1', contextCount: 0, nextWorkflowId: 'next-1' };
    expect(buildActionData(workflow).nextWorkflowId).toBe('next-1');
  });

  it('builds message action with template', () => {
    const workflow = { actionType: 'message', messageTemplateId: 'tmpl-1', autoExecute: true };
    const data = buildActionData(workflow);
    expect(data.messageTemplateId).toBe('tmpl-1');
    expect(data).not.toHaveProperty('actionId');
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
      actionType: 'webhook', actionId: 'act-1', contextCount: 0, autoExecute: false,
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
      actionType: 'webhook', actionId: 'act-1', contextCount: 0, autoExecute: false,
      schedule: { enabled: true, intervalDays: 0, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC', startTime: '' },
    };
    const data = buildActionData(workflow);
    expect(data.schedule).toBeUndefined();
  });

  it('disables schedule when previously enabled', () => {
    const workflow = {
      actionType: 'webhook', actionId: 'act-1', contextCount: 0, autoExecute: false,
      schedule: { enabled: false, intervalDays: 0, intervalHours: 0, intervalMinutes: 0, timezone: 'UTC' },
    };
    const currentAction = JSON.stringify({ schedule: { enabled: true } });
    const data = buildActionData(workflow, currentAction);
    expect(data.schedule.enabled).toBe(false);
  });

  it('does not add disable schedule if it was never enabled', () => {
    const workflow = {
      actionType: 'webhook', actionId: 'act-1', contextCount: 0, autoExecute: false,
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
      actionId: 'act-1', contextCount: 3, autoExecute: true,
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
    const workflow = { name: '', label: 'frontend', actionType: 'webhook', actionId: 'act-1' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('fails when label is empty', () => {
    const workflow = { name: 'W', label: '   ', actionType: 'webhook', actionId: 'act-1' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('fails without an action for an integration flow', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'webhook', actionId: '' };
    expect(validateWorkflowFields(workflow, warning, t)).toBe(false);
  });

  it('passes for valid webhook workflow', () => {
    const workflow = { name: 'W', label: 'L', actionType: 'webhook', actionId: 'act-1' };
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
