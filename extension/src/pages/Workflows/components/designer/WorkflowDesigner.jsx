import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ListTree, Plus, Save } from 'lucide-react';
import WorkflowCanvas from './WorkflowCanvas';
import WorkflowNodePalette from './WorkflowNodePalette';
import WorkflowNodePropertyPopover from './WorkflowNodePropertyPopover';
import WorkflowNodeProperties from './WorkflowNodeProperties';
import { parseActionData } from '../../utils/workflowHelpers';
import { flowBlockedFor } from '../../utils/workflowAccess';
import { getDesignerGridClassName, shouldShowNodePropertyPopover } from './designerLayout';
import {
  convertActionToWorkflowGraph,
  createEmptyWorkflowGraph,
  createWorkflowNode,
  getWorkflowNodeLabel,
  getLinearWorkflowPath,
  insertNodeBeforeEnd,
  validateWorkflowGraph,
  WORKFLOW_NODE_TYPES,
} from '../../utils/workflowGraph';

const NEW_WORKFLOW_ID = '__new_workflow__';

const mobileNodeTypes = [
  WORKFLOW_NODE_TYPES.WEBHOOK,
  WORKFLOW_NODE_TYPES.MESSAGE,
  WORKFLOW_NODE_TYPES.DELAY,
  WORKFLOW_NODE_TYPES.CONFIRM,
  WORKFLOW_NODE_TYPES.WORKFLOW,
];

const WorkflowDesigner = ({
  t,
  workflows,
  canUpdate,
  canCreate,
  onSaveGraph,
  onCreateGraph,
  integrationsAllowed = false,
  credentialsAllowed = false,
  credentials,
  messageTemplates,
  availableLabels,
  availableCustomTags,
}) => {
  const editableWorkflows = useMemo(
    () => workflows.filter(workflow => !workflow.isDefault),
    [workflows]
  );
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(editableWorkflows[0]?.id ? String(editableWorkflows[0].id) : '');
  const [graph, setGraph] = useState(null);
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [draftWorkflow, setDraftWorkflow] = useState(null);
  const [saving, setSaving] = useState(false);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);

  const isCreatingWorkflow = selectedWorkflowId === NEW_WORKFLOW_ID;
  const selectedExistingWorkflow = editableWorkflows.find(workflow => String(workflow.id) === selectedWorkflowId) || editableWorkflows[0] || null;
  const selectedWorkflow = isCreatingWorkflow ? draftWorkflow : selectedExistingWorkflow;
  // A saved flow whose web address steps, keys or tokens this plan and role cannot use stays as it is, read-only.
  const integrationLocked = !isCreatingWorkflow
    && flowBlockedFor({ webhooks: integrationsAllowed, readCredentials: integrationsAllowed && credentialsAllowed }, selectedExistingWorkflow);
  const canSaveCurrentWorkflow = !integrationLocked && (isCreatingWorkflow ? canCreate : canUpdate);
  const nodeTypes = integrationsAllowed ? mobileNodeTypes : mobileNodeTypes.filter(type => type !== WORKFLOW_NODE_TYPES.WEBHOOK);

  useEffect(() => {
    if (!selectedWorkflowId && !draftWorkflow && editableWorkflows[0]?.id) {
      setSelectedWorkflowId(String(editableWorkflows[0].id));
    }
  }, [draftWorkflow, editableWorkflows, selectedWorkflowId]);

  useEffect(() => {
    if (isCreatingWorkflow) {
      setGraph(createEmptyWorkflowGraph());
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      return;
    }

    if (!selectedExistingWorkflow) {
      setGraph(null);
      return;
    }

    const actionConfig = parseActionData(selectedExistingWorkflow.action);
    setGraph(convertActionToWorkflowGraph(actionConfig));
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, [isCreatingWorkflow, selectedExistingWorkflow?.id, selectedWorkflowId]);

  const selectedNode = useMemo(
    () => graph?.nodes.find(node => node.id === selectedNodeId) || null,
    [graph, selectedNodeId]
  );

  const validation = useMemo(
    () => graph ? validateWorkflowGraph(graph) : { valid: false, errors: [t('noWorkflowGraphSelected')] },
    [graph, t]
  );

  const orderedNodes = useMemo(() => {
    if (!graph) return [];
    try {
      return getLinearWorkflowPath(graph);
    } catch (err) {
      return graph.nodes;
    }
  }, [graph]);

  const updateSelectedNode = (nextNode) => {
    setGraph(prev => ({
      ...prev,
      nodes: prev.nodes.map(node => node.id === nextNode.id ? nextNode : node),
    }));
  };

  const addMobileNode = (type) => {
    if (!nodeTypes.includes(type)) return;
    const node = createWorkflowNode(type, { x: 280, y: 160 + (graph?.nodes.length || 0) * 90 }, getDefaultNodeData(type));
    setGraph(prev => insertNodeBeforeEnd(prev, node));
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  };

  const startCreateWorkflow = () => {
    if (!canCreate) return;
    setDraftWorkflow({
      id: NEW_WORKFLOW_ID,
      name: '',
      label: 'frontend',
      description: '',
      icon: 'Workflow',
      priority: 0,
      isDefault: false,
      action: {},
    });
    setSelectedWorkflowId(NEW_WORKFLOW_ID);
  };

  const cancelCreateWorkflow = () => {
    setDraftWorkflow(null);
    setSelectedWorkflowId(editableWorkflows[0]?.id ? String(editableWorkflows[0].id) : '');
  };

  const handleSave = async () => {
    if (!selectedWorkflow || !graph || saving || !canSaveCurrentWorkflow) return;
    if (isCreatingWorkflow && !draftWorkflow?.name?.trim()) return;
    if (!validation.valid) return;

    setSaving(true);
    try {
      if (isCreatingWorkflow) {
        const createdWorkflow = await onCreateGraph(draftWorkflow, graph);
        if (createdWorkflow) {
          setDraftWorkflow(null);
          setSelectedWorkflowId(createdWorkflow?.id ? String(createdWorkflow.id) : '');
        }
      } else {
        await onSaveGraph(selectedWorkflow, graph);
      }
    } finally {
      setSaving(false);
    }
  };

  if (editableWorkflows.length === 0 && !isCreatingWorkflow) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 p-10 text-center">
        <ListTree size={32} className="mx-auto text-gray-400 mb-3" />
        <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
          {t('noWorkflows') || 'No workflows yet'}
        </h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
          {t('createWorkflowBeforeDesigning') || 'Create a custom workflow before opening the designer.'}
        </p>
        {canCreate && (
          <button type="button" onClick={startCreateWorkflow} className="btn-primary mt-5 inline-flex items-center">
            <Plus size={16} className="mr-2" />
            {t('addWorkflow') || 'Add Workflow'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 shadow-sm">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold uppercase tracking-wide text-wa-green">
              {t('workflowDesigner') || 'Workflow Designer'}
            </div>
            {isCreatingWorkflow ? (
              <div className="mt-2 grid gap-3 md:grid-cols-[minmax(180px,320px)_minmax(180px,1fr)_150px]">
                <input
                  type="text"
                  value={draftWorkflow?.name || ''}
                  onChange={(event) => setDraftWorkflow(prev => ({ ...prev, name: event.target.value }))}
                  placeholder={t('workflowNamePlaceholder')}
                  className="workflow-designer-input"
                />
                <input
                  type="text"
                  value={draftWorkflow?.description || ''}
                  onChange={(event) => setDraftWorkflow(prev => ({ ...prev, description: event.target.value }))}
                  placeholder={t('workflowDescriptionPlaceholder')}
                  className="workflow-designer-input"
                />
                <select
                  value={draftWorkflow?.label || 'frontend'}
                  onChange={(event) => setDraftWorkflow(prev => ({ ...prev, label: event.target.value }))}
                  className="workflow-designer-input"
                >
                  <option value="frontend">{t('workflowLabelFrontend') || 'Frontend'}</option>
                  <option value="backend">{t('workflowLabelBackend') || 'Backend'}</option>
                </select>
              </div>
            ) : (
              <>
                <h2 className="mt-1 text-xl font-bold text-gray-900 dark:text-gray-100">
                  {selectedWorkflow?.name || t('workflows')}
                </h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t('workflowDesignerDescription') || 'Compose a workflow by dragging nodes and connecting them into a linear path.'}
                </p>
              </>
            )}
          </div>

          <div className="flex flex-nowrap items-center gap-2 overflow-x-auto">
            {!isCreatingWorkflow && (
              <select
                value={selectedWorkflow?.id ? String(selectedWorkflow.id) : ''}
                onChange={(event) => setSelectedWorkflowId(event.target.value)}
                className="workflow-designer-input min-w-[220px] max-w-[320px]"
              >
                {editableWorkflows.map(workflow => (
                  <option key={workflow.id} value={String(workflow.id)}>{workflow.name}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={startCreateWorkflow}
              disabled={!canCreate || isCreatingWorkflow}
              className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:border-wa-green hover:text-wa-green transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus size={16} className="mr-2" />
              {t('addWorkflow')}
            </button>
            {isCreatingWorkflow && (
              <button
                type="button"
                onClick={cancelCreateWorkflow}
                className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm font-semibold text-gray-500 dark:text-gray-300 hover:border-gray-300 hover:text-gray-700 dark:hover:text-gray-100 transition-colors"
              >
                {t('cancel')}
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSaveCurrentWorkflow || saving || !validation.valid || (isCreatingWorkflow && !draftWorkflow?.name?.trim())}
              className="btn-primary inline-flex shrink-0 items-center justify-center whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save size={16} className="mr-2" />
              {saving ? (t('saving') || 'Saving...') : (t('save') || 'Save')}
            </button>
          </div>
        </div>

        {integrationLocked && (
          <p role="note" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200">
            {t('fpIntegrationLocked')}
          </p>
        )}

        <div className={`mt-4 flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${validation.valid ? 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-200' : 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-200'}`}>
          {validation.valid ? <CheckCircle2 size={16} className="mt-0.5" /> : <AlertTriangle size={16} className="mt-0.5" />}
          <div>
            {validation.valid
              ? (t('workflowGraphReady') || 'Graph is ready to save and execute.')
              : validation.errors.join(' / ')}
          </div>
        </div>
      </div>

      {graph && (
        <>
          <div className={getDesignerGridClassName(paletteCollapsed)}>
            <WorkflowNodePalette
              t={t}
              nodeTypes={nodeTypes}
              collapsed={paletteCollapsed}
              onToggle={() => setPaletteCollapsed(prev => !prev)}
            />
            <WorkflowCanvas
              graph={graph}
              setGraph={setGraph}
              selectedNodeId={selectedNodeId}
              setSelectedNodeId={setSelectedNodeId}
              selectedEdgeId={selectedEdgeId}
              setSelectedEdgeId={setSelectedEdgeId}
              readOnly={!canSaveCurrentWorkflow}
              nodeTypes={nodeTypes}
              t={t}
              renderNodePropertyPopover={(node, style) => (
                shouldShowNodePropertyPopover({ selectedNode: node, isDesktop: true }) && (
                  <WorkflowNodePropertyPopover
                    node={node}
                    style={style}
                    onClose={() => setSelectedNodeId(null)}
                    onChange={updateSelectedNode}
                    workflows={workflows}
                    currentWorkflowId={selectedWorkflow?.id}
                    credentials={credentials}
                    showCredentials={integrationsAllowed && credentialsAllowed}
                    messageTemplates={messageTemplates}
                    availableLabels={availableLabels}
                    availableCustomTags={availableCustomTags}
                    readOnly={!canSaveCurrentWorkflow}
                    t={t}
                  />
                )
              )}
            />
          </div>

          <div className="md:hidden space-y-4">
            <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
              <div className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">
                {t('addStep') || 'Add Step'}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {nodeTypes.map(type => (
                  <button
                    key={type}
                    type="button"
                    disabled={!canSaveCurrentWorkflow}
                    onClick={() => addMobileNode(type)}
                    className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 text-left text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-50"
                  >
                    {getWorkflowNodeLabel(type, t)}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
              <div className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">
                {t('executionPath') || 'Execution Path'}
              </div>
              <div className="space-y-2">
                {orderedNodes.map((node, index) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => setSelectedNodeId(node.id)}
                    className={`w-full rounded-xl border px-3 py-3 text-left text-sm ${selectedNodeId === node.id ? 'border-wa-green bg-wa-green/5' : 'border-gray-200 dark:border-gray-700'}`}
                  >
                    <span className="mr-2 text-xs text-gray-400">{index + 1}</span>
                    <span className="font-semibold text-gray-900 dark:text-gray-100">
                      {node.data?.label || getWorkflowNodeLabel(node.type, t)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {selectedNode && (
              <WorkflowNodeProperties
                node={selectedNode}
                onChange={updateSelectedNode}
                workflows={workflows}
                currentWorkflowId={selectedWorkflow?.id}
                credentials={credentials}
                showCredentials={integrationsAllowed && credentialsAllowed}
                messageTemplates={messageTemplates}
                availableLabels={availableLabels}
                availableCustomTags={availableCustomTags}
                readOnly={!canSaveCurrentWorkflow}
                t={t}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
};

const getDefaultNodeData = (type) => {
  switch (type) {
    case WORKFLOW_NODE_TYPES.WEBHOOK:
      return { method: 'POST', contextCount: 5, webhookUrl: '' };
    case WORKFLOW_NODE_TYPES.MESSAGE:
      return { messageTemplateId: '', customMessage: '', contactFilters: null };
    case WORKFLOW_NODE_TYPES.DELAY:
      return { duration: 5, unit: 'seconds' };
    case WORKFLOW_NODE_TYPES.CONFIRM:
      return {
        title: 'Confirm workflow step',
        message: 'Do you want to continue this workflow?',
        confirmText: 'Continue',
        cancelText: 'Cancel',
        showPreviousResult: true,
      };
    case WORKFLOW_NODE_TYPES.WORKFLOW:
      return { workflowId: '' };
    default:
      return {};
  }
};

export default WorkflowDesigner;
