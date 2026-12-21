import React from 'react';
import { CheckCircle2, Clock, GitBranch, Globe, MessageSquare, Settings2 } from 'lucide-react';
import { getWorkflowNodeLabel, WORKFLOW_NODE_TYPES } from '../../utils/workflowGraph';

const WorkflowNodeProperties = ({
  node,
  onChange,
  workflows = [],
  currentWorkflowId,
  credentials = [],
  messageTemplates = [],
  readOnly = false,
  showCredentials = false,
  t,
}) => {
  if (!node) {
    return (
      <aside className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 shadow-sm">
        <div className="w-11 h-11 rounded-xl bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-gray-500 dark:text-gray-300 mb-4">
          <Settings2 size={20} />
        </div>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {t('nodeProperties') || 'Node Properties'}
        </h3>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          {t('selectNodeToEdit') || 'Select a node to edit its configuration.'}
        </p>
      </aside>
    );
  }

  const updateData = (updates) => {
    if (readOnly) return;
    onChange({
      ...node,
      data: {
        ...(node.data || {}),
        ...updates,
      },
    });
  };

  const updateLabel = (label) => updateData({ label });
  const Icon = iconForType(node.type);
  const locked = node.type === WORKFLOW_NODE_TYPES.START || node.type === WORKFLOW_NODE_TYPES.END;

  return (
    <aside className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 shadow-sm">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-11 h-11 rounded-xl bg-wa-green/10 text-wa-green flex items-center justify-center">
          <Icon size={20} />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {getWorkflowNodeLabel(node.type, t)}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {locked ? t('systemNode') : t('editableNode')}
          </p>
        </div>
      </div>

      <div className="space-y-4">
        <Field label={t('displayName') || 'Display Name'}>
          <input
            type="text"
            value={node.data?.label || ''}
            onChange={(event) => updateLabel(event.target.value)}
            disabled={readOnly || locked}
            placeholder={getWorkflowNodeLabel(node.type, t)}
            className="workflow-designer-input"
          />
        </Field>

        {node.type === WORKFLOW_NODE_TYPES.WEBHOOK && (
          <WebhookFields
            node={node}
            updateData={updateData}
            credentials={credentials}
            showCredentials={showCredentials}
            readOnly={readOnly}
            t={t}
          />
        )}

        {node.type === WORKFLOW_NODE_TYPES.MESSAGE && (
          <MessageFields
            node={node}
            updateData={updateData}
            messageTemplates={messageTemplates}
            readOnly={readOnly}
            t={t}
          />
        )}

        {node.type === WORKFLOW_NODE_TYPES.DELAY && (
          <DelayFields node={node} updateData={updateData} readOnly={readOnly} t={t} />
        )}

        {node.type === WORKFLOW_NODE_TYPES.CONFIRM && (
          <ConfirmFields node={node} updateData={updateData} readOnly={readOnly} t={t} />
        )}

        {node.type === WORKFLOW_NODE_TYPES.WORKFLOW && (
          <LinkedWorkflowFields
            node={node}
            updateData={updateData}
            workflows={workflows}
            currentWorkflowId={currentWorkflowId}
            readOnly={readOnly}
            t={t}
          />
        )}
      </div>
    </aside>
  );
};

const Field = ({ label, children, help }) => (
  <label className="block">
    <span className="block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1.5">
      {label}
    </span>
    {children}
    {help && <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">{help}</span>}
  </label>
);

const WebhookFields = ({ node, updateData, credentials, showCredentials, readOnly, t }) => (
  <>
    <Field label={t('webhookUrl') || 'Webhook URL'}>
      <input
        type="url"
        value={node.data?.webhookUrl || ''}
        onChange={(event) => updateData({ webhookUrl: event.target.value })}
        disabled={readOnly}
        placeholder="https://example.com/webhook"
        className="workflow-designer-input"
      />
    </Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label={t('httpMethod') || 'Method'}>
        <select
          value={node.data?.method || 'POST'}
          onChange={(event) => updateData({ method: event.target.value })}
          disabled={readOnly}
          className="workflow-designer-input"
        >
          <option value="GET">GET</option>
          <option value="POST">POST</option>
          <option value="PUT">PUT</option>
          <option value="PATCH">PATCH</option>
          <option value="DELETE">DELETE</option>
        </select>
      </Field>
      <Field label={t('contextCount') || 'Context'}>
        <input
          type="number"
          min="0"
          max="50"
          value={node.data?.contextCount || 0}
          onChange={(event) => updateData({ contextCount: parseInt(event.target.value, 10) || 0 })}
          disabled={readOnly}
          className="workflow-designer-input"
        />
      </Field>
    </div>
    {showCredentials && (
      <Field label={t('credential') || 'Credential'}>
        <select
          value={node.data?.credentialId || ''}
          onChange={(event) => updateData({ credentialId: event.target.value, token: event.target.value ? '' : node.data?.token || '' })}
          disabled={readOnly}
          className="workflow-designer-input"
        >
          <option value="">{t('selectCredential') || 'No credential'}</option>
          {credentials.map(credential => (
            <option key={credential.id} value={credential.id}>{credential.name}</option>
          ))}
        </select>
      </Field>
    )}
    {showCredentials && !node.data?.credentialId && (
      <Field label={`${t('token') || 'Token'} (${t('optional') || 'optional'})`}>
        <input
          type="password"
          value={node.data?.token || ''}
          onChange={(event) => updateData({ token: event.target.value })}
          disabled={readOnly}
          className="workflow-designer-input"
        />
      </Field>
    )}
  </>
);

const MessageFields = ({ node, updateData, messageTemplates, readOnly, t }) => (
  <>
    <Field label={t('messageSource') || 'Message Source'}>
      <select
        value={node.data?.messageTemplateId || 'custom'}
        onChange={(event) => {
          if (event.target.value === 'custom') {
            updateData({ messageTemplateId: '', customMessage: node.data?.customMessage || '' });
          } else {
            updateData({ messageTemplateId: event.target.value, customMessage: '' });
          }
        }}
        disabled={readOnly}
        className="workflow-designer-input"
      >
        <option value="custom">{t('customMessage') || 'Custom Message'}</option>
        {messageTemplates.map(template => (
          <option key={template.id} value={template.id}>
            {template.template || template.subject || `${t('template') || 'Template'} ${template.id}`}
          </option>
        ))}
      </select>
    </Field>
    {(!node.data?.messageTemplateId || node.data?.messageTemplateId === 'custom') && (
      <Field label={t('customMessage') || 'Custom Message'}>
        <textarea
          value={node.data?.customMessage || ''}
          onChange={(event) => updateData({ customMessage: event.target.value })}
          disabled={readOnly}
          rows={7}
          placeholder={t('enterCustomMessage') || 'Enter message content'}
          className="workflow-designer-input resize-none"
        />
      </Field>
    )}
  </>
);

const DelayFields = ({ node, updateData, readOnly, t }) => (
  <div className="grid grid-cols-2 gap-3">
    <Field label={t('duration') || 'Duration'}>
      <input
        type="number"
        min="1"
        max="3600"
        value={node.data?.duration || 5}
        onChange={(event) => updateData({ duration: parseInt(event.target.value, 10) || 1 })}
        disabled={readOnly}
        className="workflow-designer-input"
      />
    </Field>
    <Field label={t('unit') || 'Unit'}>
      <select
        value={node.data?.unit || 'seconds'}
        onChange={(event) => updateData({ unit: event.target.value })}
        disabled={readOnly}
        className="workflow-designer-input"
      >
        <option value="seconds">{t('seconds') || 'Seconds'}</option>
        <option value="minutes">{t('minutes') || 'Minutes'}</option>
      </select>
    </Field>
  </div>
);

const ConfirmFields = ({ node, updateData, readOnly, t }) => (
  <>
    <Field label={t('confirmTitle') || 'Title'}>
      <input
        type="text"
        value={node.data?.title || ''}
        onChange={(event) => updateData({ title: event.target.value })}
        disabled={readOnly}
        placeholder={t('workflowConfirmTitlePlaceholder') || 'Confirm workflow step'}
        className="workflow-designer-input"
      />
    </Field>
    <Field label={t('confirmMessage') || 'Message'}>
      <textarea
        value={node.data?.message || ''}
        onChange={(event) => updateData({ message: event.target.value })}
        disabled={readOnly}
        rows={4}
        placeholder={t('workflowConfirmMessagePlaceholder') || 'Ask the user whether to continue.'}
        className="workflow-designer-input resize-none"
      />
    </Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label={t('confirmButtonText') || 'Confirm Button'}>
        <input
          type="text"
          value={node.data?.confirmText || ''}
          onChange={(event) => updateData({ confirmText: event.target.value })}
          disabled={readOnly}
          placeholder={t('continue') || 'Continue'}
          className="workflow-designer-input"
        />
      </Field>
      <Field label={t('cancelButtonText') || 'Cancel Button'}>
        <input
          type="text"
          value={node.data?.cancelText || ''}
          onChange={(event) => updateData({ cancelText: event.target.value })}
          disabled={readOnly}
          placeholder={t('cancel') || 'Cancel'}
          className="workflow-designer-input"
        />
      </Field>
    </div>
    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
      <input
        type="checkbox"
        checked={node.data?.showPreviousResult !== false}
        onChange={(event) => updateData({ showPreviousResult: event.target.checked })}
        disabled={readOnly}
        className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
      />
      {t('showPreviousNodeResult') || 'Show previous node result'}
    </label>
  </>
);

const LinkedWorkflowFields = ({ node, updateData, workflows, currentWorkflowId, readOnly, t }) => (
  <Field label={t('workflow') || 'Workflow'}>
    <select
      value={node.data?.workflowId || ''}
      onChange={(event) => {
        const workflow = workflows.find(item => String(item.id) === event.target.value);
        updateData({
          workflowId: event.target.value,
          workflowName: workflow?.name || '',
        });
      }}
      disabled={readOnly}
      className="workflow-designer-input"
    >
      <option value="">{t('selectWorkflow') || 'Select workflow'}</option>
      {workflows
        .filter(workflow => String(workflow.id) !== String(currentWorkflowId))
        .map(workflow => (
          <option key={workflow.id} value={String(workflow.id)}>{workflow.name}</option>
        ))}
    </select>
  </Field>
);

const iconForType = (type) => {
  switch (type) {
    case WORKFLOW_NODE_TYPES.WEBHOOK:
      return Globe;
    case WORKFLOW_NODE_TYPES.MESSAGE:
      return MessageSquare;
    case WORKFLOW_NODE_TYPES.DELAY:
      return Clock;
    case WORKFLOW_NODE_TYPES.CONFIRM:
      return CheckCircle2;
    case WORKFLOW_NODE_TYPES.WORKFLOW:
      return GitBranch;
    default:
      return Settings2;
  }
};

export default WorkflowNodeProperties;
