import { useCallback, useState } from 'react';
import {
  buildWorkflowPayload,
  initialWorkflowState,
  parseActionData,
  validateWorkflowFields,
} from '../utils/workflowHelpers';

export const useWorkflowModal = (t, { warning }) => {
  const [showWorkflowModal, setShowWorkflowModal] = useState(false);
  const [workflowModalMode, setWorkflowModalMode] = useState('create');
  const [newWorkflow, setNewWorkflow] = useState({ ...initialWorkflowState });
  const [editingWorkflow, setEditingWorkflow] = useState(null);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const openCreateModal = useCallback(() => {
    setWorkflowModalMode('create');
    setNewWorkflow({ ...initialWorkflowState });
    setEditingWorkflow(null);
    setShowWorkflowModal(true);
    setShowIconPicker(false);
  }, []);

  const openEditModal = useCallback((workflow) => {
    const parsedAction = parseActionData(workflow.action);

    setEditingWorkflow({
      ...workflow,
      actionType: workflow.actionType || 'webhook',
      webhookUrl: parsedAction.webhookUrl || '',
      credentialId: parsedAction.credentialId || '',
      manualToken: parsedAction.token || '',
      method: parsedAction.method || 'POST',
      contextCount: parsedAction.contextCount || 0,
      messageTemplateId: parsedAction.messageTemplateId || '',
      customMessage: parsedAction.customMessage || '',
      contactFilters: parsedAction.contactFilters || null,
      autoExecute: parsedAction.autoExecute || false,
      nextWorkflowId: parsedAction.nextWorkflowId || '',
      schedule: parsedAction.schedule || {
        enabled: false,
        intervalDays: 0,
        intervalHours: 0,
        intervalMinutes: 0,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        startTime: ''
      },
    });
    setWorkflowModalMode('edit');
    setShowWorkflowModal(true);
    setShowIconPicker(false);
  }, []);

  const closeWorkflowModal = useCallback(() => {
    setShowWorkflowModal(false);
    setShowIconPicker(false);
    setIsSubmitting(false);
    if (workflowModalMode === 'create') {
      setNewWorkflow({ ...initialWorkflowState });
    } else {
      setEditingWorkflow(null);
    }
  }, [workflowModalMode]);

  const handleSubmit = useCallback(async (createHandler, updateHandler) => {
    if (isSubmitting) return;

    const workflow = workflowModalMode === 'create' ? newWorkflow : editingWorkflow;
    if (!validateWorkflowFields(workflow, warning, t)) {
      return;
    }

    setIsSubmitting(true);
    try {
      // Pass current action when editing to handle schedule disabling
      const currentAction = workflowModalMode === 'edit' ? workflow.action : null;
      const payload = buildWorkflowPayload(workflow, currentAction);
      let success = false;

      if (workflowModalMode === 'create') {
        success = await createHandler(payload);
      } else if (workflow?.id) {
        success = await updateHandler(workflow.id, payload);
      }

      if (success) {
        closeWorkflowModal();
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [closeWorkflowModal, editingWorkflow, isSubmitting, newWorkflow, t, warning, workflowModalMode]);

  return {
    showWorkflowModal,
    workflowModalMode,
    newWorkflow,
    setNewWorkflow,
    editingWorkflow,
    setEditingWorkflow,
    showIconPicker,
    setShowIconPicker,
    isSubmitting,
    openCreateModal,
    openEditModal,
    closeWorkflowModal,
    handleSubmit,
  };
};

export default useWorkflowModal;
