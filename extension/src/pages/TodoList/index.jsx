import React, { useState, useEffect } from 'react';
import Prompt from '../../components/ui/Prompt';
import { useTranslation } from '../../hooks/useTranslation';
import TodoHeader from './components/TodoHeader';
import TodoEditor from './components/TodoEditor';
import TodoSections from './components/TodoSections';
import TodoItem from './components/TodoItem';
import { useTodoManager } from './hooks/useTodoManager';
import { useTodoSections } from './hooks/useTodoSections';
import todoSchedulerService from '../../services/todoSchedulerService';
import { debugLogger } from '../../utils/debug';

const TodoList = ({
  pendingTodoData,
  onClearPendingData
}) => {
  const { t } = useTranslation();

  const {
    todos,
    contacts,
    input,
    setInput,
    dueDate,
    setDueDate,
    selectedContactIds,
    setSelectedContactIds,
    loading,
    managingId,
    deletePrompt,
    showAddModal,
    editingId,
    openAddModal,
    openEditModal,
    closeAddModal,
    handleAddFromModal,
    toggleTodo,
    promptDeleteTodo,
    handleConfirmDelete,
    handleCancelDelete,
    toggleManageContactForItem,
    updateItemContacts,
    updateItemTitle,
    updateItemDueDate,
    updateItemExecutionConfig,
    updateItem,
    contactsById,
    pendingMessageId,
    setPendingMessageId,
    // Auto-execution props
    autoExecute,
    setAutoExecute,
    executionType,
    setExecutionType,
    templateId,
    setTemplateId,
    customMessage,
    setCustomMessage,
    workflowId,
    setWorkflowId,
    messageTemplates,
    workflows,
  } = useTodoManager();

  const {
    overdueTodos,
    upcomingTodos,
    completedTodos,
    pendingCount,
  } = useTodoSections(todos);

  // Start the todo scheduler when component mounts
  useEffect(() => {
    todoSchedulerService.start();

    // Cleanup when component unmounts
    return () => {
      todoSchedulerService.stop();
    };
  }, []);

  // Handle pending todo data from message
  useEffect(() => {
    debugLogger.log('[TodoList] pendingTodoData changed:', pendingTodoData);

    if (pendingTodoData) {
      debugLogger.log('[TodoList] Processing pendingTodoData:', pendingTodoData);

      // Save messageId separately
      debugLogger.log('[TodoList] Setting pendingMessageId:', pendingTodoData.messageId);
      setPendingMessageId(pendingTodoData.messageId);

      // Pre-fill the form with title (without including messageText in title)
      debugLogger.log('[TodoList] Setting input title:', pendingTodoData.title);
      setInput(pendingTodoData.title);

      // Set contact IDs
      debugLogger.log('[TodoList] Setting contactIds:', pendingTodoData.contactIds);
      setSelectedContactIds(pendingTodoData.contactIds);

      debugLogger.log('[TodoList] Form pre-filled with:', {
        title: pendingTodoData.title,
        messageId: pendingTodoData.messageId,
        contactIds: pendingTodoData.contactIds
      });

      // Open modal without clearing the form (skip form reset)
      debugLogger.log('[TodoList] Opening modal without clearing form');
      openAddModal(true);

      // Clear pending data after opening modal
      if (onClearPendingData) {
        onClearPendingData();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTodoData, onClearPendingData, setInput, setSelectedContactIds, openAddModal]);

  const renderTodoItem = (item) => (
    <TodoItem
      item={item}
      t={t}
      contacts={contacts}
      contactsById={contactsById}
      isManaging={managingId === item.id}
      onToggle={() => toggleTodo(item.id, item.completed)}
      onToggleManage={() => toggleManageContactForItem(item.id)}
      onDelete={() => promptDeleteTodo(item.id)}
      onUpdateContacts={(ids) => updateItemContacts(item.id, ids)}
      onEditItem={(todoItem) => openEditModal(todoItem)}
    />
  );

  return (
    <>
      <Prompt
        isOpen={deletePrompt.isOpen}
        onClose={handleCancelDelete}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
        title={t('confirmDelete') || 'Confirm Delete'}
        message={deletePrompt.todoTitle
          ? (t('confirmDeleteTodo', { title: deletePrompt.todoTitle }) || `Are you sure you want to delete "${deletePrompt.todoTitle}"?`)
          : (t('confirmDelete') || 'Are you sure you want to delete this item?')
        }
        type="confirm"
        variant="danger"
        confirmText={t('delete') || 'Delete'}
        cancelText={t('cancel') || 'Cancel'}
      />
      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-6">
            <TodoHeader
              title={t('tdTitle')}
              description={pendingCount > 0 ? t('tdSubtitleCount', { count: pendingCount }) : t('tdSubtitle')}
              onAddTodo={() => openAddModal()}
              t={t}
            />

            <TodoSections
              t={t}
              loading={loading}
              todos={todos}
              overdueTodos={overdueTodos}
              upcomingTodos={upcomingTodos}
              completedTodos={completedTodos}
              renderTodoItem={renderTodoItem}
              onAdd={() => openAddModal()}
            />
          </div>
        </div>

        {showAddModal && (
          <>
            <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={closeAddModal} aria-hidden="true" />
            <aside
              aria-label={editingId ? t('editTodo') : t('addTodo')}
              className="absolute inset-y-0 right-0 z-30 flex w-[460px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
            >
              <TodoEditor
                key={editingId || 'new'}
                onClose={closeAddModal}
                onSubmit={handleAddFromModal}
                input={input}
                onInputChange={setInput}
                contacts={contacts}
                selectedContactIds={selectedContactIds}
                onContactsChange={setSelectedContactIds}
                dueDate={dueDate}
                onDueDateChange={setDueDate}
                autoExecute={autoExecute}
                onAutoExecuteChange={setAutoExecute}
                executionType={executionType}
                onExecutionTypeChange={setExecutionType}
                templateId={templateId}
                onTemplateIdChange={setTemplateId}
                customMessage={customMessage}
                onCustomMessageChange={setCustomMessage}
                workflowId={workflowId}
                onWorkflowIdChange={setWorkflowId}
                messageTemplates={messageTemplates}
                workflows={workflows}
                isEditing={!!editingId}
                t={t}
              />
            </aside>
          </>
        )}
      </div>
    </>
  );
};

export default TodoList;
