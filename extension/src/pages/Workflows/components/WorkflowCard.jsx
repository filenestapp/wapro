import React from 'react';
import {
  ArrowUp,
  ArrowDown,
  Edit3,
  Trash2,
  ChevronDown,
  ChevronRight,
  Clock,
  ArrowRight,
  Link,
} from 'lucide-react';
import WorkflowIcon from './WorkflowIcon';
import { formatActionData, getAutoExecuteStatus, parseActionData, getNextRunTime } from '../utils/workflowHelpers';
import { getTerminalLinkedWorkflowId } from '../utils/workflowGraph';

// Format next run time in a user-friendly way
const formatNextRunTime = (nextRunAt, t) => {
  const now = new Date();
  const diffMs = nextRunAt.getTime() - now.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMs < 0) {
    return t('overdue') || 'Overdue';
  } else if (diffMins < 1) {
    return t('soon') || 'Soon';
  } else if (diffMins < 60) {
    // Use translation with placeholder if available, otherwise fallback
    const inMinutesText = t('inMinutes');
    if (inMinutesText && inMinutesText.includes('{0}')) {
      return inMinutesText.replace('{0}', diffMins);
    }
    return t('inMinutes') || `in ${diffMins} minute${diffMins > 1 ? 's' : ''}`;
  } else if (diffHours < 24) {
    const inHoursText = t('inHours');
    if (inHoursText && inHoursText.includes('{0}')) {
      return inHoursText.replace('{0}', diffHours);
    }
    return t('inHours') || `in ${diffHours} hour${diffHours > 1 ? 's' : ''}`;
  } else if (diffDays === 1) {
    return t('tomorrow') || 'Tomorrow';
  } else if (diffDays < 7) {
    const weekday = nextRunAt.toLocaleDateString('en-US', { weekday: 'long' });
    const time = nextRunAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return `${weekday} ${time}`;
  } else {
    return nextRunAt.toLocaleDateString() + ' ' + nextRunAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
};

const WorkflowCard = ({
  workflow,
  t,
  onEdit,
  onDelete,
  onChangePriority,
  toggleWorkflowExpansion,
  isExpanded,
  credentials,
  onConfigureSchedule,
  activeTab,
  availableWorkflows = [],
  canUpdate = true,
  canDelete = true,
}) => {
  const autoExecute = getAutoExecuteStatus(workflow);
  const expanded = isExpanded(workflow.id);
  const actionData = parseActionData(workflow.action);
  const schedule = actionData.schedule;

  // Get linked workflow info
  let linkedWorkflowId = actionData.nextWorkflowId;
  if (!linkedWorkflowId && actionData.workflowGraph) {
    try {
      linkedWorkflowId = getTerminalLinkedWorkflowId(actionData.workflowGraph);
    } catch {}
  }
  const linkedWorkflow = linkedWorkflowId
    ? availableWorkflows.find(wf => String(wf.id) === String(linkedWorkflowId))
    : null;

  return (
    <div
      className={`card p-4 border-l-4 transition-colors ${
        autoExecute
          ? 'border-l-green-500 bg-green-50 dark:bg-green-950 dark:bg-opacity-20 border-green-200 dark:border-green-800 hover:border-green-600'
          : 'border-l-gray-300 dark:border-l-gray-600 border-gray-200 dark:border-gray-600 hover:border-wa-green'
      }`}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3 flex-1">
          <div className="flex-shrink-0 mt-0.5">
            <WorkflowIcon icon={workflow.icon} name={workflow.name} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">
                {workflow.name}
              </h3>
              {/* For default workflows, always show frontend/UI label */}
              <span className={`px-2 py-0.5 text-xs font-medium rounded whitespace-nowrap ${
                (workflow.isDefault || workflow.label === 'frontend')
                  ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200'
                  : 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200'
              }`}>
                {(workflow.isDefault || workflow.label === 'frontend') ? (t('frontend') || 'UI') : (t('backend') || 'API')}
              </span>
              {workflow.isDefault && (
                <span className="px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded whitespace-nowrap">
                  {t('default')}
                </span>
              )}
              {schedule?.enabled && (
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onConfigureSchedule(workflow);
                  }}
                  className="px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded whitespace-nowrap hover:bg-blue-200 dark:hover:bg-blue-800 cursor-pointer"
                  title={t('configureSchedule')}
                >
                  <Clock size={12} className="inline mr-1" />
                  {t('scheduled')}
                </button>
              )}
              <span className="px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400 rounded whitespace-nowrap">
                {t('priority')}: {workflow.priority || 0}
              </span>

              {!schedule?.enabled && !workflow.isDefault && activeTab === 'custom' && (
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onConfigureSchedule(workflow);
                  }}
                  className="px-2 py-0.5 text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 rounded whitespace-nowrap hover:bg-blue-100 dark:hover:bg-blue-900/50 border border-blue-200 dark:border-blue-700"
                >
                  <Clock size={12} className="inline mr-1" />
                  {t('setPeriodic')}
                </button>
              )}
              {autoExecute ? (
                <span className="px-2 py-0.5 text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 rounded-full whitespace-nowrap ml-1 flex items-center">
                  <svg className="w-3 h-3 mr-1" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                  {t('autoExecute') || 'Auto'}
                </span>
              ) : (
                <span className="px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400 rounded-full whitespace-nowrap ml-1 flex items-center">
                  <svg className="w-3 h-3 mr-1" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                  </svg>
                  {t('manualExecute') || 'Manual'}
                </span>
              )}
            </div>
            {workflow.description && (
              <p className="text-sm text-gray-500 dark:text-gray-500">
                {workflow.description}
              </p>
            )}

            {/* Linked Workflow Indicator */}
            {linkedWorkflow && (
              <div className="mt-2 flex items-center gap-2 px-3 py-2 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-lg">
                <Link size={14} className="text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  <span className="text-xs text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                    {t('nextWorkflow')}:
                  </span>
                  <ArrowRight size={12} className="text-indigo-500 dark:text-indigo-500 flex-shrink-0" />
                  <span className="text-xs font-medium text-indigo-900 dark:text-indigo-100 truncate">
                    {linkedWorkflow.name}
                  </span>
                </div>
              </div>
            )}

            {schedule?.enabled && schedule?.nextRunAt && (() => {
              const nextRunDate = new Date(schedule.nextRunAt);
              return (
                <p
                  className="text-xs text-blue-600 dark:text-blue-400 mt-1 flex items-center gap-1"
                  title={`${t('nextRun') || 'Next run'}: ${nextRunDate.toLocaleString()}`}
                >
                  <Clock size={12} />
                  <span>{formatNextRunTime(nextRunDate, t)}</span>
                </p>
              );
            })()}
          </div>
        </div>

        <div className="flex items-center gap-1 ml-3 flex-shrink-0">
          {/* Configure Schedule button - only for custom workflows */}
          {!workflow.isDefault && onConfigureSchedule && (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onConfigureSchedule(workflow);
              }}
              className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-gray-100 dark:hover:bg-gray-700 dark:hover:text-blue-400 rounded transition-colors"
              title={t('configureSchedule')}
            >
              <Clock size={16} />
            </button>
          )}
          {canUpdate && (
            <>
              <button
                onClick={() => onChangePriority?.(workflow.id, 'up')}
                className="p-1.5 text-gray-400 hover:text-wa-green hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
                title={t('increasePriority')}
              >
                <ArrowUp size={16} />
              </button>
              <button
                onClick={() => onChangePriority?.(workflow.id, 'down')}
                className="p-1.5 text-gray-400 hover:text-wa-green hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
                title={t('decreasePriority')}
              >
                <ArrowDown size={16} />
              </button>
              <button
                onClick={() => !workflow.isDefault && onEdit(workflow)}
                disabled={workflow.isDefault}
                className={`p-1.5 rounded transition-colors ${
                  workflow.isDefault
                    ? 'text-gray-300 dark:text-gray-600 cursor-not-allowed opacity-50'
                    : 'text-gray-400 hover:text-wa-green hover:bg-gray-100 dark:hover:bg-gray-700'
                }`}
                title={workflow.isDefault ? t('cannotEditDefaultWorkflow') : t('edit')}
              >
                <Edit3 size={16} />
              </button>
            </>
          )}
          {canDelete && (
            <button
              onClick={() => !workflow.isDefault && onDelete(workflow.id)}
              disabled={workflow.isDefault}
              className={`p-1.5 rounded transition-colors ${
                workflow.isDefault
                  ? 'text-gray-300 dark:text-gray-600 cursor-not-allowed opacity-50'
                  : 'text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20'
              }`}
              title={workflow.isDefault ? t('cannotDeleteDefaultWorkflow') : t('delete')}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>

      {workflow.action && (
        <div className="border-t border-gray-200 dark:border-gray-700 pt-3">
          <button
            onClick={() => toggleWorkflowExpansion(workflow.id)}
            className="flex items-center gap-2 text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 transition-colors"
          >
            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>{expanded ? t('hideActionConfiguration') : t('showActionConfiguration')}</span>
          </button>
          {expanded && (
            <div className="mt-2 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg text-xs font-mono overflow-x-auto border border-gray-200 dark:border-gray-700">
              <pre className="text-gray-600 dark:text-gray-400 whitespace-pre-wrap break-words leading-relaxed">
                {formatActionData(actionData, credentials)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default WorkflowCard;
