import React, { useState, useEffect, useRef } from 'react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import ToastContainer from '../../components/ui/ToastContainer';
import Confirm from '../../components/ui/Confirm';
import WorkflowHeader from './components/WorkflowHeader';
import WorkflowTabs from './components/WorkflowTabs';
import WorkflowToolbar from './components/WorkflowToolbar';
import WorkflowList from './components/WorkflowList';
import WorkflowModal from './components/WorkflowModal';
import CredentialModal from './components/CredentialModal';
import ScheduleConfigModal from './components/ScheduleConfigModal';
import { useWorkflows } from './hooks/useWorkflows';
import { useWorkflowFilters } from './hooks/useWorkflowFilters';
import { useWorkflowModal } from './hooks/useWorkflowModal';
import { useCredentialManager } from './hooks/useCredentialManager';
import { useWorkflowExpansion } from './hooks/useWorkflowExpansion';
import { parseActionData, buildActionData } from './utils/workflowHelpers';
import { getDataProvider } from '../../services/dataProvider';
import whatsappService from '../../services/whatsapp';
import { customTagService } from '../../services/customTagService';
import { messageService } from '../../services/messageService';
import workflowSchedulerService from '../../services/workflowSchedulerService';
import TransferFormatModal from '../../components/ui/TransferFormatModal';
import { normalizeField, parseNumber, readCsvFile, readJsonFile } from '../../utils/configTransfer';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import WorkflowDesigner from './components/designer/WorkflowDesigner';
import { getTerminalLinkedWorkflowId } from './utils/workflowGraph';

const Workflows = () => {
  const { t } = useTranslation();
  const { toasts, hideToast, success, error, warning } = useToast();
  const { hasOperation } = useExtensionPermissions();
  const canCreateWorkflow = hasOperation('workflow:create');
  const canUpdateWorkflow = hasOperation('workflow:update');
  const canDeleteWorkflow = hasOperation('workflow:delete');

  const workflowsHook = useWorkflows(t, { success, error, warning });
  const filtersHook = useWorkflowFilters(workflowsHook.workflows);
  const modalHook = useWorkflowModal(t, { warning });
  const credentialHook = useCredentialManager(t, { success, error, warning });
  const expansionHook = useWorkflowExpansion();

  // Message templates state
  const [messageTemplates, setMessageTemplates] = useState([]);

  // Contact labels and custom tags state
  const [availableLabels, setAvailableLabels] = useState([]);
  const [availableCustomTags, setAvailableCustomTags] = useState([]);

  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    type: 'warning',
    confirmText: t('confirm'),
    cancelText: t('cancel'),
  });

  // Schedule modal state
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [selectedWorkflowForSchedule, setSelectedWorkflowForSchedule] = useState(null);
  const [transferDialog, setTransferDialog] = useState({ isOpen: false, mode: 'export' });
  const [selectedImportFormat, setSelectedImportFormat] = useState('json');
  const [workflowView, setWorkflowView] = useState('list');
  const importInputRef = useRef(null);

  const {
    loading,
    workflows,
    createWorkflow,
    updateWorkflow,
    deleteWorkflow,
    changePriority,
    exportWorkflows,
    importWorkflows,
  } = workflowsHook;

  const {
    filteredWorkflows,
    searchTerm,
    setSearchTerm,
    activeTab,
    setActiveTab,
    autoExecuteFilter,
    setAutoExecuteFilter,
    customCount,
    defaultCount,
    periodicCount,
  } = filtersHook;

  // Expose function to switch tabs globally
  useEffect(() => {
    window.setWorkflowActiveTab = setActiveTab;
    return () => {
      delete window.setWorkflowActiveTab;
    };
  }, [setActiveTab]);

  const {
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
  } = modalHook;

  const {
    credentials,
    showCredentialModal,
    setShowCredentialModal,
    credentialFormData,
    setCredentialFormData,
    createCredential,
    resetCredentialForm,
  } = credentialHook;

  const { toggleWorkflowExpansion, isExpanded } = expansionHook;

  const currentWorkflow = workflowModalMode === 'create' ? newWorkflow : editingWorkflow;
  const setCurrentWorkflow = workflowModalMode === 'create' ? setNewWorkflow : setEditingWorkflow;

  const handleDeleteWorkflow = (id) => {
    if (!canDeleteWorkflow) {
      error(t('error'), 'No permission');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: t('deleteWorkflow'),
      message: t('confirmDeleteWorkflow'),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel'),
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        await deleteWorkflow(id);
      }
    });
  };

  const handleImportChange = async (event) => {
    if (!canCreateWorkflow && !canUpdateWorkflow) {
      event.target.value = '';
      error(t('error'), 'No permission');
      return;
    }
    const file = event.target.files[0];
    if (!file) return;

    try {
      const importedWorkflows = selectedImportFormat === 'csv'
        ? await readCsvFile(file)
        : await readJsonFile(file);

      if (!Array.isArray(importedWorkflows)) {
        error(t('error'), t('invalidWorkflowFile'));
        event.target.value = '';
        return;
      }

      const normalizedWorkflows = importedWorkflows
        .map((workflow) => ({
          id: normalizeField(workflow, ['id', 'ID']) || undefined,
          name: normalizeField(workflow, ['name', 'Name']) || '',
          action: normalizeField(workflow, ['action', 'Action']) || '',
          checked: parseNumber(normalizeField(workflow, ['checked', 'Checked']), 0),
          icon: normalizeField(workflow, ['icon', 'Icon']) || 'workflow',
          label: normalizeField(workflow, ['label', 'Label']) || 'frontend',
          description: normalizeField(workflow, ['description', 'Description']) || '',
          isDefault: false,
          priority: parseNumber(normalizeField(workflow, ['priority', 'Priority']), 0),
          version: parseNumber(normalizeField(workflow, ['version', 'Version']), 1),
        }))
        .filter((workflow) => workflow.name || workflow.action);

      event.target.value = '';

      if (normalizedWorkflows.length === 0) {
        error(t('error'), t('invalidWorkflowFile'));
        return;
      }

      setConfirmDialog({
        isOpen: true,
        title: t('importWorkflows'),
        message: t('confirmImportWorkflows').replace('{count}', normalizedWorkflows.length),
        type: 'warning',
        confirmText: t('import'),
        cancelText: t('cancel'),
        onConfirm: async () => {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          await importWorkflows(normalizedWorkflows.map(workflow => ({ ...workflow })));
        }
      });
    } catch (err) {
      debugLogger.error('Failed to parse workflow file:', err);
      error(t('error'), t('invalidWorkflowFile'));
      event.target.value = '';
    }
  };

  const openTransferDialog = (mode) => {
    setTransferDialog({ isOpen: true, mode });
  };

  const closeTransferDialog = () => {
    setTransferDialog({ isOpen: false, mode: 'export' });
  };

  const handleTransferFormatSelect = (format) => {
    if (transferDialog.mode === 'export') {
      closeTransferDialog();
      exportWorkflows(format);
      return;
    }

    setSelectedImportFormat(format);
    closeTransferDialog();
    if (importInputRef.current) {
      importInputRef.current.value = '';
      importInputRef.current.click();
    }
  };

  const handleWorkflowSubmit = async () => {
    if (workflowModalMode === 'create' && !canCreateWorkflow) {
      warning(t('warning'), 'No permission');
      return;
    }
    if (workflowModalMode === 'edit' && !canUpdateWorkflow) {
      warning(t('warning'), 'No permission');
      return;
    }
    await handleSubmit(createWorkflow, updateWorkflow);

    // Refresh scheduler cache to pick up any schedule changes
    try {
      await workflowSchedulerService.refreshCache();
    } catch (err) {
      debugLogger.error('[Workflows] Failed to refresh scheduler cache:', err);
    }
  };

  const handleCredentialModalClose = () => {
    setShowCredentialModal(false);
    resetCredentialForm();
  };

  const handleCredentialCreate = async () => {
    const newCredential = await createCredential();
    if (newCredential) {
      if (workflowModalMode === 'edit') {
        setEditingWorkflow(prev => prev ? ({ ...prev, credentialId: newCredential.id }) : prev);
      } else {
        setNewWorkflow(prev => ({ ...prev, credentialId: newCredential.id }));
      }
    }
  };

  const loadMessageTemplates = async () => {
    try {
      const templates = await messageService.list();
      debugLogger.log('[Workflows] Loaded message templates:', templates);
      setMessageTemplates(templates || []);
    } catch (err) {
      debugLogger.error('[Workflows] Failed to load message templates:', err);
    }
  };

  const loadContactLabelsAndTags = async () => {
    try {
      // Load WhatsApp labels using the correct service
      const whatsappLabelsResult = await whatsappService.request('GET_ALL_LABELS');
      debugLogger.log('[Workflows] Loaded WhatsApp labels:', whatsappLabelsResult);
      setAvailableLabels(whatsappLabelsResult || []);

      // Load custom tags using the correct service
      await customTagService.migrateFromSettings();
      const customTagsResult = await customTagService.list();
      const tagNames = customTagsResult.map(tag => tag.name);
      debugLogger.log('[Workflows] Loaded custom tags:', tagNames);
      setAvailableCustomTags(tagNames);
    } catch (err) {
      debugLogger.error('[Workflows] Failed to load contact labels and tags:', err);
    }
  };

  // Load message templates and contact data on mount
  useEffect(() => {
    loadMessageTemplates();
    loadContactLabelsAndTags();
  }, []);

  useEffect(() => {
    if (workflowView !== 'designer') return;
    const fullDrawerWidth = Math.max(
      window.screen?.availWidth || 0,
      window.screen?.width || 0,
      window.innerWidth
    ) * 0.9;
    whatsappService.sendToContent('RESIZE_DRAWER', { width: fullDrawerWidth });
  }, [workflowView]);

  const handleConfigureSchedule = (workflow) => {
    setSelectedWorkflowForSchedule(workflow);
    setShowScheduleModal(true);
  };

  const handleSaveSchedule = async (scheduleConfig) => {
    if (!canUpdateWorkflow) {
      warning(t('warning'), 'No permission');
      return;
    }
    try {
      const actionData = parseActionData(selectedWorkflowForSchedule.action);

      // Merge schedule configuration
      const mergedSchedule = {
        ...actionData.schedule,
        ...scheduleConfig
      };

      // Calculate nextRunAt if schedule is enabled
      if (mergedSchedule.enabled) {
        mergedSchedule.nextRunAt = workflowSchedulerService.calculateNextRun(mergedSchedule);
      }

      actionData.schedule = mergedSchedule;

      await updateWorkflow(selectedWorkflowForSchedule.id, {
        action: JSON.stringify(actionData)
      });

      success(t('success'), t('scheduleSaved'));

      // Refresh scheduler cache to pick up the new schedule
      await workflowSchedulerService.refreshCache();
    } catch (err) {
      debugLogger.error('Failed to save schedule:', err);
      error(t('error'), t('failedToSaveSchedule'));
    }
  };

  const handleSaveWorkflowGraph = async (workflow, workflowGraph) => {
    if (!canUpdateWorkflow) {
      warning(t('warning'), 'No permission');
      return;
    }

    try {
      const actionData = parseActionData(workflow.action);
      actionData.workflowGraph = workflowGraph;
      const terminalLinkedWorkflowId = getTerminalLinkedWorkflowId(workflowGraph);
      if (terminalLinkedWorkflowId) {
        actionData.nextWorkflowId = terminalLinkedWorkflowId;
      } else {
        delete actionData.nextWorkflowId;
      }

      await updateWorkflow(workflow.id, {
        action: JSON.stringify(actionData),
      });

      await workflowSchedulerService.refreshCache();
    } catch (err) {
      debugLogger.error('[Workflows] Failed to save workflow graph:', err);
      error(t('error'), t('failedToSaveWorkflowGraph') || 'Failed to save workflow graph');
    }
  };

  const buildWorkflowGraphActionData = (workflowGraph) => {
    const actionData = { workflowGraph };
    const terminalLinkedWorkflowId = getTerminalLinkedWorkflowId(workflowGraph);
    if (terminalLinkedWorkflowId) {
      actionData.nextWorkflowId = terminalLinkedWorkflowId;
    }
    return actionData;
  };

  const handleCreateWorkflowGraph = async (workflow, workflowGraph) => {
    if (!canCreateWorkflow) {
      warning(t('warning'), 'No permission');
      return null;
    }

    const createdWorkflow = await createWorkflow({
      name: workflow.name.trim(),
      label: workflow.label || 'frontend',
      description: workflow.description?.trim() || '',
      icon: workflow.icon || 'Workflow',
      isDefault: false,
      priority: workflow.priority || 0,
      checked: 0,
      action: buildWorkflowGraphActionData(workflowGraph),
      actionType: 'workflowGraph',
    });

    try {
      await workflowSchedulerService.refreshCache();
    } catch (err) {
      debugLogger.error('[Workflows] Failed to refresh scheduler cache:', err);
    }

    return createdWorkflow;
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className={`flex-1 overflow-y-auto ${workflowView === 'designer' ? 'p-4 md:p-6' : 'p-6'}`}>
      <WorkflowHeader
        title={t('workflows')}
        description={t('workflowsDescription')}
        canAddWorkflow={canCreateWorkflow && (activeTab === 'custom' || activeTab === 'periodic')}
        onAddWorkflow={openCreateModal}
        t={t}
      />

      <WorkflowTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        customCount={customCount}
        defaultCount={defaultCount}
        periodicCount={periodicCount}
        t={t}
      />

      <div className="mb-5 inline-flex rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1 shadow-sm">
        {[
          { key: 'list', label: t('list') || 'List' },
          { key: 'designer', label: t('designer') || 'Designer' },
        ].map(view => (
          <button
            key={view.key}
            type="button"
            onClick={() => setWorkflowView(view.key)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${workflowView === view.key
              ? 'bg-wa-green text-white'
              : 'text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700'}`}
          >
            {view.label}
          </button>
        ))}
      </div>

      <div className={workflowView === 'designer' ? 'max-w-none space-y-6' : 'max-w-6xl space-y-6'}>
        {workflowView === 'list' ? (
          <>
            <WorkflowToolbar
              t={t}
              searchTerm={searchTerm}
              onSearchChange={setSearchTerm}
              onClearSearch={() => setSearchTerm('')}
              autoExecuteFilter={autoExecuteFilter}
              onAutoExecuteChange={setAutoExecuteFilter}
              onExportClick={() => openTransferDialog('export')}
              onImportClick={() => openTransferDialog('import')}
              disableExport={workflows.filter(workflow => !workflow.isDefault).length === 0}
              canImport={canCreateWorkflow || canUpdateWorkflow}
            />

            <input
              ref={importInputRef}
              type="file"
              accept={selectedImportFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'}
              className="hidden"
              onChange={handleImportChange}
            />

            <WorkflowList
              t={t}
              filteredWorkflows={filteredWorkflows}
              searchTerm={searchTerm}
              activeTab={activeTab}
              onAddWorkflow={openCreateModal}
              onEditWorkflow={openEditModal}
              onDeleteWorkflow={handleDeleteWorkflow}
              onChangePriority={changePriority}
              toggleWorkflowExpansion={toggleWorkflowExpansion}
              isExpanded={isExpanded}
              credentials={credentials}
              onConfigureSchedule={handleConfigureSchedule}
              availableWorkflows={workflows}
              canAddWorkflow={canCreateWorkflow}
              canUpdate={canUpdateWorkflow}
              canDelete={canDeleteWorkflow}
            />
          </>
        ) : (
          <WorkflowDesigner
            t={t}
            workflows={workflows}
            canUpdate={canUpdateWorkflow}
            canCreate={canCreateWorkflow}
            onSaveGraph={handleSaveWorkflowGraph}
            onCreateGraph={handleCreateWorkflowGraph}
            credentials={credentials}
            messageTemplates={messageTemplates}
            availableLabels={availableLabels}
            availableCustomTags={availableCustomTags}
          />
        )}
      </div>

      <ToastContainer toasts={toasts} onHideToast={hideToast} />

      <Confirm
        isOpen={confirmDialog.isOpen}
        onClose={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmDialog.onConfirm}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText={confirmDialog.cancelText}
        type={confirmDialog.type}
      />

      <WorkflowModal
        t={t}
        isOpen={showWorkflowModal}
        mode={workflowModalMode}
        workflow={currentWorkflow}
        setWorkflow={setCurrentWorkflow}
        onClose={closeWorkflowModal}
        onSubmit={handleWorkflowSubmit}
        isSubmitting={isSubmitting}
        showIconPicker={showIconPicker}
        setShowIconPicker={setShowIconPicker}
        credentials={credentials}
        onOpenCredentialModal={() => setShowCredentialModal(true)}
        messageTemplates={messageTemplates}
        availableLabels={availableLabels}
        availableCustomTags={availableCustomTags}
        availableWorkflows={workflows}
      />

      <CredentialModal
        t={t}
        isOpen={showCredentialModal}
        onClose={handleCredentialModalClose}
        onSubmit={handleCredentialCreate}
        credentialFormData={credentialFormData}
        setCredentialFormData={setCredentialFormData}
      />

      <ScheduleConfigModal
        t={t}
        isOpen={showScheduleModal}
        onClose={() => setShowScheduleModal(false)}
        workflow={selectedWorkflowForSchedule}
        onSave={handleSaveSchedule}
      />

      <TransferFormatModal
        isOpen={transferDialog.isOpen}
        mode={transferDialog.mode}
        title={transferDialog.mode === 'export' ? (t('export') || 'Export') : (t('import') || 'Import')}
        description={transferDialog.mode === 'export'
          ? 'Choose the format to export custom workflows.'
          : 'Choose the format of the workflow file you want to import.'}
        onClose={closeTransferDialog}
        onSelect={handleTransferFormatSelect}
      />
    </div>
  );
};

export default Workflows;
