// Plain-language descriptions of flows for the Flows page.
import { describeInterval } from '../../AutoReply/utils/ruleSentences';
import { parseActionData } from './workflowHelpers';

export const TRIGGERS = ['manual', 'auto', 'schedule', 'backend'];

/** When a flow runs, read from how it is stored. */
export const flowTrigger = ({ label, autoExecute, schedule }) => {
  if (schedule?.enabled) return 'schedule';
  if (label === 'backend') return 'backend';
  return autoExecute ? 'auto' : 'manual';
};

/** The stored fields for a chosen trigger. The schedule interval is kept as it is. */
export const applyTrigger = (form, trigger) => ({
  ...form,
  label: trigger === 'backend' ? 'backend' : 'frontend',
  autoExecute: trigger === 'auto',
  schedule: { ...(form.schedule || {}), enabled: trigger === 'schedule' },
});

/** What a flow does, decided the way it runs: flow chart, then message content, else a web address. */
export const flowType = (workflow, action = parseActionData(workflow.action)) => {
  if (action.workflowGraph || workflow.actionType === 'workflowGraph') return 'workflowGraph';
  if (action.messageTemplateId || action.customMessage?.trim() || workflow.actionType === 'message') return 'message';
  return 'webhook';
};

/** Relative paths are called on the WA Pro server itself. */
export const isWaproPath = (url) => Boolean(url?.trim().startsWith('/'));

export const hostOf = (url) => {
  if (!url?.trim()) return '';
  try {
    return new URL(url.trim()).host;
  } catch {
    return url.trim();
  }
};

const clip = (text, max = 24) => {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

/** Who a "send a message" flow goes to. No filters means every personal contact. */
export const describeAudience = (filters, t, labelName = (id) => id) => {
  const parts = [];
  if (filters?.birthdayFilter === 'custom') parts.push(t('fpWhoBirthdayDays', { days: filters.birthdayDays ?? 7 }));
  else if (filters?.birthdayFilter) parts.push(t(`fpWhoBirthday_${filters.birthdayFilter}`));
  if (filters?.cedFilter === 'custom') parts.push(t('fpWhoContractDays', { days: filters.cedDays ?? 30 }));
  else if (filters?.cedFilter) parts.push(t(`fpWhoContract_${filters.cedFilter}`));
  const tags = [...(filters?.selectedTags || []), ...(filters?.selectedLabels || []).map(labelName)];
  if (tags.length) parts.push(t('fpWhoTagged', { tags: tags.join('、') }));
  const hasMin = filters?.minAge !== undefined && filters?.minAge !== '' && filters?.minAge !== null;
  const hasMax = filters?.maxAge !== undefined && filters?.maxAge !== '' && filters?.maxAge !== null;
  if (hasMin && hasMax) parts.push(t('fpWhoAgeBetween', { min: filters.minAge, max: filters.maxAge }));
  else if (hasMin) parts.push(t('fpWhoAgeFrom', { min: filters.minAge }));
  else if (hasMax) parts.push(t('fpWhoAgeTo', { max: filters.maxAge }));
  return parts.length ? t('fpWhoSome', { conditions: parts.join(t('fpAnd')) }) : t('fpWhoEveryone');
};

/** "When" half of the sentence. */
export const describeWhen = (trigger, schedule, t) => (
  trigger === 'schedule'
    ? t('fpWhenSchedule', { interval: describeInterval(schedule, t) || t('fpNoInterval') })
    : t(`fpWhen_${trigger}`)
);

/** "Then" half of the sentence. */
export const describeAction = (workflow, action, t, { templateName, labelName } = {}) => {
  const type = flowType(workflow, action);
  if (type === 'workflowGraph') {
    const steps = (action.workflowGraph?.nodes || []).filter((node) => !['start', 'end'].includes(node.type)).length;
    return t('fpDoGraph', { count: steps });
  }
  if (type === 'message') {
    const what = action.messageTemplateId
      ? t('fpQuoted', { text: templateName?.(action.messageTemplateId) || t('fpTemplate') })
      : action.customMessage?.trim()
        ? t('fpQuoted', { text: clip(action.customMessage) })
        : t('fpNothingYet');
    return t('fpDoMessage', { who: describeAudience(action.contactFilters, t, labelName), what });
  }
  const host = isWaproPath(action.webhookUrl) ? t('fpWaproServer') : hostOf(action.webhookUrl);
  if (!host) return t('fpDoNoAddress');
  const count = Number(action.contextCount) || 0;
  return count > 0 ? t('fpDoWebhook', { count, host }) : t('fpDoWebhookNoMessages', { host });
};

/** Sentence parts for a stored flow row. */
export const flowSentence = (workflow, t, helpers = {}) => {
  const action = parseActionData(workflow.action);
  const trigger = flowTrigger({ label: workflow.label, autoExecute: action.autoExecute, schedule: action.schedule });
  return {
    trigger,
    when: describeWhen(trigger, action.schedule, t),
    then: describeAction(workflow, action, t, helpers),
    nextWorkflowId: action.nextWorkflowId || '',
    nextRunAt: trigger === 'schedule' && action.schedule?.nextRunAt ? new Date(action.schedule.nextRunAt) : null,
  };
};

/** Group order on the page. */
export const groupFlows = (workflows) => {
  const groups = { schedule: [], chat: [], backend: [], builtIn: [] };
  workflows.forEach((workflow) => {
    if (workflow.isDefault) {
      groups.builtIn.push(workflow);
      return;
    }
    const action = parseActionData(workflow.action);
    const trigger = flowTrigger({ label: workflow.label, autoExecute: action.autoExecute, schedule: action.schedule });
    if (trigger === 'schedule') groups.schedule.push(workflow);
    else if (trigger === 'backend') groups.backend.push(workflow);
    else groups.chat.push(workflow);
  });
  return groups;
};
