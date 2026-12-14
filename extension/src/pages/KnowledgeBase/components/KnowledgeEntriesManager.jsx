import React, { useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Plus, Edit3, Trash2, Search, Download, Upload, Brain, FileText, X, MessageSquare, Workflow, Save, Book, Loader } from 'lucide-react';
import { knowledgeService } from '../../../services/knowledgeService';
import { authService } from '../../../services/authService';
import Modal from '../../../components/ui/Modal';
import TransferFormatModal from '../../../components/ui/TransferFormatModal';
import {
  exportRecords,
  normalizeField,
  parseBoolean,
  parseStringArray,
  readCsvFile,
  readJsonFile,
} from '../../../utils/configTransfer';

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
          errors.push(`Line ${index + 2}: Workflow "${candidate}" not found`);
        }
      }

      if (!title) {
        errors.push(`Line ${index + 2}: Title is required`);
      } else if (knownTitleKeys.has(titleKey)) {
        errors.push(`Line ${index + 2}: Duplicate title will be skipped`);
      } else {
        knownTitleKeys.add(titleKey);
      }

      if (!answer) {
        errors.push(`Line ${index + 2}: Answer is required`);
      }

      if ((entry.answerType || 'text') === 'workflow' && !workflowId) {
        errors.push(`Line ${index + 2}: Valid workflow is required for workflow type`);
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
          message: `Import data has ${totalErrors} errors. Preview will show details.`
        });
      }

      setCsvImportData(parsedData);
      setShowCsvPreview(true);
      event.target.value = '';
    } catch (err) {
      debugLogger.error('[Knowledge Import] Failed:', err);
      showToast({
        type: 'error',
        message: err.message || t('csvParseError')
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
            message: `Failed to import "${entry.title}": ${createError.message || createError}`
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

  return (
    <div className="space-y-4">
      {/* Search and Actions */}
      <div className="flex flex-col sm:flex-row gap-3">
        {/* Search Bar */}
        <div className="flex-1 min-w-0">
          <div className="relative">
            <Search size={18} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('searchKnowledge')}
              className="w-full pl-10 pr-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-700 dark:text-gray-100 text-sm"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          {selectedEntryIds.size > 0 && (
            <button
              onClick={handleDeleteSelectedEntries}
              className="btn-secondary flex items-center justify-center px-3 py-2 text-sm font-medium whitespace-nowrap text-red-600 hover:text-red-700"
              title={t('deleteSelectedEntries')}
            >
              <Trash2 size={16} className="mr-2" />
              <span>{t('deleteSelectedEntries')} ({selectedEntryIds.size})</span>
            </button>
          )}

          {/* Export Button */}
          <button
            onClick={() => openTransferDialog('export')}
            className="btn-secondary flex items-center justify-center px-3 py-2 text-sm font-medium whitespace-nowrap"
            title={t('export')}
            disabled={knowledgeEntries.length === 0}
          >
            <Download size={16} className="mr-2" />
            <span className="hidden sm:inline">{t('export')}</span>
            <span className="sm:hidden">{t('export')}</span>
          </button>

          <input
            ref={importInputRef}
            type="file"
            accept={selectedImportFormat === 'csv' ? '.csv,text/csv' : '.json,application/json'}
            onChange={handleImport}
            className="hidden"
          />

          <button
            onClick={() => openTransferDialog('import')}
            className="btn-secondary flex items-center justify-center px-3 py-2 text-sm font-medium whitespace-nowrap"
            title={t('import')}
          >
            <Upload size={16} className="mr-2" />
            <span className="hidden sm:inline">{t('import')}</span>
            <span className="sm:hidden">{t('import')}</span>
          </button>

          {/* Add Entry Button */}
          <button
            onClick={() => setShowNewEntryForm(!showNewEntryForm)}
            className="btn-primary flex items-center justify-center px-4 py-2 text-sm font-medium whitespace-nowrap"
          >
            <Plus size={16} className="mr-2" />
            <span className="hidden sm:inline">{t('addEntry')}</span>
            <span className="sm:hidden">Add</span>
          </button>
        </div>
      </div>

      {/* Add New Entry Form */}
      {showNewEntryForm && (
        <div className="p-4 border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-700">
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('entryTitle')}
              </label>
              <input
                type="text"
                value={newEntry.title}
                onChange={(e) => setNewEntry(prev => ({ ...prev, title: e.target.value }))}
                placeholder={t('entryTitlePlaceholder')}
                className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
              />
            </div>

            {/* Answer Type Selection */}
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Answer Type
              </label>
              <div className="flex space-x-4">
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="newAnswerType"
                    value="text"
                    checked={newEntry.answerType === 'text'}
                    onChange={(e) => setNewEntry(prev => ({ ...prev, answerType: 'text', workflowId: '' }))}
                    className="mr-2 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                  />
                  <MessageSquare size={16} className="mr-1 text-gray-600 dark:text-gray-400" />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{t('textAnswer')}</span>
                </label>
                <label className="flex items-center">
                  <input
                    type="radio"
                    name="newAnswerType"
                    value="workflow"
                    checked={newEntry.answerType === 'workflow'}
                    onChange={(e) => setNewEntry(prev => ({ ...prev, answerType: 'workflow', answer: '' }))}
                    className="mr-2 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                  />
                  <Workflow size={16} className="mr-1 text-gray-600 dark:text-gray-400" />
                  <span className="text-sm text-gray-700 dark:text-gray-300">Workflow</span>
                </label>
              </div>
            </div>

            {/* Text Answer Field */}
            {newEntry.answerType === 'text' && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('entryAnswer')}
                </label>
                <textarea
                  value={newEntry.answer}
                  onChange={(e) => setNewEntry(prev => ({ ...prev, answer: e.target.value }))}
                  placeholder={t('entryAnswerPlaceholder')}
                  className="w-full h-24 p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                />
              </div>
            )}

            {/* Workflow Selection */}
            {newEntry.answerType === 'workflow' && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('selectWorkflow')}
                </label>
                <select
                  value={newEntry.workflowId}
                  onChange={(e) => setNewEntry(prev => ({ ...prev, workflowId: e.target.value }))}
                  className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                >
                  <option value="">Select a workflow...</option>
                  {workflows.map(workflow => (
                    <option key={workflow.id} value={workflow.id}>
                      {workflow.name}
                    </option>
                  ))}
                </select>
                {workflows.length === 0 && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    No workflows available. Please create a workflow first.
                  </p>
                )}
              </div>
            )}

            <div className="flex space-x-2">
              <button
                onClick={handleAddEntry}
                className="btn-primary flex items-center text-sm"
              >
                <Save size={14} className="mr-2" />
                {t('addEntry')}
              </button>
              <button
                onClick={() => {
                  setShowNewEntryForm(false);
                  setNewEntry({ title: '', answer: '', answerType: 'text', workflowId: '' });
                }}
                className="btn-secondary flex items-center text-sm"
              >
                <X size={14} className="mr-2" />
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Knowledge Entries List */}
      <div className="space-y-3">
        {filteredEntries.length > 0 && (
          <div className="flex items-center justify-between px-1">
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={filteredEntries.every((entry) => selectedEntryIds.has(entry.id))}
                onChange={toggleAllVisibleEntries}
                className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                aria-label={t('selectAll')}
              />
              {filteredEntries.every((entry) => selectedEntryIds.has(entry.id))
                ? t('deselectAll')
                : t('selectAll')}
            </label>
            {selectedEntryIds.size > 0 && (
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {selectedEntryIds.size} {t('selected')}
              </span>
            )}
          </div>
        )}

        {filteredEntries.length === 0 ? (
          <div className="text-center py-8">
            <Book size={48} className="mx-auto text-gray-400 mb-3" />
            <p className="text-gray-500 dark:text-gray-400">
              {searchTerm ? t('noMatchingEntries') : t('noKnowledgeEntries')}
            </p>
            {!searchTerm && (
              <button
                onClick={() => setShowNewEntryForm(true)}
                className="mt-3 text-wa-green hover:text-wa-green-dark text-sm"
              >
                {t('addFirstEntry')}
              </button>
            )}
          </div>
        ) : (
          filteredEntries.map(entry => (
            <div
              key={entry.id}
              className={`p-4 border border-gray-200 dark:border-gray-600 rounded-lg ${
                selectedEntryIds.has(entry.id) ? 'ring-2 ring-wa-green' : ''
              }`}
            >
              {editingEntry?.id === entry.id ? (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={editingEntry?.title || ''}
                    onChange={(e) => setEditingEntry(prev => ({ ...prev, title: e.target.value }))}
                    className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                  />

                  {/* Answer Type Selection */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Answer Type
                    </label>
                    <div className="flex space-x-4">
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name={`editAnswerType_${entry.id}`}
                          value="text"
                          checked={editingEntry.answerType === 'text' || !editingEntry.answerType}
                          onChange={(e) => setEditingEntry(prev => ({ ...prev, answerType: 'text', workflowId: '' }))}
                          className="mr-2 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                        />
                        <MessageSquare size={16} className="mr-1 text-gray-600 dark:text-gray-400" />
                        <span className="text-sm text-gray-700 dark:text-gray-300">{t('textAnswer')}</span>
                      </label>
                      <label className="flex items-center">
                        <input
                          type="radio"
                          name={`editAnswerType_${entry.id}`}
                          value="workflow"
                          checked={editingEntry.answerType === 'workflow'}
                          onChange={(e) => setEditingEntry(prev => ({ ...prev, answerType: 'workflow', answer: '' }))}
                          className="mr-2 rounded border-gray-300 text-wa-green focus:ring-wa-green"
                        />
                        <Workflow size={16} className="mr-1 text-gray-600 dark:text-gray-400" />
                        <span className="text-sm text-gray-700 dark:text-gray-300">Workflow</span>
                      </label>
                    </div>
                  </div>

                  {/* Text Answer Field */}
                  {(editingEntry.answerType === 'text' || !editingEntry.answerType) && (
                    <textarea
                      value={editingEntry.answer}
                      onChange={(e) => setEditingEntry(prev => ({ ...prev, answer: e.target.value }))}
                      className="w-full h-24 p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                    />
                  )}

                  {/* Workflow Selection */}
                  {editingEntry.answerType === 'workflow' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        {t('selectWorkflow')}
                      </label>
                      <select
                        value={editingEntry.workflowId || ''}
                        onChange={(e) => setEditingEntry(prev => ({ ...prev, workflowId: e.target.value }))}
                        className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
                      >
                        <option value="">Select a workflow...</option>
                        {workflows.map(workflow => (
                          <option key={workflow.id} value={workflow.id}>
                            {workflow.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex space-x-2">
                    <button
                      onClick={() => handleUpdateEntry(entry.id, {
                        title: editingEntry.title,
                        answer: editingEntry.answer,
                        answerType: editingEntry.answerType || 'text',
                        workflowId: editingEntry.workflowId
                      })}
                      className="btn-primary flex items-center text-sm"
                    >
                      <Save size={14} className="mr-2" />
                      {t('save')}
                    </button>
                    <button
                      onClick={() => setEditingEntry(null)}
                      className="btn-secondary flex items-center text-sm"
                    >
                      <X size={14} className="mr-2" />
                      {t('cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex-1">
                      <div className="flex items-center space-x-2 mb-1">
                        <input
                          type="checkbox"
                          checked={selectedEntryIds.has(entry.id)}
                          onChange={() => toggleEntrySelection(entry.id)}
                          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                          aria-label={`${t('select')} ${entry.title}`}
                        />
                        <h4 className="font-medium text-gray-900 dark:text-gray-100">
                          {entry.title}
                        </h4>
                        {entry.answerType === 'workflow' && (
                          <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                            <Workflow size={12} className="mr-1" />
                            Workflow
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center space-x-2 ml-4">
                      <button
                        onClick={() => setEditingEntry({ ...entry, answerType: entry.answerType || 'text' })}
                        className="text-gray-400 hover:text-wa-green text-sm p-1"
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        onClick={() => handleDeleteEntry(entry.id)}
                        className="text-gray-400 hover:text-red-500 text-sm p-1"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Display answer based on type */}
                  {entry.answerType === 'workflow' ? (
                    <div className="p-3 bg-purple-50 dark:bg-purple-900/20 rounded-lg border border-purple-200 dark:border-purple-800">
                      <div className="flex items-center space-x-2">
                        <Workflow size={16} className="text-purple-600 dark:text-purple-400" />
                        <span className="text-sm font-medium text-purple-900 dark:text-purple-100">
                          {(() => {
                            const workflow = getWorkflowById(entry.workflowId);
                            return workflow ? workflow.name : 'Unknown Workflow';
                          })()}
                        </span>
                      </div>
                      {entry.workflowId && !getWorkflowById(entry.workflowId) && (
                        <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                          Workflow not found (ID: {entry.workflowId})
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-gray-600 dark:text-gray-300 text-sm whitespace-pre-wrap">
                      {entry.answer}
                    </p>
                  )}

                  <div className="mt-2 text-xs text-gray-400">
                    {t('created')}: {new Date(entry.createdAt).toLocaleString()}
                  </div>
                </>
              )}
            </div>
          ))
        )}
      </div>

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
                        {entry.answerType === 'text' ? entry.answer : 'Workflow'}
                      </td>
                      <td className="px-4 py-2 text-sm">
                        <span className={`inline-flex items-center px-2 py-1 text-xs font-medium rounded ${
                          entry.answerType === 'workflow'
                            ? 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200'
                            : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                        }`}>
                          {entry.answerType === 'workflow' ? 'Workflow' : 'Text'}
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
          ? 'Choose the format to export knowledge entries.'
          : 'Choose the format of the knowledge file you want to import.'}
        onClose={closeTransferDialog}
        onSelect={handleTransferFormatSelect}
      />
    </div>
  );
};

export default KnowledgeEntriesManager;
