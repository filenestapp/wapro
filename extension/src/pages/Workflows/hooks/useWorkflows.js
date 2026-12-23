import { useCallback, useEffect, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { hybridDataProvider } from '../../../services/dataProviders/hybridProvider';
import { exportRecords } from '../../../utils/configTransfer';
import { importedFlowAction, withoutFlowAccess } from '../../../utils/actionSecrets';

export const useWorkflows = (t, { success, error, warning }) => {
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadWorkflows = useCallback(async () => {
    try {
      setLoading(true);
      const allWorkflows = await hybridDataProvider.actions.list();
      setWorkflows(allWorkflows);
    } catch (err) {
      debugLogger.error('Failed to load workflows:', err);
      error(t('error'), t('failedToLoadWorkflows'));
    } finally {
      setLoading(false);
    }
  }, [error, t]);

  useEffect(() => {
    loadWorkflows();
  }, [loadWorkflows]);

  const createWorkflow = useCallback(async (workflow) => {
    try {
      const createdWorkflow = await hybridDataProvider.actions.create(workflow);
      await loadWorkflows();
      success(t('success'), t('workflowAdded'));
      return createdWorkflow || true;
    } catch (err) {
      debugLogger.error('Failed to add workflow:', err);
      error(t('error'), t('failedToAddWorkflow'));
      return false;
    }
  }, [error, loadWorkflows, success, t]);

  const updateWorkflow = useCallback(async (id, data) => {
    try {
      if (data.action && typeof data.action === 'string') {
        try {
          data.action = JSON.parse(data.action);
        } catch (e) {
          // keep as string if invalid JSON
        }
      }
      await hybridDataProvider.actions.update(id, data);
      await loadWorkflows();
      success(t('success'), t('workflowUpdated'));
      return true;
    } catch (err) {
      debugLogger.error('Failed to update workflow:', err);
      error(t('error'), t('failedToUpdateWorkflow'));
      return false;
    }
  }, [error, loadWorkflows, success, t]);

  const deleteWorkflow = useCallback(async (id) => {
    try {
      await hybridDataProvider.actions.delete(id);
      await loadWorkflows();
      success(t('success'), t('workflowDeleted'));
    } catch (err) {
      debugLogger.error('Failed to delete workflow:', err);
      error(t('error'), t('failedToDeleteWorkflow'));
    }
  }, [error, loadWorkflows, success, t]);

  const changePriority = useCallback(async (id, direction) => {
    const workflow = workflows.find(item => item.id === id);
    if (!workflow) return;

    const newPriority = direction === 'up'
      ? (workflow.priority || 0) + 1
      : Math.max(0, (workflow.priority || 0) - 1);

    try {
      await hybridDataProvider.actions.update(id, { priority: newPriority });
      await loadWorkflows();
    } catch (err) {
      debugLogger.error('Failed to change priority:', err);
      error(t('error'), t('failedToChangePriority'));
    }
  }, [error, loadWorkflows, t, workflows]);

  const exportWorkflows = useCallback((format = 'json', include = () => true) => {
    const customWorkflows = workflows.filter(workflow => !workflow.isDefault && include(workflow));
    if (customWorkflows.length === 0) {
      warning(t('warning'), t('noWorkflowsToExport'));
      return;
    }

    try {
      const exportData = customWorkflows.map(
        ({ id, name, action, checked, icon, label, description, priority, version }) => ({
          id,
          name,
          action: withoutFlowAccess(action),
          checked,
          icon,
          label,
          description,
          isDefault: false,
          priority,
          version,
        })
      );
      const accessLeftOut = exportData.some(({ action }, index) => action !== customWorkflows[index].action);
      exportRecords({
        format,
        rows: exportData,
        columns: [
          { key: 'id', header: 'id' },
          { key: 'name', header: 'name' },
          { key: 'action', header: 'action' },
          { key: 'checked', header: 'checked' },
          { key: 'icon', header: 'icon' },
          { key: 'label', header: 'label' },
          { key: 'description', header: 'description' },
          { key: 'isDefault', header: 'isDefault' },
          { key: 'priority', header: 'priority' },
          { key: 'version', header: 'version' },
        ],
        filenameBase: 'wa-plus-workflows',
      });

      success(t('success'), t('workflowsExported'));
      if (accessLeftOut) warning(t('warning'), t('fpExportWithoutTokens'));
    } catch (err) {
      debugLogger.error('Failed to export workflows:', err);
      error(t('error'), t('exportFailed'));
    }
  }, [error, success, t, warning, workflows]);

  const importWorkflows = useCallback(async (workflowsToImport) => {
    try {
      // Files carry no keys or tokens, so a flow that is still here keeps its own.
      const current = new Map((await hybridDataProvider.actions.list()).map((workflow) => [workflow.id, workflow.action]));
      await hybridDataProvider.actions.bulkUpsert(workflowsToImport.map((workflow) => ({
        ...workflow,
        action: importedFlowAction(workflow.action, current.get(workflow.id)),
      })));
      await loadWorkflows();
      success(
        t('success'),
        t('workflowsImported').replace('{count}', workflowsToImport.length)
      );
    } catch (err) {
      debugLogger.error('Failed to import workflows:', err);
      error(t('error'), t('importFailed'));
    }
  }, [error, loadWorkflows, success, t]);

  return {
    loading,
    workflows,
    loadWorkflows,
    createWorkflow,
    updateWorkflow,
    deleteWorkflow,
    changePriority,
    exportWorkflows,
    importWorkflows,
  };
};

export default useWorkflows;
