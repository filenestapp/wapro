import { useCallback, useEffect, useMemo, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { todoService } from '../../../services/todoService';
import { contactService } from '../../../services/contactService';
import { messageService } from '../../../services/messageService';
import { GetTodoBadgeCount } from '../../../utils/functions';
import whatsappService from '../../../services/whatsapp';
import { hybridDataProvider } from '../../../services/dataProviders/hybridProvider';

const initialDeletePrompt = { isOpen: false, todoId: null, todoTitle: '' };

export const useTodoManager = () => {
  const [todos, setTodos] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [input, setInput] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [selectedContactIds, setSelectedContactIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [managingId, setManagingId] = useState(null);
  const [showContactsPicker, setShowContactsPicker] = useState(false);
  const [deletePrompt, setDeletePrompt] = useState(initialDeletePrompt);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingId, setEditingId] = useState(null);

  // State for storing messageId from WhatsApp message
  const [pendingMessageId, setPendingMessageId] = useState(null);

  // New state for auto-execution
  const [autoExecute, setAutoExecute] = useState(false);
  const [executionType, setExecutionType] = useState('message');
  const [templateId, setTemplateId] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [messageTemplates, setMessageTemplates] = useState([]);
  const [workflows, setWorkflows] = useState([]);

  const contactsById = useMemo(() => {
    const map = new Map();
    contacts.forEach(contact => {
      map.set(contact.id, contact);
    });
    return map;
  }, [contacts]);

  const sendBadgeCountsToWindow = useCallback(async (todoRows) => {
    try {
      const { pendingCount, overdueCount } = await GetTodoBadgeCount(todoRows);
      window.postMessage({
        type: 'TODO_BADGE_UPDATE',
        payload: { pendingCount, overdueCount }
      }, '*');
    } catch {}
  }, []);

  const sendBadgeCountsToContent = useCallback(async (todoRows) => {
    try {
      const { pendingCount, overdueCount } = await GetTodoBadgeCount(todoRows);
      whatsappService.sendToContent(
        'TODO_BADGE_UPDATE',
        { pendingCount, overdueCount }
      );
    } catch {}
  }, []);

  const refreshTodos = useCallback(async () => {
    const rows = await todoService.list();
    setTodos(rows);
    await Promise.all([
      sendBadgeCountsToContent(rows),
      sendBadgeCountsToWindow(rows)
    ]);
  }, [sendBadgeCountsToContent, sendBadgeCountsToWindow]);

  const resetDeletePrompt = useCallback(() => setDeletePrompt({ ...initialDeletePrompt }), []);

  const loadTemplatesAndWorkflows = useCallback(async () => {
    try {
      // Get templates from messageService (stored as messages with template field)
      const messagesData = await messageService.list();
      const templates = messagesData
        .filter(msg => msg.template || msg.category === 'template')
        .map(msg => ({
          id: msg.id,
          name: msg.template || msg.content || '',
          content: msg.content || '',
          category: msg.subject || msg.category || 'custom',
          workflowId: msg.workflowId,
          createdAt: msg.createdAt
        }));

      // Get workflows from hybridDataProvider
      const workflowList = await hybridDataProvider.actions.list();

      // Filter out isDefault actions for TodoList
      const filteredWorkflows = workflowList.filter(workflow => !workflow.isDefault);

      debugLogger.log(`[useTodoManager] Loaded ${templates.length} templates and ${workflowList.length} workflows (${filteredWorkflows.length} after filtering default actions)`);

      setMessageTemplates(templates || []);
      setWorkflows(filteredWorkflows || []);
    } catch (error) {
      debugLogger.warn('Failed to load templates/workflows', error);
      setMessageTemplates([]);
      setWorkflows([]);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    try {
      const [todoRows, contactRows] = await Promise.all([
        todoService.list(),
        contactService.list()
      ]);
      setTodos(todoRows);
      setContacts(contactRows);

      // Load templates and workflows for auto-execution
      await loadTemplatesAndWorkflows();

      const selectedDate = sessionStorage.getItem('selectedTodoDate');
      if (selectedDate) {
        const [year, month, day] = selectedDate.split('-').map(Number);
        const monthStr = String(month).padStart(2, '0');
        const dayStr = String(day).padStart(2, '0');
        const dateStr = `${year}-${monthStr}-${dayStr}T18:00`;
        setDueDate(dateStr);
        sessionStorage.removeItem('selectedTodoDate');
        // Open modal when selectedDate is present
        setShowAddModal(true);
      }

      await Promise.all([
        sendBadgeCountsToWindow(todoRows),
        sendBadgeCountsToContent(todoRows)
      ]);
    } catch (error) {
      debugLogger.warn('Failed to load todos/contacts', error);
      setTodos([]);
      setContacts([]);
    } finally {
      setLoading(false);
    }
  }, [loadTemplatesAndWorkflows, sendBadgeCountsToContent, sendBadgeCountsToWindow]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const resetExecutionConfig = useCallback(() => {
    setAutoExecute(false);
    setExecutionType('message');
    setTemplateId('');
    setCustomMessage('');
    setWorkflowId('');
  }, []);

  const addTodo = useCallback(async () => {
    const title = input.trim();
    if (!title) return;

    const todoData = {
      title,
      completed: false,
      contactIds: selectedContactIds,
      dueDate: dueDate ? new Date(dueDate) : undefined
    };

    // Add messageId if available (from WhatsApp message)
    if (pendingMessageId) {
      todoData.messageId = pendingMessageId;
    }

    // Add execution config if auto-execute is enabled
    if (autoExecute) {
      todoData.autoExecute = true;
      if (executionType === 'message') {
        todoData.executionConfig = {
          type: 'message',
          templateId: templateId || undefined,
          customMessage: customMessage || undefined
        };
      } else if (executionType === 'workflow') {
        todoData.executionConfig = {
          type: 'workflow',
          workflowId: workflowId || undefined
        };
      }
    }

    debugLogger.log('[TodoManager] Creating todo with data:', todoData);

    await todoService.create(todoData);
    setInput('');
    setDueDate('');
    setSelectedContactIds([]);
    setPendingMessageId(null); // Clear messageId after creating todo
    resetExecutionConfig();
    await refreshTodos();
  }, [dueDate, input, refreshTodos, selectedContactIds, pendingMessageId, autoExecute, executionType, templateId, customMessage, workflowId, resetExecutionConfig]);

  const updateTodo = useCallback(async () => {
    const title = input.trim();
    if (!title || !editingId) return;

    const updates = {
      title,
      contactIds: selectedContactIds,
      dueDate: dueDate ? new Date(dueDate) : null
    };

    // Update execution config
    if (autoExecute) {
      updates.autoExecute = true;
      if (executionType === 'message') {
        updates.executionConfig = {
          type: 'message',
          templateId: templateId || undefined,
          customMessage: customMessage || undefined
        };
      } else if (executionType === 'workflow') {
        updates.executionConfig = {
          type: 'workflow',
          workflowId: workflowId || undefined
        };
      }
    } else {
      updates.autoExecute = false;
      updates.executionConfig = null;
    }

    debugLogger.log('[TodoManager] Updating todo with data:', updates);

    await todoService.update(editingId, updates);
    setInput('');
    setDueDate('');
    setSelectedContactIds([]);
    setEditingId(null);
    resetExecutionConfig();
    await refreshTodos();
  }, [dueDate, input, refreshTodos, selectedContactIds, editingId, autoExecute, executionType, templateId, customMessage, workflowId, resetExecutionConfig]);

  const toggleTodo = useCallback(async (id, current) => {
    await todoService.update(id, { completed: !current });
    await refreshTodos();
  }, [refreshTodos]);

  const promptDeleteTodo = useCallback((id) => {
    const todoItem = todos.find(t => t.id === id);
    setDeletePrompt({
      isOpen: true,
      todoId: id,
      todoTitle: todoItem?.title || ''
    });
  }, [todos]);

  const handleConfirmDelete = useCallback(async () => {
    if (deletePrompt.todoId) {
      await todoService.delete(deletePrompt.todoId);
      await refreshTodos();
    }
    resetDeletePrompt();
  }, [deletePrompt.todoId, refreshTodos, resetDeletePrompt]);

  const handleCancelDelete = useCallback(() => {
    resetDeletePrompt();
  }, [resetDeletePrompt]);

  const toggleManageContactForItem = useCallback((itemId) => {
    setManagingId(prev => prev === itemId ? null : itemId);
  }, []);

  const updateItemContacts = useCallback(async (todoId, ids) => {
    await todoService.update(todoId, { contactIds: ids });
    await refreshTodos();
  }, [refreshTodos]);

  const updateItemTitle = useCallback(async (todoId, title) => {
    await todoService.update(todoId, { title });
    await refreshTodos();
  }, [refreshTodos]);

  const updateItemDueDate = useCallback(async (todoId, dueDate) => {
    await todoService.update(todoId, { dueDate: dueDate ? new Date(dueDate) : null });
    await refreshTodos();
  }, [refreshTodos]);

  const updateItemExecutionConfig = useCallback(async (todoId, executionData) => {
    await todoService.update(todoId, executionData);
    await refreshTodos();
  }, [refreshTodos]);

  const updateItem = useCallback(async (todoId, updates) => {
    await todoService.update(todoId, updates);
    await refreshTodos();
  }, [refreshTodos]);

  const openAddModal = useCallback((skipClear = false) => {
    setShowAddModal(true);
    // Only clear form when opening modal manually (not when pre-filling with data)
    if (!skipClear) {
      setInput('');
      setDueDate('');
      setSelectedContactIds([]);
      resetExecutionConfig();
    }
  }, [resetExecutionConfig]);

  const openEditModal = useCallback((todoItem) => {
    // Pre-fill form with existing todo data
    setInput(todoItem.title || '');

    // Format dueDate to local timezone for datetime-local input
    let formattedDueDate = '';
    if (todoItem.dueDate) {
      const date = new Date(todoItem.dueDate);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      formattedDueDate = `${year}-${month}-${day}T${hours}:${minutes}`;
    }
    setDueDate(formattedDueDate);

    setSelectedContactIds(todoItem.contactIds || []);

    // Set auto-execute config
    if (todoItem.autoExecute && todoItem.executionConfig) {
      setAutoExecute(true);
      setExecutionType(todoItem.executionConfig.type || 'message');
      setTemplateId(todoItem.executionConfig.templateId || '');
      setCustomMessage(todoItem.executionConfig.customMessage || '');
      setWorkflowId(todoItem.executionConfig.workflowId || '');
    } else {
      resetExecutionConfig();
    }

    // Store editing todo ID
    setEditingId(todoItem.id);

    setShowAddModal(true);
  }, [resetExecutionConfig]);

  const closeAddModal = useCallback(() => {
    setShowAddModal(false);
    // Clear form when closing modal
    setInput('');
    setDueDate('');
    setSelectedContactIds([]);
    setEditingId(null);
    resetExecutionConfig();
  }, [resetExecutionConfig]);

  const handleAddFromModal = useCallback(async () => {
    if (input.trim()) {
      if (editingId) {
        await updateTodo();
      } else {
        await addTodo();
      }
      closeAddModal();
    }
  }, [input, editingId, addTodo, updateTodo, closeAddModal]);

  return {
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
    setManagingId,
    showContactsPicker,
    setShowContactsPicker,
    deletePrompt,
    showAddModal,
    editingId,
    openAddModal,
    openEditModal,
    closeAddModal,
    handleAddFromModal,
    addTodo,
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
    // Message link state
    pendingMessageId,
    setPendingMessageId,
    // Auto-execution state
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
  };
};

export default useTodoManager;
