import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  TRIGGERS,
  applyTrigger,
  describeAudience,
  flowSentence,
  flowTrigger,
  flowType,
  groupFlows,
} from '../../src/pages/Workflows/utils/flowSentences';
import FlowRow from '../../src/pages/Workflows/components/FlowRow';
import { buildActionData } from '../../src/pages/Workflows/utils/workflowHelpers';

// Returns the key with its variables, so tests check meaning, not wording.
const t = (key, vars) => (vars ? `${key}(${Object.values(vars).join('|')})` : key);

describe('flowTrigger and applyTrigger', () => {
  it('reads the stored fields', () => {
    expect(flowTrigger({ label: 'frontend' })).toBe('manual');
    expect(flowTrigger({ label: 'backend' })).toBe('backend');
    expect(flowTrigger({ label: 'backend', schedule: { enabled: true } })).toBe('schedule');
  });

  it('writes them back and keeps the schedule interval', () => {
    const form = { label: 'frontend', schedule: { enabled: false, intervalDays: 1 } };
    expect(applyTrigger(form, 'schedule')).toMatchObject({ label: 'frontend', schedule: { enabled: true, intervalDays: 1 } });
    expect(applyTrigger(form, 'backend')).toMatchObject({ label: 'backend', schedule: { enabled: false } });
    for (const trigger of TRIGGERS) {
      const applied = applyTrigger(form, trigger);
      expect(flowTrigger({ ...applied, schedule: applied.schedule })).toBe(trigger);
    }
  });
});

describe('describeAudience', () => {
  it('says every personal contact when nothing is filtered', () => {
    expect(describeAudience(null, t)).toBe('fpWhoEveryone');
    expect(describeAudience({ selectedTags: [], birthdayFilter: '' }, t)).toBe('fpWhoEveryone');
  });

  it('joins the conditions', () => {
    const text = describeAudience({ birthdayFilter: 'today', selectedTags: ['VIP', 'Lead'], minAge: 18 }, t);
    expect(text).toBe('fpWhoSome(fpWhoBirthday_todayfpAndfpWhoTagged(VIParListSeparatorLead)fpAndfpWhoAgeFrom(18))');
  });
});

it('says that nobody is reached by labels of WhatsApp that a flow chose before', () => {
  expect(describeAudience({ selectedTags: ['VIP'], selectedLabels: ['3'] }, t)).toBe('fpWhoNobody');
  expect(describeAudience({ selectedLabels: [] }, t)).toBe('fpWhoEveryone');
});

describe('flowSentence', () => {
  it('describes a scheduled birthday message', () => {
    const flow = {
      label: 'frontend',
      actionType: 'message',
      action: JSON.stringify({ messageTemplateId: 'tpl1', contactFilters: { birthdayFilter: 'today' }, schedule: { enabled: true, intervalDays: 1, nextRunAt: '2026-12-16T03:16:00Z' } }),
    };
    const sentence = flowSentence(flow, t, { templateName: () => '生日快乐' });
    expect(sentence.trigger).toBe('schedule');
    expect(sentence.when).toBe('fpWhenSchedule(arDays(1))');
    expect(sentence.then).toBe('fpDoMessage(fpWhoSome(fpWhoBirthday_today)|fpQuoted(生日快乐))');
    expect(sentence.nextRunAt).toBeInstanceOf(Date);
  });

  it('names the integration action and the linked flow', () => {
    const flow = { label: 'frontend', actionType: 'webhook', action: { actionId: 'act-1', contextCount: 5, nextWorkflowId: 'w2' } };
    const sentence = flowSentence(flow, t, { actionName: (id) => (id === 'act-1' ? 'Find order' : '') });
    expect(sentence.then).toBe('fpDoAction(fpQuoted(Find order))');
    expect(sentence.nextWorkflowId).toBe('w2');
    expect(flowSentence(flow, t).then).toBe('fpDoAction(fpQuoted(fpUnknownAction))');
    expect(flowSentence({ action: { contextCount: 5 } }, t).then).toBe('fpDoNoAction');
  });

  it('counts flow-chart steps without start and end', () => {
    const flow = { actionType: 'workflowGraph', action: { workflowGraph: { nodes: [{ type: 'start' }, { type: 'webhook' }, { type: 'confirm' }, { type: 'end' }] } } };
    expect(flowSentence(flow, t).then).toBe('fpDoGraph(2)');
  });
});

describe('the row of a scheduled Flow', () => {
  const text = (changes) => {
    const workflow = { id: 'w', name: 'W', action: { customMessage: 'Hi', schedule: { enabled: true, intervalDays: 1, ...changes } } };
    return render(React.createElement(FlowRow, { workflow, sentence: flowSentence(workflow, t), onOpen: () => {}, t })).container.textContent;
  };

  it('says why the last run was not completed', () => {
    expect(text({ lastError: 'It waits' })).toContain('fpLastRunError(It waits)');
    expect(text({ lastError: null })).not.toContain('fpLastRunError');
    // Still running, or turned off.
    expect(text({ lastError: 'It waits', lastClaimId: 'c' })).not.toContain('fpLastRunError');
    expect(text({ lastError: 'It waits', enabled: false })).not.toContain('fpLastRunError');
  });
});

describe('a run that was skipped after a late one', () => {
  const schedule = { enabled: true, intervalDays: 1, startTime: '09:00', lastRunAt: '2030-01-08T08:00:00', nextRunAt: '2030-01-09T09:00:00' };
  const text = (changes) => {
    const workflow = { id: 'w', name: 'W', action: { customMessage: 'Hi', schedule: { ...schedule, ...changes } } };
    return render(React.createElement(FlowRow, { workflow, sentence: flowSentence(workflow, t), onOpen: () => {}, t })).container.textContent;
  };

  it('is shown with the time of both', () => {
    const time = (value) => new Date(value).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    expect(text({ skippedRunAt: '2030-01-08T09:00:00' })).toContain(`fpSkippedRun(${time('2030-01-08T09:00:00')}|${time('2030-01-08T08:00:00')})`);
    expect(text({})).not.toContain('fpSkippedRun');
    expect(text({ enabled: false, skippedRunAt: '2030-01-08T09:00:00' })).not.toContain('fpSkippedRun');
  });

  it('is not shown without the time of the late one', () => {
    expect(text({ skippedRunAt: '2030-01-08T09:00:00', lastRunAt: undefined })).not.toContain('fpSkippedRun');
  });
});

describe('saving a scheduled Flow', () => {
  // A Monday of the past, so the next time is over too.
  const past = '2020-01-06T09:00:00.000Z';
  const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const schedule = {
    enabled: true, type: 'interval', intervalDays: 7, intervalHours: 0, intervalMinutes: 0, startTime: '09:00', timezone: 'UTC',
    nextRunAt: future, lastRunAt: past, lateRunAt: past, lastClaimId: 'c', runCount: 4, lastError: 'It waits',
  };
  const save = (changes, stored = {}) => buildActionData(
    { actionType: 'message', customMessage: 'Hi', schedule: { ...schedule, ...changes } },
    JSON.stringify({ schedule: { ...schedule, ...stored } }),
  ).schedule;

  it('keeps when it runs, and its runs, if the times stay the same', () => {
    expect(save({ nextRunAt: past })).toEqual(schedule);
    // Its time is over and it has not run yet: it runs late, as without saving.
    expect(save({}, { nextRunAt: past })).toEqual({ ...schedule, nextRunAt: past });
  });

  it('forgets the error of the last run, but not during a run', () => {
    const saved = save({}, { lastClaimId: undefined, failureCount: 2 });
    expect(saved).toMatchObject({ nextRunAt: future, lateRunAt: past, runCount: 4, lastError: null, failureCount: 0 });
  });

  it.each([
    ['is turned on again', {}, { enabled: false, nextRunAt: past }],
    ['has another start time', { startTime: '10:00' }, { nextRunAt: past }],
    ['has another interval', { intervalDays: 14 }, { nextRunAt: past }],
    ['has other hours', { intervalHours: 5 }, { nextRunAt: past }],
    ['has other minutes', { intervalMinutes: 5 }, { nextRunAt: past }],
    ['has no next time', {}, { nextRunAt: null }],
  ])('starts anew when it %s, and does not make up for the past', (_, changes, stored) => {
    const saved = save(changes, stored);
    expect(new Date(saved.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(saved.nextRunAt).toISOString()).not.toBe(future);
    expect(saved).not.toHaveProperty('lateRunAt');
    expect(saved).not.toHaveProperty('lastClaimId');
  });
});

describe('flowType', () => {
  it('follows what is stored, like the runner, when actionType is missing', () => {
    expect(flowType({ action: { messageTemplateId: 't1' } })).toBe('message');
    expect(flowType({ action: { workflowGraph: { nodes: [] }, actionId: 'act-1' } })).toBe('workflowGraph');
    expect(flowType({ action: { actionId: 'act-1' } })).toBe('webhook');
    expect(flowType({ actionType: 'message', action: {} })).toBe('message');
  });

  it('describes a stored message flow without actionType as a message', () => {
    const flow = { label: 'frontend', action: { customMessage: 'Hi', schedule: { enabled: true, intervalDays: 1 } } };
    expect(flowSentence(flow, t).then).toBe('fpDoMessage(fpWhoEveryone|fpQuoted(Hi))');
  });
});

describe('groupFlows', () => {
  it('splits built-in, scheduled, chat and called flows', () => {
    const groups = groupFlows([
      { id: 'a', isDefault: true },
      { id: 'b', label: 'frontend', action: { schedule: { enabled: true } } },
      { id: 'c', label: 'frontend', action: {} },
      { id: 'd', label: 'backend', action: {} },
    ]);
    expect(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((w) => w.id)]))).toEqual({
      schedule: ['b'], chat: ['c'], backend: ['d'], builtIn: ['a'],
    });
  });
});

describe('buildActionData', () => {
  it('keeps the flow chart when a flow-chart flow is saved from the editor', () => {
    const graph = { nodes: [{ type: 'start' }], edges: [] };
    const current = JSON.stringify({ workflowGraph: graph, nextWorkflowId: 'w9' });
    const data = buildActionData({ actionType: 'workflowGraph', schedule: { enabled: false } }, current);
    expect(data).toMatchObject({ workflowGraph: graph, nextWorkflowId: 'w9' });
    expect(data).not.toHaveProperty('webhookUrl');
  });
});
