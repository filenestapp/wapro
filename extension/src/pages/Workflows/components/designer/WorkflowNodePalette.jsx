import React from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, GitBranch, Globe, MessageSquare, Workflow } from 'lucide-react';
import { getWorkflowNodeLabel, WORKFLOW_NODE_TYPES } from '../../utils/workflowGraph';

const paletteItems = [
  {
    type: WORKFLOW_NODE_TYPES.WEBHOOK,
    icon: Globe,
    descriptionKey: 'workflowNodeWebhookDescription',
  },
  {
    type: WORKFLOW_NODE_TYPES.MESSAGE,
    icon: MessageSquare,
    descriptionKey: 'workflowNodeMessageDescription',
  },
  {
    type: WORKFLOW_NODE_TYPES.DELAY,
    icon: Clock,
    descriptionKey: 'workflowNodeDelayDescription',
  },
  {
    type: WORKFLOW_NODE_TYPES.CONFIRM,
    icon: CheckCircle2,
    descriptionKey: 'workflowNodeConfirmDescription',
  },
  {
    type: WORKFLOW_NODE_TYPES.WORKFLOW,
    icon: GitBranch,
    descriptionKey: 'workflowNodeWorkflowDescription',
  },
];

const WorkflowNodePalette = ({ t, collapsed = false, onToggle, nodeTypes = null }) => (
  <aside className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm transition-all ${collapsed ? 'p-2' : 'p-4'}`}>
    <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'gap-2'} mb-4`}>
      {!collapsed && (
        <div className="w-9 h-9 rounded-xl bg-wa-green/10 text-wa-green flex items-center justify-center">
          <Workflow size={18} />
        </div>
      )}
      {!collapsed && (
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {t('nodeLibrary') || 'Node Library'}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('dragNodeToCanvas') || 'Drag nodes to the canvas'}
          </p>
        </div>
      )}
      {onToggle && (
        <button
          type="button"
          onClick={onToggle}
          className={`${collapsed ? '' : 'ml-auto'} inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-300 hover:border-wa-green hover:text-wa-green transition-colors`}
          title={collapsed ? (t('expand') || 'Expand') : (t('collapse') || 'Collapse')}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      )}
    </div>

    <div className={collapsed ? 'space-y-2' : 'space-y-3'}>
      {paletteItems.filter(item => !nodeTypes || nodeTypes.includes(item.type)).map(item => {
        const Icon = item.icon;
        return (
          <div
            key={item.type}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('application/x-workflow-node', item.type);
              event.dataTransfer.effectAllowed = 'copy';
            }}
            title={collapsed ? getWorkflowNodeLabel(item.type, t) : undefined}
            className={`group cursor-grab active:cursor-grabbing rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 hover:border-wa-green/60 hover:bg-wa-green/5 transition-colors ${collapsed ? 'p-2' : 'p-3'}`}
          >
            <div className={`flex items-start ${collapsed ? 'justify-center' : 'gap-3'}`}>
              <div className="w-9 h-9 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-700 dark:text-gray-200 group-hover:text-wa-green">
                <Icon size={17} />
              </div>
              {!collapsed && (
                <div>
                  <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {getWorkflowNodeLabel(item.type, t)}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 leading-snug">
                    {t(item.descriptionKey)}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  </aside>
);

export default WorkflowNodePalette;
