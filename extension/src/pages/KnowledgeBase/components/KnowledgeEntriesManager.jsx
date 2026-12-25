import React, { useEffect, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { ChevronDown, Download, Loader, MessageSquare, Plus, Search, Trash2, Upload, Workflow, X } from 'lucide-react';
import { knowledgeService } from '../../../services/knowledgeService';
import { authService } from '../../../services/authService';
import Modal from '../../../components/ui/Modal';
import TransferFormatModal from '../../../components/ui/TransferFormatModal';
import QuickReplyEditor from './QuickReplyEditor';
import {
  exportRecords,
  normalizeField,
  parseBoolean,
  parseStringArray,
  readCsvFile,
  readJsonFile,
} from '../../../utils/configTransfer';
import { errorText } from '../../../utils/failureText';

const normalizeImportValue = (value) => String(value ?? '').trim();

const getTitleKey = (title) => normalizeImportValue(title)
  .normalize('NFKC')
  .replace(/\s+/g, ' ')
  .toLowerCase();

/**
 * Knowledge entries manager component
 */
const KnowledgeEntriesManager = ({
  filteredEntries,
  searchTerm,
  setSearchTerm,
  showNewEntryForm,
  editingEntry,
  workflows,
  onSaveEntry,
  onUpdateEntry,
  onDeleteEntry,
  onDeleteEntries,
  onCancelEntry,
  setShowNewEntryForm,
  setEditingEntry,
  showToast,
  showConfirm,
  t,
  getWorkflowById,
  knowledgeEntries,
  setKnowledgeEntries,
  newEntry,
  setNewEntry
}) => {
  const [csvImportData, setCsvImportData] = useState([]);
  const [showCsvPreview, setShowCsvPreview] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [transferDialog, setTransferDialog] = useState({ isOpen: false, mode: 'export' });
  const [selectedImportFormat, setSelectedImportFormat] = useState('json');
  const [selectedEntryIds, setSelectedEntryIds] = useState(new Set());
  const importInputRef = useRef(null);
  const ioMenuRef = useRef(null);
  const [ioMenuOpen, setIoMenuOpen] = useState(false);

  useEffect(() => {
    if (!ioMenuOpen) return undefined;
    const onDown = (e) => {
      if (ioMenuRef.current && !ioMenuRef.current.contains(e.target)) setIoMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [ioMenuOpen]);

  const buildPreviewData = (entries) => {
    const knownTitleKeys = new Set(
      knowledgeEntries
        .map((entry) => getTitleKey(entry.title))
        .filter(Boolean)
    );

    return entries.map((entry, index) => {
      let workflowId = null;
      let workflowName = 'N/A';
      const errors = [];
      const title = normalizeImportValue(entry.title);
      const answer = normalizeImportValue(entry.answer);
      const titleKey = getTitleKey(title);

      if ((entry.answerType || 'text') === 'workflow') {
        const candidate = entry.workflowId || entry.workflowName || answer;
        const workflow = workflows.find(w =>
          w.id === candidate ||
          (w.name && w.name.toLowerCase() === String(candidate || '').toLowerCase())
        );
        workflowId = workflow ? workflow.id : null;
        workflowName = workflow ? workflow.name : (candidate || 'N/A');

        if (!workflow) {
          errors.push(t('importLineNoFlow', { line: index + 2, name: candidate }));
        }
      }

      if (!title) {
        errors.push(t('importLineNoTitle', { line: index + 2 }));
      } else if (knownTitleKeys.has(titleKey)) {
        errors.push(t('importLineDuplicate', { line: index + 2 }));
      } else {
        knownTitleKeys.add(titleKey);
      }

      if (!answer) {
        errors.push(t('importLineNoAnswer', { line: index + 2 }));
      }

      if ((entry.answerType || 'text') === 'workflow' && !workflowId) {
        errors.push(t('importLineFlowNeeded', { line: index + 2 }));
      }

      return {
        line: index + 2,
        title,
        answer,
        answerType: entry.answerType || 'text',
        workflowName,
        workflowId,
        tags: Array.isArray(entry.tags) ? entry.tags : [],
        isActive: entry.isActive !== false,
        isImportable: errors.length === 0,
        errors,
      };
    });
  };

  const handleExport = (format = 'json') => {
    if (knowledgeEntries.length === 0) return;

    const exportData = knowledgeEntries.map(entry => ({
      id: entry.id,
      title: entry.title,
      answer: entry.answer,
      answerType: entry.answerType || 'text',
      workflowId: entry.workflowId || undefined,
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      isActive: entry.isActive !== false,
    }));

    exportRecords({
      format,
      rows: exportData,
      columns: [
        { key: 'id', header: 'id' },
        { key: 'title', header: 'title' },
        { key: 'answer', header: 'answer' },
        { key: 'answerType', header: 'answerType' },
        { key: 'workflowId', header: 'workflowId' },
        { key: 'tags', header: 'tags' },
        { key: 'isActive', header: 'isActive' },
      ],
      filenameBase: 'wa-plus-knowledge-base',
    });
  };

  const handleImport = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const rawEntries = selectedImportFormat === 'csv'
        ? await readCsvFile(file)
        : await readJsonFile(file);

      const entries = rawEntries.map((entry) => ({
        title: normalizeImportValue(normalizeField(entry, ['title', 'Title'])),
        answer: normalizeImportValue(normalizeField(entry, ['answer', 'Answer'])),
        answerType: normalizeImportValue(normalizeField(entry, ['answerType', 'Answer Type'])) || 'text',
        workflowId: normalizeImportValue(normalizeField(entry, ['workflowId', 'Workflow ID', 'workflowName', 'Workflow Name'])) || undefined,
        workflowName: normalizeImportValue(normalizeField(entry, ['workflowName', 'Workflow Name'])) || undefined,
        tags: parseStringArray(normalizeField(entry, ['tags', 'Tags'])),
        isActive: parseBoolean(normalizeField(entry, ['isActive', 'Is Active']), true),
      }));

      const parsedData = buildPreviewData(entries);
      const totalErrors = parsedData.reduce((sum, entry) => sum + entry.errors.length, 0);

      if (totalErrors > 0) {
        showToast({
          type: 'warning',
          message: t('importHasErrors', { count: totalErrors })
        });
      }

      setCsvImportData(parsedData);
      setShowCsvPreview(true);
      event.target.value = '';
    } catch (err) {
      debugLogger.error('[Knowledge Import] Failed:', err);
      showToast({
        type: 'error',
        message: errorText(err, t, t('csvParseError'))
      });
      event.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    setIsImporting(true);

    try {
      const existingEntries = await knowledgeService.list();
      const knownTitleKeys = new Set(
        existingEntries
          .map((entry) => getTitleKey(entry.title))
          .filter(Boolean)
      );
      const validEntries = csvImportData.filter((entry) => {
        const titleKey = getTitleKey(entry.title);
        if (!entry.isImportable || !titleKey || knownTitleKeys.has(titleKey)) {
          return false;
        }

        knownTitleKeys.add(titleKey);
        return true;
      });

      debugLogger.log('Importing valid entries:', validEntries);

      // Create entries directly using knowledgeService
      let importedCount = 0;
      for (const entry of validEntries) {
        const knowledgeEntry = {
          id: authService.generateUniqueId('knowledge'),
          title: entry.title.trim(),
          answer: entry.answerType === 'text' ? entry.answer.trim() : entry.workflowId,
          answerType: entry.answerType,
          workflowId: entry.answerType === 'workflow' ? entry.workflowId : undefined,
          tags: entry.tags || []
        };

        debugLogger.log('Creating knowledge entry:', knowledgeEntry);

        try {
          await knowledgeService.create(knowledgeEntry);
          importedCount += 1;
          debugLogger.log('Successfully created entry:', knowledgeEntry.title);
        } catch (createError) {
          debugLogger.error('Failed to create entry:', createError);
          showToast({
            type: 'error',
            message: t('importEntryFailed', { title: entry.title, reason: createError.message || String(createError) })
          });
        }
      }

      // Refresh the entries list
      try {
        const updatedEntries = await knowledgeService.list();
        setKnowledgeEntries(updatedEntries);
        debugLogger.log('Refreshed entries list, total:', updatedEntries.length);
      } catch (refreshError) {
        debugLogger.error('Failed to refresh entries:', refreshError);
      }

      setCsvImportData([]);
      setShowCsvPreview(false);

      showToast({
        type: 'success',
        message: t('csvImportSuccess', { count: importedCount })
      });
    } catch (err) {
      debugLogger.error('CSV import error:', err);
      showToast({
        type: 'error',
        message: t('csvImportError')
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleCloseCsvPreview = () => {
    setShowCsvPreview(false);
    setCsvImportData([]);
  };

  const validImportCount = csvImportData.filter(entry => entry.isImportable).length;

  const handleAddEntry = () => {
    // Validate input
    if (!newEntry.title.trim() || (newEntry.answerType === 'text' && !newEntry.answer.trim()) || (newEntry.answerType === 'workflow' && !newEntry.workflowId)) {
      showToast({
        type: 'error',
        message: t('pleaseFillAllFields')
      });
      return;
    }

    // Call parent's onSaveEntry function
    onSaveEntry();
  };

  const handleUpdateEntry = (entryId, updatedData) => {
    // Validate input
    if (!updatedData.title.trim() || (updatedData.answerType === 'text' && !updatedData.answer.trim()) || (updatedData.answerType === 'workflow' && !updatedData.workflowId)) {
      showToast({
        type: 'error',
        message: t('pleaseFillAllFields')
      });
      return;
    }

    // Call parent's onUpdateEntry function
    onUpdateEntry(entryId, updatedData);
  };

  const handleDeleteEntry = async (entryId) => {
    // Call parent's onDeleteEntry function
    const deleted = await onDeleteEntry(entryId);
    if (!deleted) return;
    if (editingEntry?.id === entryId) setEditingEntry(null);

    setSelectedEntryIds((previous) => {
      const next = new Set(previous);
      next.delete(entryId);
      return next;
    });
  };

  const toggleEntrySelection = (entryId) => {
    setSelectedEntryIds((previous) => {
      const next = new Set(previous);
      if (next.has(entryId)) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
  };

  const toggleAllVisibleEntries = () => {
    setSelectedEntryIds((previous) => {
      const next = new Set(previous);
      const allVisibleSelected = filteredEntries.length > 0 &&
        filteredEntries.every((entry) => next.has(entry.id));

      filteredEntries.forEach((entry) => {
        if (allVisibleSelected) {
          next.delete(entry.id);
        } else {
          next.add(entry.id);
        }
      });

      return next;
    });
  };

  const handleDeleteSelectedEntries = async () => {
    const entryIds = Array.from(selectedEntryIds);
    if (entryIds.length === 0 || typeof onDeleteEntries !== 'function') return;

    const deletedIds = await onDeleteEntries(entryIds);
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;

    setSelectedEntryIds((previous) => {
      const next = new Set(previous);
      deletedIds.forEach((entryId) => next.delete(entryId));
      return next;
    });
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
      handleExport(format);
      return;
    }

    setSelectedImportFormat(format);
    closeTransferDialog();
    if (importInputRef.current) {
      importInputRef.current.value = '';
      importInputRef.current.click();
    }
  };

  const allVisibleSelected = filteredEntries.length > 0 && filteredEntries.every((entry) => selectedEntryIds.has(entry.id));
  const editorOpen = showNewEntryForm || Boolean(editingEntry);

  const openNewReply = () => {
    setEditingEntry(null);
    setNewEntry({ title: '', answer: '', answerType: 'text', workflowId: '' });
    setShowNewEntryForm(true);
  };

  const openReply = (entry) => {
    setShowNewEntryForm(false);
    setEditingEntry({ ...entry, answerType: entry.answerType || 'text' });
  };

  const previewOf = (entry) => {
    if (entry.answerType === 'workflow') {
      const workflow = getWorkflowById(entry.workflowId);
      return workflow ? t('lbRunsWorkflow', { name: workflow.name }) : t('lbWorkflowMissing');
    }
    return String(entry.answer || '').replace(/\s+/g, ' ');
  };

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('lbSearch')}
              aria-label={t('lbSearch')}
              className="h-10 w-full rounded-xl border border-gray-200 bg-white pl-9 pr-9 text-sm text-gray-900 placeholder:text-gray-400 focus:border-[#B9A8FF] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label={t('lbClearSearch')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept={selectedImportFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'}
            onChange={handleImport}
            className="hidden"
          />
          <div className="relative" ref={ioMenuRef}>
            <button
              type="button"
              onClick={() => setIoMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={ioMenuOpen}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              {t('lbImportExport')}
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </button>
            {ioMenuOpen && (
              <div role="menu" className="absolute right-0 z-30 mt-1 w-48 rounded-xl border border-gray-100 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setIoMenuOpen(false); openTransferDialog('import'); }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  {t('lbImport')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={knowledgeEntries.length === 0}
                  onClick={() => { setIoMenuOpen(false); openTransferDialog('export'); }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {t('lbExport', { count: knowledgeEntries.length })}
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={openNewReply}
            className="btn-primary inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-0 text-sm"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('lbNewReply')}
          </button>
        </div>

        {filteredEntries.length > 0 && (
          <div className="flex h-11 items-center gap-3 border-y border-gray-100 px-6 dark:border-gray-800">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleAllVisibleEntries}
              aria-label={t('lbSelectAll')}
              className="h-4 w-4 rounded border-gray-300 accent-[#5B3BEA]"
            />
            {selectedEntryIds.size > 0 ? (
              <>
                <span className="whitespace-nowrap text-sm font-medium text-[#16132B] dark:text-gray-100">
                  {t('lbSelectedCount', { count: selectedEntryIds.size })}
                </span>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={handleDeleteSelectedEntries}
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-[#B42318] hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {t('lbDeleteSelected')}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEntryIds(new Set())}
                  aria-label={t('lbClearSelection')}
                  className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            ) : (
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {searchTerm
                  ? t('lbMatchCount', { count: filteredEntries.length })
                  : t('lbReplyCount', { count: knowledgeEntries.length })}
              </span>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filteredEntries.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <MessageSquare className="h-10 w-10 text-[#B9A8FF]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-[#16132B] dark:text-gray-100">
                {searchTerm ? t('lbNoMatches') : t('lbEmptyTitle')}
              </p>
              {!searchTerm && (
                <>
                  <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">{t('lbEmptyBody')}</p>
                  <button
                    type="button"
                    onClick={openNewReply}
                    className="btn-primary mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl px-4 py-0 text-sm"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('lbNewReply')}
                  </button>
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {filteredEntries.map((entry) => {
                const active = editingEntry?.id === entry.id;
                const isWorkflow = entry.answerType === 'workflow';
                return (
                  <li
                    key={entry.id}
                    className={`flex items-start gap-3 px-6 py-3 transition-colors ${
                      active ? 'bg-[#F3F0FF] dark:bg-[#7C63F7]/15' : 'hover:bg-white dark:hover:bg-gray-800/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedEntryIds.has(entry.id)}
                      onChange={() => toggleEntrySelection(entry.id)}
                      aria-label={t('lbSelectOne', { name: entry.title })}
                      className="mt-1 h-4 w-4 flex-none rounded border-gray-300 accent-[#5B3BEA]"
                    />
                    <button
                      type="button"
                      onClick={() => openReply(entry)}
                      aria-current={active ? 'true' : undefined}
                      className="min-w-0 flex-1 text-left focus:outline-none"
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-[#16132B] dark:text-gray-100">{entry.title}</span>
                        {isWorkflow && (
                          <span className="inline-flex flex-none items-center gap-1 rounded-full bg-[#F3F0FF] px-2 py-0.5 text-xs font-medium text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
                            <Workflow className="h-3 w-3" aria-hidden="true" />
                            {t('lbTypeWorkflow')}
                          </span>
                        )}
                      </span>
                      <span className={`mt-0.5 block truncate text-sm ${
                        isWorkflow && !getWorkflowById(entry.workflowId)
                          ? 'text-[#B42318] dark:text-red-400'
                          : 'text-gray-500 dark:text-gray-400'
                      }`}>
                        {previewOf(entry)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {editorOpen && (
        <div
          className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden"
          onClick={onCancelEntry}
          aria-hidden="true"
        />
      )}
      {editorOpen && (
        <aside
          className="absolute inset-y-0 right-0 z-30 flex w-[420px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          aria-label={showNewEntryForm ? t('lbNewReply') : t('lbEditReply')}
        >
          {showNewEntryForm ? (
            <QuickReplyEditor
              isNew
              draft={newEntry}
              onChange={(patch) => setNewEntry((prev) => ({ ...prev, ...patch }))}
              workflows={workflows}
              onSave={handleAddEntry}
              onClose={onCancelEntry}
              closeOnEscape={!showCsvPreview && !transferDialog.isOpen}
              t={t}
            />
          ) : (
            <QuickReplyEditor
              key={editingEntry.id}
              draft={editingEntry}
              onChange={(patch) => setEditingEntry((prev) => ({ ...prev, ...patch }))}
              workflows={workflows}
              onSave={() => handleUpdateEntry(editingEntry.id, {
                title: editingEntry.title,
                answer: editingEntry.answer,
                answerType: editingEntry.answerType || 'text',
                workflowId: editingEntry.workflowId
              })}
              onDelete={() => handleDeleteEntry(editingEntry.id)}
              onClose={onCancelEntry}
              closeOnEscape={!showCsvPreview && !transferDialog.isOpen}
              t={t}
            />
          )}
        </aside>
      )}

      {/* CSV Import Preview Modal */}
      <Modal
        isOpen={showCsvPreview}
        onClose={handleCloseCsvPreview}
        title={t('csvImportPreview')}
        size="xl"
        footer={(
          <div className="flex justify-end space-x-3">
            <button
              onClick={handleCloseCsvPreview}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              {t('cancel')}
            </button>
            <button
              onClick={handleConfirmImport}
              disabled={isImporting || validImportCount === 0}
              className="px-4 py-2 text-sm font-medium text-white bg-wa-green hover:bg-wa-green-dark border border-transparent rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
            >
              {isImporting ? (
                <>
                  <Loader size={14} className="mr-2 animate-spin" />
                  {t('importing')}...
                </>
              ) : (
                <>
                  <Upload size={14} className="mr-2" />
                  {t('confirmImport')} ({validImportCount})
                </>
              )}
            </button>
          </div>
        )}
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('csvImportPreviewDescription')}
          </p>

          {/* CSV Data Table */}
          <div className="border border-gray-200 dark:border-gray-600 rounded-lg overflow-hidden">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-700">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('line')}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('title')}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('answer')}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('answerType')}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('workflowName')}
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('status')}
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {csvImportData.map((entry, index) => (
                    <tr key={index}>
                      <td className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                        {entry.line}
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                        {entry.title}
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                        {entry.answerType === 'text' ? entry.answer : t('workflow')}
                      </td>
                      <td className="px-4 py-2 text-sm">
                        <span className={`inline-flex items-center px-2 py-1 text-xs font-medium rounded ${
                          entry.answerType === 'workflow'
                            ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200'
                            : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                        }`}>
                          {entry.answerType === 'workflow' ? t('workflow') : t('textMessageShort')}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                        {entry.workflowName}
                      </td>
                      <td className="px-4 py-2 text-sm">
                        <span className={`inline-flex items-center px-2 py-1 text-xs font-medium rounded ${
                          entry.isImportable
                            ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                            : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                        }`}>
                          {entry.isImportable
                            ? t('valid')
                            : t('invalid')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

          {/* Import Statistics */}
          <div className="p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <span className="font-medium text-gray-900 dark:text-gray-100">
                  {t('totalEntries')}:
                </span>
                <span className="ml-2 text-gray-600 dark:text-gray-400">
                  {csvImportData.length}
                </span>
              </div>
              <div>
                <span className="font-medium text-gray-900 dark:text-gray-100">
                  {t('validEntries')}:
                </span>
                <span className="ml-2 text-green-600 dark:text-green-400">
                  {validImportCount}
                </span>
              </div>
              <div>
                <span className="font-medium text-gray-900 dark:text-gray-100">
                  {t('invalidEntries')}:
                </span>
                <span className="ml-2 text-red-600 dark:text-red-400">
                  {csvImportData.filter(entry => !entry.isImportable).length}
                </span>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <TransferFormatModal
        isOpen={transferDialog.isOpen}
        mode={transferDialog.mode}
        title={transferDialog.mode === 'export' ? (t('export') || 'Export') : (t('import') || 'Import')}
        description={transferDialog.mode === 'export'
          ? t('exportKnowledgeHint')
          : t('importKnowledgeHint')}
        onClose={closeTransferDialog}
        onSelect={handleTransferFormatSelect}
      />
    </div>
  );
};

export default KnowledgeEntriesManager;
