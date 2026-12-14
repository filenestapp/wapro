import React, { useState, useEffect } from 'react';
import Modal from '../../../components/ui/Modal';
import ContactSelector from '../../../components/ContactSelector';
import { Clock, Workflow as WorkflowIcon, MessageSquare } from 'lucide-react';

const TodoAddModal = ({
  isOpen,
  onClose,
  onSubmit,
  input,
  onInputChange,
  contacts,
  selectedContactIds,
  onContactsChange,
  dueDate,
  onDueDateChange,
  // New props for auto-execution
  autoExecute,
  onAutoExecuteChange,
  executionType,
  onExecutionTypeChange,
  templateId,
  onTemplateIdChange,
  customMessage,
  onCustomMessageChange,
  workflowId,
  onWorkflowIdChange,
  messageTemplates,
  workflows,
  isEditing = false,
  t
}) => {
  // Validate execution configuration
  const isExecutionConfigValid = () => {
    if (!autoExecute) return true;
    if (executionType === 'message') {
      return templateId || customMessage?.trim();
    }
    if (executionType === 'workflow') {
      return workflowId;
    }
    return false;
  };

  const isFormValid = input.trim() && isExecutionConfigValid();

  // Define footer content
  const footer = (
    <div className="flex justify-end gap-3">
      <button
        onClick={onClose}
        className="btn-secondary"
      >
        {t('cancel') || 'Cancel'}
      </button>
      <button
        onClick={onSubmit}
        className="btn-primary"
        disabled={!isFormValid}
      >
        {isEditing ? (t('save') || 'Save') : (t('addTodo') || 'Add Todo')}
      </button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? (t('editTodo') || 'Edit Todo') : (t('addTodo') || 'Add Todo')}
      size="lg"
      footer={footer}
      minHeight="80vh"
    >
      <div className="space-y-4 overflow-visible">
        {/* Todo Title */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('todo') || 'Todo'}
          </label>
          <textarea
            className="w-full min-h-[80px] px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green resize-y"
            placeholder={t('newTodoPlaceholder')}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            autoFocus
            rows={3}
          />
        </div>

        {/* Time and contacts in same row */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('contacts') || 'Contacts'}
            </label>
            <ContactSelector
              contacts={contacts}
              value={selectedContactIds}
              onChange={onContactsChange}
              buttonLabel={t('selectContacts')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('dueDate') || 'Due Date'}
            </label>
            <input
              type="datetime-local"
              step="1800"
              className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green min-w-[200px]"
              value={dueDate}
              onChange={(e) => onDueDateChange(e.target.value)}
            />
          </div>
        </div>

        {/* Auto-Execute Section */}
        <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
          <div className="flex items-center justify-between mb-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoExecute}
                onChange={(e) => onAutoExecuteChange(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 text-wa-green focus:ring-wa-green"
              />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                <Clock className="w-4 h-4" />
                {t('autoExecuteOnDueDate') || 'Auto-execute on due date'}
              </span>
            </label>
          </div>

          {autoExecute && (
            <div className="space-y-3 pl-6">
              {/* Execution Type Selector */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t('executionType') || 'Execution Type'}
                </label>
                <div className="flex gap-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="executionType"
                      value="message"
                      checked={executionType === 'message'}
                      onChange={() => onExecutionTypeChange('message')}
                      className="w-4 h-4 border-gray-300 text-wa-green focus:ring-wa-green"
                    />
                    <span className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-1">
                      <MessageSquare className="w-4 h-4" />
                      {t('sendMessage') || 'Send Message'}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="executionType"
                      value="workflow"
                      checked={executionType === 'workflow'}
                      onChange={() => onExecutionTypeChange('workflow')}
                      className="w-4 h-4 border-gray-300 text-wa-green focus:ring-wa-green"
                    />
                    <span className="text-sm text-gray-700 dark:text-gray-300 flex items-center gap-1">
                      <WorkflowIcon className="w-4 h-4" />
                      {t('executeWorkflow') || 'Execute Workflow'}
                    </span>
                  </label>
                </div>
              </div>

              {/* Message Execution Options */}
              {executionType === 'message' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {t('messageSource') || 'Message Source'}
                    </label>
                    <select
                      value={templateId || (customMessage ? 'custom' : '')}
                      onChange={(e) => {
                        if (e.target.value === 'custom') {
                          onTemplateIdChange('');
                        } else {
                          onTemplateIdChange(e.target.value);
                          onCustomMessageChange('');
                        }
                      }}
                      className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
                    >
                      <option value="">{t('selectMessageSource') || 'Select message source'}</option>
                      <option value="custom">{t('customMessage') || 'Custom Message'}</option>
                      {messageTemplates?.map(template => (
                        <option key={template.id} value={template.id}>
                          {template.name || template.content || `Template ${template.id}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(!templateId && customMessage !== undefined) || (customMessage !== undefined && customMessage !== '') ? (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        {t('customMessage') || 'Custom Message'}
                      </label>
                      <textarea
                        className="w-full min-h-[80px] px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green resize-y"
                        placeholder={t('enterCustomMessage') || 'Enter your custom message...'}
                        value={customMessage || ''}
                        onChange={(e) => onCustomMessageChange(e.target.value)}
                        rows={3}
                      />
                    </div>
                  ) : null}
                </div>
              )}

              {/* Workflow Execution Options */}
              {executionType === 'workflow' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('selectWorkflow') || 'Select Workflow'}
                  </label>
                  <select
                    value={workflowId || ''}
                    onChange={(e) => onWorkflowIdChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
                  >
                    <option value="">{t('selectWorkflow') || 'Select workflow'}</option>
                    {workflows?.map(workflow => (
                      <option key={workflow.id} value={workflow.id}>
                        {workflow.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default TodoAddModal;
