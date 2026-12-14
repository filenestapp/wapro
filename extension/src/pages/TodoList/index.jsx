import React, { useState, useEffect } from 'react';
import Prompt from '../../components/ui/Prompt';
import { useTranslation } from '../../hooks/useTranslation';
import TodoHeader from './components/TodoHeader';
import TodoAddModal from './components/TodoAddModal';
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
    overdueCount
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
      <div className="flex-1 overflow-y-auto p-6">
        <TodoHeader
          title={t('todoList')}
          description={t('todoListDescription') || ''}
          onAddTodo={openAddModal}
          t={t}
        />

        <TodoSections
          t={t}
          loading={loading}
          todos={todos}
          overdueTodos={overdueTodos}
          upcomingTodos={upcomingTodos}
          completedTodos={completedTodos}
          pendingCount={pendingCount}
          overdueCount={overdueCount}
          renderTodoItem={renderTodoItem}
        />

        <TodoAddModal
          isOpen={showAddModal}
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
      </div>
    </>
  );
};

export default TodoList;
