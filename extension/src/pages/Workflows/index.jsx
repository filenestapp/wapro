import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Loader, MoreHorizontal, Plus, Search, Upload, Workflow as WorkflowIcon } from 'lucide-react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { useToast } from '../../hooks/useToast';
import { useIntegrationActions } from '../../hooks/useIntegrationActions';
import ToastContainer from '../../components/ui/ToastContainer';
import Confirm from '../../components/ui/Confirm';
import SharedContentNotice from '../../components/sync/SharedContentNotice';
import TransferFormatModal from '../../components/ui/TransferFormatModal';
import { normalizeField, parseNumber, readCsvFile, readJsonFile } from '../../utils/configTransfer';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import whatsappService from '../../services/whatsapp';
import { customTagService } from '../../services/customTagService';
import { hybridDataProvider } from '../../services/dataProviders/hybridProvider';
import { messageService } from '../../services/messageService';
import workflowSchedulerService from '../../services/workflowSchedulerService';
import { workflowService } from '../../services/workflowService';
import FlowEditor from './components/FlowEditor';
import FlowRow from './components/FlowRow';
import WorkflowDesigner from './components/designer/WorkflowDesigner';
import { useWorkflows } from './hooks/useWorkflows';
import { buildWorkflowPayload, initialWorkflowState, parseActionData } from './utils/workflowHelpers';
import { getTerminalLinkedWorkflowId } from './utils/workflowGraph';
import { actionBlockedFor, flowBlockedFor, graphBlockedFor, useWorkflowAccess } from './utils/workflowAccess';
import { useWaitingForChats } from './hooks/useWaitingForChats';
import { sendsToEverybody } from './utils/flowAudience';
import { flowSentence, flowType, groupFlows } from './utils/flowSentences';

const GROUPS = ['schedule', 'chat', 'backend'];

/** A Flow can have run while it was open here. With its old times it would run again. */
const storedAction = async (workflow) => (await hybridDataProvider.actions.get(workflow.id))?.action || workflow.action;

const countRecipients = async (filters) => (await workflowService.getRecipients(filters)).length;

/** The editor's form for a stored flow. */
const toForm = (workflow) => {
  const action = parseActionData(workflow.action);
  return {
    ...workflow,
    actionType: flowType(workflow, action),
    actionId: action.actionId || '',
    contextCount: action.contextCount ?? 0,
    messageTemplateId: action.messageTemplateId || '',
    customMessage: action.customMessage || '',
    contactFilters: action.contactFilters || null,
    nextWorkflowId: action.nextWorkflowId || '',
    schedule: action.schedule || { ...initialWorkflowState.schedule },
  };
};

const Workflows = () => {
  const waitingAt = useWaitingForChats();
  const { t } = useTranslation();
  const { toasts, hideToast, success, error, warning } = useToast();
  const { hasOperation, pagePermissions } = useExtensionPermissions();
  const canCreate = hasOperation('workflow:create');
  const canUpdate = hasOperation('workflow:update');
  const canDelete = hasOperation('workflow:delete');
  const access = useWorkflowAccess(pagePermissions);
  const { actions, problem: actionsProblem, actionName } = useIntegrationActions(t, access.integrations);

  const { loading, workflows, loadWorkflows, createWorkflow, updateWorkflow, deleteWorkflow, changePriority, exportWorkflows, importWorkflows } =
    useWorkflows(t, { success, error, warning });
  const [messageTemplates, setMessageTemplates] = useState([]);
  const [labels, setLabels] = useState([]);
  const [tags, setTags] = useState([]);
  const [view, setView] = useState('list');
  const [search, setSearch] = useState('');
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editor, setEditor] = useState(null); // { mode, form }
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState({ isOpen: false });
  const [transfer, setTransfer] = useState({ isOpen: false, mode: 'export' });
  const [importFormat, setImportFormat] = useState('json');
  const importRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    messageService.list()
      .then((list) => setMessageTemplates(list || []))
      .catch((err) => debugLogger.error('[Flows] Failed to load templates:', err));
    (async () => {
      try {
        setLabels((await whatsappService.request('GET_ALL_LABELS')) || []);
        await customTagService.migrateFromSettings();
        setTags((await customTagService.list()).map((tag) => tag.name));
      } catch (err) {
        debugLogger.error('[Flows] Failed to load labels and tags:', err);
      }
    })();
  }, []);

  useEffect(() => {
    if (view !== 'designer') return;
    const width = Math.max(window.screen?.availWidth || 0, window.screen?.width || 0, window.innerWidth) * 0.9;
    whatsappService.sendToContent('RESIZE_DRAWER', { width });
  }, [view]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (!menuRef.current?.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const templateName = useCallback(
    (id) => {
      const template = messageTemplates.find((item) => item.id === id);
      return template?.template || template?.name || '';
    },
    [messageTemplates],
  );
  const labelName = useCallback((id) => labels.find((label) => label.id === id)?.name || id, [labels]);
  const flowName = useCallback((id) => workflows.find((workflow) => workflow.id === id)?.name || '', [workflows]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return workflows;
    return workflows.filter((workflow) => [workflow.name, workflow.description].some((text) => text?.toLowerCase().includes(term)));
  }, [workflows, search]);
  const groups = useMemo(() => groupFlows(visible), [visible]);
  const ownCount = workflows.filter((workflow) => !workflow.isDefault).length;

  const refreshScheduler = async () => {
    try {
      await workflowSchedulerService.refreshCache();
    } catch (err) {
      debugLogger.error('[Flows] Failed to refresh scheduler cache:', err);
    }
  };

  // Without integration access a new flow starts as a message flow, never as an unusable integration form.
  const openNew = () => setEditor({
    mode: 'create',
    form: {
      ...initialWorkflowState,
      ...(access.integrations ? {} : { actionType: 'message' }),
      schedule: { ...initialWorkflowState.schedule },
    },
  });
  const openEdit = (workflow) => setEditor({ mode: 'edit', form: toForm(workflow), original: workflow });
  const editorLocked = Boolean(editor?.original) && flowBlockedFor(access, editor.original);
  const closeEditor = useCallback(() => setEditor(null), []);
  const setForm = useCallback((update) => setEditor((current) => (current ? { ...current, form: update(current.form) } : current)), []);

  const saveFlow = async (draft) => {
    if (!(editor.mode === 'create' ? canCreate : canUpdate)) {
      warning(t('warning'), t('fpNoPermission'));
      return;
    }
    setSaving(true);
    try {
      const current = editor.original ? await storedAction(editor.original) : null;
      const payload = buildWorkflowPayload({ ...draft, label: draft.label || 'frontend', description: draft.description || '' }, current);
      if (editorLocked || actionBlockedFor(access, payload.action)) {
        warning(t('warning'), t('fpIntegrationLocked'));
        return;
      }
      const ok = editor.mode === 'create' ? await createWorkflow(payload) : await updateWorkflow(draft.id, payload);
      if (ok) {
        setEditor(null);
        await refreshScheduler();
      }
    } catch (err) {
      debugLogger.error('[Flows] Failed to read the stored flow:', err);
      error(t('error'), t('failedToUpdateWorkflow'));
    } finally {
      setSaving(false);
    }
  };

  const askDelete = (workflow) => {
    if (!canDelete) {
      error(t('error'), t('fpNoPermission'));
      return;
    }
    setConfirm({
      isOpen: true,
      title: t('fpDeleteTitle', { name: workflow.name }),
      message: t('fpDeleteBody'),
      type: 'danger',
      confirmText: t('lbDelete'),
      onConfirm: async () => {
        setConfirm({ isOpen: false });
        await deleteWorkflow(workflow.id);
        setEditor((current) => (current?.form?.id === workflow.id ? null : current));
        await refreshScheduler();
      },
    });
  };

  const handleImportChange = async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!canCreate && !canUpdate) {
      error(t('error'), t('fpNoPermission'));
      return;
    }
    try {
      const imported = importFormat === 'csv' ? await readCsvFile(file) : await readJsonFile(file);
      if (!Array.isArray(imported)) throw new Error('not a list');
      const normalized = imported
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
      if (!normalized.length) throw new Error('empty');
      // Flows that run integration actions are not imported without that access.
      const allowed = normalized.filter((workflow) => !flowBlockedFor(access, workflow));
      const skipped = normalized.length - allowed.length;
      if (skipped) warning(t('warning'), t('fpIntegrationSkipped', { count: skipped }));
      if (!allowed.length) return;
      setConfirm({
        isOpen: true,
        title: t('importWorkflows'),
        message: t('confirmImportWorkflows').replace('{count}', allowed.length),
        type: 'warning',
        confirmText: t('import'),
        onConfirm: async () => {
          setConfirm({ isOpen: false });
          await importWorkflows(allowed);
        },
      });
    } catch (err) {
      debugLogger.error('[Flows] Failed to read import file:', err);
      error(t('error'), t('invalidWorkflowFile'));
    }
  };

  const chooseTransferFormat = (format) => {
    const { mode } = transfer;
    setTransfer({ isOpen: false, mode: 'export' });
    if (mode === 'export') {
      // Flows this plan and role cannot use (steps that run integration actions) stay out of the file.
      const blocked = (workflow) => flowBlockedFor(access, workflow);
      const skipped = workflows.filter(blocked).length;
      if (skipped) warning(t('warning'), t('fpIntegrationSkipped', { count: skipped }));
      exportWorkflows(format, (workflow) => !blocked(workflow));
      return;
    }
    setImportFormat(format);
    setTimeout(() => importRef.current?.click(), 0);
  };

  const graphActionData = (actionData, graph) => {
    const next = { ...actionData, workflowGraph: graph };
    const linked = getTerminalLinkedWorkflowId(graph);
    if (linked) next.nextWorkflowId = linked;
    else delete next.nextWorkflowId;
    return next;
  };

  const saveGraph = async (workflow, graph) => {
    if (!canUpdate) {
      warning(t('warning'), t('fpNoPermission'));
      return;
    }
    if (graphBlockedFor(access, graph) || flowBlockedFor(access, workflow)) {
      warning(t('warning'), t('fpIntegrationLocked'));
      return;
    }
    try {
      await updateWorkflow(workflow.id, { action: JSON.stringify(graphActionData(parseActionData(await storedAction(workflow)), graph)) });
      await refreshScheduler();
    } catch (err) {
      debugLogger.error('[Flows] Failed to save flow chart:', err);
      error(t('error'), t('failedToSaveWorkflowGraph'));
    }
  };

  const createGraph = async (workflow, graph) => {
    if (!canCreate) {
      warning(t('warning'), t('fpNoPermission'));
      return null;
    }
    if (graphBlockedFor(access, graph)) {
      warning(t('warning'), t('fpIntegrationLocked'));
      return null;
    }
    const created = await createWorkflow({
      name: workflow.name.trim(),
      label: workflow.label || 'frontend',
      description: workflow.description?.trim() || '',
      icon: workflow.icon || 'Workflow',
      isDefault: false,
      priority: workflow.priority || 0,
      checked: 0,
      action: graphActionData({}, graph),
      actionType: 'workflowGraph',
    });
    await refreshScheduler();
    return created;
  };

  const renderRows = (list, { builtIn = false } = {}) => (
    <ul className="divide-y divide-gray-100 py-1 dark:divide-gray-700/70">
      {list.map((workflow, index) => {
        const sentence = builtIn ? null : flowSentence(workflow, t, { templateName, labelName, actionName });
        return (
          <FlowRow
            key={workflow.id}
            workflow={workflow}
            sentence={sentence}
            nextName={sentence?.nextWorkflowId ? flowName(sentence.nextWorkflowId) || t('fpMissingFlow') : ''}
            waitsForChats={waitingAt > 0 && !!sentence?.nextRunAt && sentence.nextRunAt.getTime() <= waitingAt && sendsToEverybody(workflow, workflows)}
            onOpen={() => openEdit(workflow)}
            onMoveUp={canUpdate && index > 0 ? () => changePriority(workflow.id, 'up') : null}
            onMoveDown={canUpdate && index < list.length - 1 ? () => changePriority(workflow.id, 'down') : null}
            onDelete={!builtIn && canDelete ? () => askDelete(workflow) : null}
            t={t}
          />
        );
      })}
    </ul>
  );

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#FAF9FF] dark:bg-gray-900">
        <Loader className="h-6 w-6 animate-spin text-wa-green" aria-label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className={`mx-auto flex flex-col gap-4 py-6 ${view === 'designer' ? 'max-w-none px-4 md:px-6' : 'max-w-4xl px-6'}`}>
          <header className="flex flex-wrap items-center gap-3">
            <div className="mr-auto min-w-0">
              <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('fpTitle')}</h1>
              <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{t('fpSubtitle')}</p>
            </div>

            <div role="radiogroup" aria-label={t('fpView')} className="flex gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
              {['list', 'designer'].map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={view === option}
                  onClick={() => setView(option)}
                  className={`h-8 whitespace-nowrap rounded-lg px-3 text-sm ${
                    view === option
                      ? 'bg-white font-medium text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                      : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                  }`}
                >
                  {t(`fpView_${option}`)}
                </button>
              ))}
            </div>

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-label={t('fpMore')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 z-30 mt-2 w-48 rounded-2xl border border-gray-100 bg-white p-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                  {(canCreate || canUpdate) && (
                    <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setTransfer({ isOpen: true, mode: 'import' }); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                      <Upload className="h-4 w-4 text-gray-500" aria-hidden="true" />
                      {t('fpImport')}
                    </button>
                  )}
                  <button type="button" role="menuitem" disabled={!ownCount} onClick={() => { setMenuOpen(false); setTransfer({ isOpen: true, mode: 'export' }); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:text-gray-200 dark:hover:bg-gray-700">
                    <Download className="h-4 w-4 text-gray-500" aria-hidden="true" />
                    {t('fpExport')}
                  </button>
                </div>
              )}
            </div>

            {canCreate && view === 'list' && (
              <button type="button" onClick={openNew} className="btn-primary inline-flex h-10 items-center gap-2 rounded-xl px-4 py-0 text-sm">
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('fpNewFlow')}
              </button>
            )}
          </header>

          <SharedContentNotice onSynced={() => loadWorkflows({ quiet: true })} />

          <input ref={importRef} type="file" accept={importFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'} className="hidden" onChange={handleImportChange} />

          {view === 'designer' ? (
            <WorkflowDesigner
              t={t}
              workflows={workflows}
              canUpdate={canUpdate}
              canCreate={canCreate}
              onSaveGraph={saveGraph}
              onCreateGraph={createGraph}
              integrationsAllowed={access.integrations}
              actions={actions}
              actionsProblem={actionsProblem}
              messageTemplates={messageTemplates}
              countRecipients={countRecipients}
              availableLabels={labels}
              availableCustomTags={tags}
            />
          ) : (
            <>
              {ownCount > 6 && (
                <label className="relative block">
                  <span className="sr-only">{t('fpSearch')}</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('fpSearch')} className="input-field h-10 pl-9" />
                </label>
              )}

              {ownCount === 0 ? (
                <section className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-800">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3F0FF] dark:bg-[#7C63F7]/20">
                    <WorkflowIcon className="h-6 w-6 text-[#5B3BEA] dark:text-[#B9A8FF]" aria-hidden="true" />
                  </span>
                  <h2 className="mt-4 text-base font-semibold text-[#16132B] dark:text-gray-50">{t('fpEmptyTitle')}</h2>
                  <p className="mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">{t('fpEmptyBody')}</p>
                  {canCreate && (
                    <button type="button" onClick={openNew} className="btn-primary mt-5 inline-flex h-10 items-center gap-2 rounded-xl px-4 py-0 text-sm">
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      {t('fpNewFlow')}
                    </button>
                  )}
                </section>
              ) : (
                GROUPS.filter((group) => groups[group].length).map((group) => (
                  <section key={group} className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800" aria-labelledby={`fp-group-${group}`}>
                    <div className="px-5 pb-1 pt-4">
                      <h2 id={`fp-group-${group}`} className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                        {t(`fpGroup_${group}`)} <span className="font-normal text-gray-400">{groups[group].length}</span>
                      </h2>
                      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t(`fpGroupHint_${group}`)}</p>
                    </div>
                    {renderRows(groups[group])}
                  </section>
                ))
              )}

              {search.trim() && ownCount > 0 && !GROUPS.some((group) => groups[group].length) && (
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('fpNoMatch')}</p>
              )}

              {groups.builtIn.length > 0 && (
                <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
                  <button type="button" onClick={() => setBuiltInOpen((open) => !open)} aria-expanded={builtInOpen} className="flex w-full items-center gap-3 px-5 py-4 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-gray-600 dark:text-gray-300">
                        {t('fpGroup_builtIn')} <span className="font-normal text-gray-400">{groups.builtIn.length}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{t('fpGroupHint_builtIn')}</span>
                    </span>
                    <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${builtInOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                  {builtInOpen && <div className="border-t border-gray-100 dark:border-gray-700/70">{renderRows(groups.builtIn, { builtIn: true })}</div>}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {editor && (
        <>
          <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={closeEditor} aria-hidden="true" />
          <aside
            aria-label={editor.mode === 'create' ? t('fpNewFlow') : t('fpEditFlow')}
            className="absolute inset-y-0 right-0 z-30 flex w-[460px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          >
            <FlowEditor
              key={editor.form.id || 'new'}
              mode={editor.mode}
              form={editor.form}
              setForm={setForm}
              saving={saving}
              canUpdate={!editorLocked && (editor.mode === 'create' ? canCreate : canUpdate)}
              locked={editorLocked}
              integrationsAllowed={access.integrations}
              workflows={workflows}
              countRecipients={countRecipients}
              messageTemplates={messageTemplates}
              labels={labels}
              tags={tags}
              actions={actions}
              actionsProblem={actionsProblem}
              onOpenChart={() => {
                setEditor(null);
                setView('designer');
              }}
              onSave={saveFlow}
              onDelete={editor.mode === 'edit' && canDelete ? () => askDelete(editor.original) : null}
              onClose={closeEditor}
              t={t}
            />
          </aside>
        </>
      )}

      <ToastContainer toasts={toasts} onHideToast={hideToast} />
      <Confirm
        isOpen={confirm.isOpen}
        onClose={() => setConfirm({ isOpen: false })}
        onConfirm={confirm.onConfirm}
        title={confirm.title}
        message={confirm.message}
        confirmText={confirm.confirmText}
        cancelText={t('cancel')}
        type={confirm.type}
      />
      <TransferFormatModal
        isOpen={transfer.isOpen}
        mode={transfer.mode}
        title={transfer.mode === 'export' ? t('fpExport') : t('fpImport')}
        description={transfer.mode === 'export' ? t('fpExportHint') : t('fpImportHint')}
        onClose={() => setTransfer({ isOpen: false, mode: 'export' })}
        onSelect={chooseTransferFormat}
      />
    </div>
  );
};

export default Workflows;
