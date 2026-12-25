import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ChevronDown, Download, RefreshCw, Send, Tags, Trash2, Upload, UserPlus, X } from 'lucide-react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { contactService } from '../../services/contactService';
import whatsappService from '../../services/whatsapp';
import { useNotification } from '../../contexts/NotificationContext';
import Modal from '../../components/ui/Modal';

// Import custom hooks
import { useChatsKnown } from '../../hooks/useChatsKnown';
import { useContacts } from './hooks/useContacts';
import { useCustomTags } from './hooks/useCustomTags';
import { useWhatsAppLabels } from './hooks/useWhatsAppLabels';
import { useContactSelection } from './hooks/useContactSelection';
import { usePagination } from './hooks/usePagination';
import { useContactFilters } from './hooks/useContactFilters';
import { useBatchOperations } from './hooks/useBatchOperations';
import { useCsvOperations } from './hooks/useCsvOperations';
import { useGroupMembers } from './hooks/useGroupMembers';
import { useContactMessageSync } from './hooks/useContactMessageSync';
import { authService } from '../../services/authService';
import { isCloudSyncEnabled } from '../../services/syncTimeManager';
import { CONTACTS_CHANGED_EVENT } from '../../services/sync/contactSyncManager';
import { chatListSyncManager } from '../../services/sync/chatListSyncManager';

// Import child components
import ContactRow from './components/ContactRow';
import ContactDetail from './components/ContactDetail';
import ContactsToolbar from './components/ContactsToolbar';
import TagManager from './components/TagManager';
import LabelManager from './components/LabelManager';
import LoadingSpinner from './components/LoadingSpinner';
import EmptyState from './components/EmptyState';
import Pagination from './components/Pagination';
import ContactModal from './components/ContactModal';
import BatchOperationsPanel from './components/BatchOperationsPanel';
import GroupMembersModal from './components/GroupMembersModal';
import CsvUploadModal from './components/CsvUploadModal';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { todoService } from '../../services/todoService';
import { callLogService } from '../../services/callLogService';
import { BULK_PRESELECT_KEY, buildLabelCatalog, callsFor, labelIdOf, labelsByIdOf, todosFor } from './contactsModel';
import { formatNumber } from '../../utils/localFormat';
import { isOwnContact } from '../../utils/ownContacts';
import OtherContactsNotice from '../../components/OtherContactsNotice';

const ownCount = (list) => list.filter(isOwnContact).length;

/**
 * Refactored Contacts Page
 *
 * This is a modular version of the original 3000+ line component.
 * All business logic has been extracted into custom hooks.
 * UI components will be extracted into separate files.
 *
 * @component
 */
const Contacts = ({ onPageChange }) => {
  const { t } = useTranslation();
  const { showAlert, showConfirm } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canCreateContact = hasOperation('contacts:create');
  const canUpdateContact = hasOperation('contacts:update');
  const canDeleteContact = hasOperation('contacts:delete');
  const canSyncContacts = hasOperation('contacts:sync');

  // Refs
  const csvInputRef = useRef(null);

  // Active tab state
  const [activeTab, setActiveTab] = useState('Personal');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingContact, setEditingContact] = useState(null);

  // Initialize all custom hooks
  const contactsHook = useContacts(showAlert, t);
  const {
    contacts,
    setContacts,
    contactsByServer,
    currentUser,
    setCurrentUser,
    loading,
    syncProgress,
    syncStatus,
    loadContacts,
    syncWhatsAppContacts,
    organizeContactsByServer,
    deleteContact,
    deleteMultipleContacts,
  } = contactsHook;

  const tagsHook = useCustomTags(
    setContacts,
    contactService,
    showAlert,
    showConfirm,
    t
  );
  const {
    customTags,
    selectedTag,
    setSelectedTag,
    showTagManager,
    setShowTagManager,
    showTagSection,
    setShowTagSection,
    loadingTags,
    editingTag,
    setEditingTag,
    tagColors,
    setTagColors,
    setCustomTags,
    loadCustomTags,
    addTag,
    deleteTag,
    renameTag,
    setTagColor,
  } = tagsHook;

  const labelsHook = useWhatsAppLabels(loadContacts, showAlert, showConfirm, t);
  const {
    whatsappLabels,
    selectedLabel,
    setSelectedLabel,
    showLabelManager,
    setShowLabelManager,
    showLabelSection,
    setShowLabelSection,
    loadingLabels,
    editingLabel,
    setEditingLabel,
    loadWhatsappLabels,
    addWhatsappLabel,
    editWhatsappLabel,
    deleteWhatsappLabel,
    assignLabelsToContact,
  } = labelsHook;

  const selectionHook = useContactSelection();
  const {
    selectedContacts,
    setSelectedContacts,
    selectContact,
    selectAll,
    clearSelection,
    removeFromSelection,
  } = selectionHook;

  const filtersHook = useContactFilters(
    contactsByServer,
    activeTab,
    selectedTag,
    selectedLabel
  );
  const {
    searchTerm,
    setSearchTerm,
    filteredContacts,
    showSelectedOnly,
    setShowSelectedOnly,
    showOthers,
    setShowOthers,
    othersCount,
    showManualOnly,
    setShowManualOnly,
    showSpamOnly,
    setShowSpamOnly,
    birthdayFilter,
    setBirthdayFilter,
    enableCedFilter,
    setEnableCedFilter,
    cedFilterDays,
    setCedFilterDays,
    filterContacts,
  } = filtersHook;

  const paginationHook = usePagination(filteredContacts, 25);
  const {
    currentPage,
    totalPages,
    startItem,
    endItem,
    paginatedItems,
    goToPage,
    nextPage,
    prevPage,
    resetPage,
  } = paginationHook;

  const batchOpsHook = useBatchOperations(
    contacts,
    contactService,
    assignLabelsToContact,
    loadContacts,
    showAlert,
    t
  );
  const {
    showBatchOperations,
    setShowBatchOperations,
    batchSelectedTags,
    setBatchSelectedTags,
    batchSelectedLabels,
    setBatchSelectedLabels,
    batchOperationType,
    setBatchOperationType,
    batchOperationMode,
    setBatchOperationMode,
    batchProcessing,
    executeBatchTagOperation,
  } = batchOpsHook;

  const csvOpsHook = useCsvOperations(
    contacts,
    contactService,
    loadContacts,
    showAlert,
    t
  );
  const {
    csvData,
    showCsvConfirm,
    csvUploading,
    csvUploadProgress,
    handleCsvUpload,
    confirmCsvUpload,
    cancelCsvUpload,
    exportContacts,
  } = csvOpsHook;

  const groupMembersHook = useGroupMembers(whatsappService);
  const {
    showGroupMembersModal,
    selectedGroupContact,
    groupMembers,
    loadingGroupMembers,
    groupMembersFailed,
    handleViewGroupMembers,
    closeGroupMembersModal,
  } = groupMembersHook;

  const messageSyncHook = useContactMessageSync(showAlert, t);

  // Initialize on mount
  useEffect(() => {
    const initializeContacts = async () => {
      await loadContacts();
      await loadCustomTags();
      await loadWhatsappLabels();

      const connectionInfo = whatsappService.getConnectionInfo();
      setCurrentUser(connectionInfo.user);
    };

    initializeContacts();
  }, []);

  // Organize contacts by server when contacts change
  useEffect(() => {
    organizeContactsByServer();
  }, [contacts, organizeContactsByServer]);

  // Expose contacts to global window object for content script access
  useEffect(() => {
    window.contacts = contacts;
    debugLogger.log('[Contacts] Exposed', contacts.length, 'contacts to window object');
  }, [contacts]);

  // Filter contacts when dependencies change
  useEffect(() => {
    filterContacts(selectedContacts);
  }, [filterContacts, selectedContacts]);

  // Reset to first page when filters change
  useEffect(() => {
    resetPage();
  }, [searchTerm, selectedTag, selectedLabel, birthdayFilter, showOthers, resetPage]);
  // Another tab or filter starts with the own contacts again
  useEffect(() => {
    setShowOthers(false);
  }, [activeTab, selectedTag, selectedLabel, birthdayFilter, enableCedFilter, showSelectedOnly, showManualOnly, showSpamOnly, setShowOthers]);


  // Check for birthday filter from sessionStorage (from Dashboard navigation)
  useEffect(() => {
    const storedBirthdayFilter = sessionStorage.getItem('birthdayFilter');
    if (storedBirthdayFilter) {
      setBirthdayFilter(storedBirthdayFilter);
      // Clear it after applying to avoid persistence
      sessionStorage.removeItem('birthdayFilter');
    }
  }, []);

  // Auto-set active tab if current tab no longer exists
  useEffect(() => {
    const serverNames = Object.keys(contactsByServer);
    if (serverNames.length > 0 && !serverNames.includes(activeTab)) {
      setActiveTab(serverNames.includes('Personal') ? 'Personal' : serverNames[0]);
    }
  }, [contactsByServer, activeTab]);

  // Listen for open contact settings event from content script (via whatsapp.ts)
  useEffect(() => {
    const handleOpenSettings = async (contactId) => {
      debugLogger.log('[Contacts Page] Attempting to open settings for contact:', contactId);
      debugLogger.log('[Contacts Page] Total contacts:', contacts.length);

      // Find the contact by ID (async operation)
      const contact = await contactService.get(contactId);

      if (contact) {
        debugLogger.log('[Contacts Page] Contact found, opening modal:', contact);
        // As it is stored: the chat can still have older tags and notes
        setEditingContact(contact);
        // Clear the pending settings after successfully opening
        delete window.__pendingContactSettings;
        return true;
      } else {
        debugLogger.warn('[Contacts Page] Contact not found:', contactId);
        debugLogger.log('[Contacts Page] Contacts still loading, will retry...');
        return false;
      }
    };

    // Check and open pending settings
    const checkPendingSettings = async () => {
      const pendingSettings = window.__pendingContactSettings;
      if (pendingSettings) {
        const success = await handleOpenSettings(pendingSettings.contactId);
        if (success) {
          debugLogger.log('[Contacts Page] Pending settings opened successfully');
        }
      }
    };

    // Listen for openContactSettings event
    const handleEvent = async (event) => {
      const { contactId } = event.detail || {};
      debugLogger.log('[Contacts Page] openContactSettings event received:', contactId);
      const success = await handleOpenSettings(contactId);
      if (!success) {
        // If contact not found, store as pending and wait for contacts to load
        debugLogger.log('[Contacts Page] Storing as pending, waiting for contacts to load...');
        window.__pendingContactSettings = { contactId };
      }
    };

    debugLogger.log('[Contacts Page] Setting up openContactSettings listener');
    window.addEventListener('openContactSettings', handleEvent);

    // Check for pending settings immediately when mounting
    checkPendingSettings();

    return () => {
      debugLogger.log('[Contacts Page] Removing openContactSettings listener');
      window.removeEventListener('openContactSettings', handleEvent);
    };
  }, [contacts]); // Only depend on contacts, not showAlert or t

  // What the sync brings while the page is open
  useEffect(() => {
    const reload = async () => setContacts(await contactService.list());
    window.addEventListener(CONTACTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(CONTACTS_CHANGED_EVENT, reload);
  }, [setContacts]);

  // People that the import did not add
  const [importing, setImporting] = useState(false);
  const chatsKnown = useChatsKnown();
  // While WhatsApp still loads the chats, nobody can say that the user has never written to them.
  const notImported = loading || !chatsKnown ? 0 : contactService.notImported(contacts).length;
  const importOthers = async () => {
    setImporting(true);
    try {
      await contactService.importOthers();
      setContacts(await contactService.list());
      setShowOthers(true);
    } catch (error) {
      debugLogger.error('Failed to import the other contacts:', error);
      showAlert({ title: t('error'), message: t('failedToSyncWhatsAppContacts'), type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  // Handler functions
  // The page can be older than the stored contact, and saving would undo what others changed.
  const openEditor = async (contact) => setEditingContact(await contactService.get(contact.id) ?? contact);

  const handleDeleteContact = async (contact) => {
    if (!canDeleteContact) {
      showAlert({ title: t('error'), message: t('noPermissionTitle'), type: 'error' });
      return;
    }
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('deleteContactConfirmMessage'),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    try {
      await deleteContact(contact);
      removeFromSelection([contact.id]);
      showAlert({ title: t('success'), message: t('contactDeleted'), type: 'success' });
    } catch (error) {
      showAlert({ title: t('error'), message: t('failedToDeleteContact'), type: 'error' });
    }
  };

  const handleDeleteSelectedContacts = async () => {
    if (!canDeleteContact) {
      showAlert({ title: t('error'), message: t('noPermissionTitle'), type: 'error' });
      return;
    }
    if (selectedContacts.size === 0) return;

    const contactIds = Array.from(selectedContacts);
    const confirmed = await showConfirm({
      title: t('confirmDelete'),
      message: t('deleteContactsConfirmMessage', { count: contactIds.length }),
      type: 'danger',
      confirmText: t('delete'),
      cancelText: t('cancel')
    });
    if (!confirmed) return;

    const { failedIds, successCount } = await deleteMultipleContacts(contactIds);

    if (failedIds.length === 0) {
      clearSelection();
      showAlert({ title: t('success'), message: t('contactsDeleted'), type: 'success' });
    } else {
      setSelectedContacts(new Set(failedIds));
      showAlert({ title: t('error'), message: t('failedToDeleteContacts'), type: 'error' });
    }
  };

  const handleAddTag = (tagName) => {
    if (!canUpdateContact) return;
    if (tagName?.trim()) {
      addTag(tagName.trim());
    }
  };

  const handleAddWhatsappLabel = (labelName) => {
    if (!canUpdateContact) return;
    if (labelName?.trim()) {
      addWhatsappLabel(labelName.trim());
    }
  };

  const handleSelectAll = () => {
    selectAll(filteredContacts);
  };

  const handleBatchOperation = async () => {
    if (!canUpdateContact) {
      showAlert({ title: t('error'), message: t('noPermissionTitle'), type: 'error' });
      return;
    }
    try {
      await executeBatchTagOperation(selectedContacts);
      clearSelection();
    } catch (error) {
      debugLogger.error('Batch operation failed:', error);
    }
  };

  const handleExportContacts = () => {
    exportContacts(filteredContacts);
  };

  const handleSendMessage = async (contact, messageId) => {
    try {
      // Use the contact ID to open chat
      const contactId = contact.id;
      debugLogger.log('Opening chat for contact:', contactId);

      // Call WhatsApp service to send request to wa-inject
      await whatsappService.request('OPEN_CHAT', { contactId, messageId });
    } catch (error) {
      debugLogger.error('Failed to open chat:', error);
    }
  };

  const handleTogglePin = async (contactId, isPin) => {
    try {
      debugLogger.log(`Toggling pin for contact ${contactId} to ${isPin}`);

      // Call WhatsApp service to pin/unpin chat
      const result = await whatsappService.request('PIN_CHAT', {
        chatId: contactId,
        isPin: isPin
      });

      if (!result) {
        showAlert({ title: t('error'), message: t('failedToTogglePin'), type: 'error' });
        return;
      }

      // Update local contacts state to reflect the change immediately
      setContacts(prevContacts =>
        prevContacts.map(contact => {
          if (contact.id === contactId) {
            const ret = {
              ...contact,
              contactInfo: {
                ...contact.contactInfo,
                pin: isPin
              }
            };
            contactService.update([ret.contactInfo]);
            return ret;
          }
          return contact;
        })
      );

      showAlert({ title: t('success'), message: t(isPin ? 'contactPinned' : 'contactUnpinned'), type: 'success' });
    } catch (error) {
      debugLogger.error('Failed to toggle pin:', error);
      showAlert({ title: t('error'), message: t('failedToTogglePin'), type: 'error' });
    }
  };


  // The contact shown on the right, and its history.
  const [activeId, setActiveId] = useState(null);
  const activeSyncing = !!activeId && messageSyncHook.isSyncing(activeId);
  // Messages are only uploaded while signed in with Cloud Sync on. Read again for each opened contact,
  // after its messages were uploaded, and when the account or its plan changes.
  const [cloudSyncOn, setCloudSyncOn] = useState(false);
  const [uploadInfo, setUploadInfo] = useState(null);
  useEffect(() => {
    let current = true;
    let request = 0;
    const read = async () => {
      const id = ++request;
      const [enabled, info] = await Promise.all([
        isCloudSyncEnabled().catch(() => false),
        activeId ? chatListSyncManager.getUploadInfo(activeId).catch(() => null) : null,
      ]);
      if (!current || id !== request) return;
      setCloudSyncOn(enabled && authService.isAuthenticated());
      setUploadInfo(info && { ...info, contactId: activeId });
    };
    read();
    window.addEventListener('auth:session-changed', read);
    window.addEventListener('billing:subscription-updated', read);
    return () => {
      current = false;
      window.removeEventListener('auth:session-changed', read);
      window.removeEventListener('billing:subscription-updated', read);
    };
  }, [activeId, activeSyncing]);
  // Which history tab the details open on; the request counter re-applies it.
  const [detailTab, setDetailTab] = useState({ tab: 'todos', request: 0 });
  const [showTagTools, setShowTagTools] = useState(false);
  const [showIoMenu, setShowIoMenu] = useState(false);
  const [history, setHistory] = useState({ todos: [], calls: [] });
  const ioMenuRef = useRef(null);

  const activeContact = useMemo(
    () => contacts.find((c) => c.id === activeId) || null,
    [contacts, activeId]
  );

  useEffect(() => {
    if (!activeId) return undefined;
    let cancelled = false;
    Promise.all([
      todoService.list().catch(() => []),
      callLogService.list({ limit: 500 }).catch(() => []),
    ]).then(([todoRows, callRows]) => {
      if (cancelled) return;
      setHistory({ todos: todosFor(todoRows, activeId), calls: callsFor(callRows, activeId) });
    });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  useEffect(() => {
    if (!showIoMenu) return undefined;
    const close = (e) => {
      if (ioMenuRef.current && !ioMenuRef.current.contains(e.target)) setShowIoMenu(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [showIoMenu]);

  const labelsById = useMemo(() => labelsByIdOf(whatsappLabels), [whatsappLabels]);
  const labelOptions = useMemo(
    () => buildLabelCatalog(whatsappLabels, contactsByServer[activeTab] || []),
    [whatsappLabels, contactsByServer, activeTab]
  );

  // If the selected WhatsApp label no longer exists, stop filtering by it.
  useEffect(() => {
    if (selectedLabel == null || loadingLabels) return;
    if (!labelOptions.some((label) => labelIdOf(label) === labelIdOf(selectedLabel))) {
      setSelectedLabel(null);
    }
  }, [labelOptions, selectedLabel, loadingLabels, setSelectedLabel]);

  const openContact = (contact, tab = 'todos') => {
    setActiveId(contact.id);
    setDetailTab((prev) => ({ tab, request: prev.request + 1 }));
  };

  const handleAddToBulk = (ids) => {
    if (!ids.length) return;
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify(ids));
    onPageChange?.('bulk-message');
  };

  const filterState = {
    birthdayFilter,
    enableCedFilter,
    cedFilterDays,
    showManualOnly,
    showSpamOnly,
    showSelectedOnly,
  };
  const filterSetters = {
    setBirthdayFilter,
    setEnableCedFilter,
    setCedFilterDays,
    setShowManualOnly,
    setShowSpamOnly,
    setShowSelectedOnly,
  };
  const serverTabs = Object.keys(contactsByServer);

  const allFilteredSelected = filteredContacts.length > 0 && filteredContacts.every((c) => selectedContacts.has(c.id));

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col gap-4 border-b border-gray-100 px-6 pb-4 pt-6 dark:border-gray-800">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">
              {t('ctTitle')}
              <span className="ml-2 text-base font-normal tabular-nums text-gray-500 dark:text-gray-400">{formatNumber(ownCount(contacts))}</span>
            </h1>
            <div className="ml-auto flex flex-none items-center gap-2">
              <div className="relative" ref={ioMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowIoMenu((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={showIoMenu}
                  className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:border-[#5B3BEA] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                >
                  {t('ctImportExport')}
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
                {showIoMenu && (
                  <div role="menu" className="absolute right-0 top-11 z-20 w-60 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-600 dark:bg-gray-800">
                    {(canCreateContact || canUpdateContact) && (
                      <button type="button" role="menuitem" disabled={csvUploading} onClick={() => { setShowIoMenu(false); csvInputRef.current?.click(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:text-gray-200 dark:hover:bg-gray-700">
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        {t('ctImportCsv')}
                      </button>
                    )}
                    <button type="button" role="menuitem" onClick={() => { setShowIoMenu(false); handleExportContacts(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {t('ctExportCsv', { count: filteredContacts.length })}
                    </button>
                    {canSyncContacts && (
                      <button type="button" role="menuitem" onClick={() => { setShowIoMenu(false); syncWhatsAppContacts(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700">
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        {t('ctSyncFromWhatsApp')}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {canCreateContact && (
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#5B3BEA] px-4 py-2 text-sm font-medium text-white hover:bg-[#4A2BC9]"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  {t('ctAddContact')}
                </button>
              )}
            </div>
          </header>

          {serverTabs.length > 1 && (
            <div role="tablist" aria-label={t('ctTitle')} className="wa-pro-no-scrollbar flex max-w-full gap-1 self-start overflow-x-auto rounded-full bg-gray-100 p-1 dark:bg-gray-800">
              {serverTabs.map((server) => (
                <button
                  key={server}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === server}
                  onClick={() => setActiveTab(server)}
                  className={`flex-none whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium ${
                    activeTab === server
                      ? 'bg-white text-[#16132B] shadow-sm dark:bg-gray-700 dark:text-gray-50'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400'
                  }`}
                >
                  {t(server)}
                  <span className="ml-1.5 tabular-nums text-gray-400">{ownCount(contactsByServer[server] || [])}</span>
                </button>
              ))}
            </div>
          )}

          <ContactsToolbar
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            customTags={customTags}
            selectedTag={selectedTag}
            onSelectTag={setSelectedTag}
            onManageTags={() => setShowTagTools((v) => !v)}
            showTagTools={showTagTools}
            whatsappLabels={labelOptions}
            selectedLabel={selectedLabel}
            onSelectLabel={setSelectedLabel}
            filters={filterState}
            setters={filterSetters}
            t={t}
          />

          {showTagTools && (
            <div className="flex flex-col gap-3">
              <TagManager
                customTags={customTags}
                tagColors={tagColors}
                selectedTag={selectedTag}
                showTagManager={showTagManager}
                showTagSection
                loadingTags={loadingTags}
                editingTag={editingTag}
                contactsByServer={contactsByServer}
                activeTab={activeTab}
                onAddTag={handleAddTag}
                onRenameTag={renameTag}
                onSetTagColor={setTagColor}
                onSelectTag={setSelectedTag}
                onToggleManager={() => setShowTagManager(!showTagManager)}
                onToggleSection={() => setShowTagTools(false)}
                onLoadTags={loadCustomTags}
                setEditingTag={setEditingTag}
                setCustomTags={setCustomTags}
                setTagColors={setTagColors}
                setSelectedTag={setSelectedTag}
                setContacts={setContacts}
              />
              <LabelManager
                whatsappLabels={whatsappLabels}
                selectedLabel={selectedLabel}
                showLabelManager={showLabelManager}
                showLabelSection={showLabelSection}
                loadingLabels={loadingLabels}
                editingLabel={editingLabel}
                contactsByServer={contactsByServer}
                activeTab={activeTab}
                onAddLabel={handleAddWhatsappLabel}
                onEditLabel={editWhatsappLabel}
                onSelectLabel={setSelectedLabel}
                onToggleManager={() => setShowLabelManager(!showLabelManager)}
                onToggleSection={() => setShowLabelSection(!showLabelSection)}
                onLoadLabels={loadWhatsappLabels}
                setEditingLabel={setEditingLabel}
                setSelectedLabel={setSelectedLabel}
              />
            </div>
          )}
        </div>

        <input
          ref={csvInputRef}
          type="file"
          accept=".csv"
          onChange={handleCsvUpload}
          className="hidden"
          disabled={csvUploading}
        />

        <div className="flex min-h-[44px] items-center gap-3 px-6 py-2 text-xs text-gray-500 dark:text-gray-400">
          <label className="inline-flex flex-none cursor-pointer items-center gap-2 whitespace-nowrap">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              onChange={handleSelectAll}
              className="h-4 w-4 rounded accent-[#5B3BEA]"
            />
            {selectedContacts.size > 0
              ? t('ctSelectedCount', { count: selectedContacts.size })
              : t('ctSelectHint')}
          </label>
          {selectedContacts.size > 0 && (
            <div className="ml-auto flex flex-none items-center gap-1.5 whitespace-nowrap">
              <button type="button" onClick={() => handleAddToBulk(Array.from(selectedContacts))} className="inline-flex items-center gap-1 rounded-full bg-[#5B3BEA] px-3 py-1 font-medium text-white hover:bg-[#4A2BC9]">
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {t('ctAddToBulk')}
              </button>
              {canUpdateContact && (
                <button type="button" onClick={() => setShowBatchOperations(true)} className="inline-flex items-center gap-1 rounded-full border border-gray-200 px-3 py-1 font-medium text-gray-700 hover:border-[#5B3BEA] dark:border-gray-600 dark:text-gray-200">
                  <Tags className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('ctTagSelected')}
                </button>
              )}
              {canDeleteContact && (
                <button type="button" onClick={handleDeleteSelectedContacts} aria-label={t('ctDeleteSelected')} title={t('ctDeleteSelected')} className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full border border-gray-200 text-[#B42318] hover:border-red-300 dark:border-gray-600 dark:text-red-300">
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={clearSelection} aria-label={t('ctClearSelection')} className="rounded-full p-1 hover:bg-gray-100 dark:hover:bg-gray-700">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        <OtherContactsNotice count={othersCount} showing={showOthers} onChange={setShowOthers} className="px-6 pb-2" />
        {canSyncContacts && notImported > 0 && (
          <p className="px-6 pb-2 text-xs text-gray-600 dark:text-gray-300">
            {t('ocNotImported', { count: notImported })} {t('ocWho')}{' '}
            <button type="button" disabled={importing} onClick={importOthers}
              className="font-medium text-[#4A2BC9] underline disabled:opacity-50 dark:text-[#B9A8FF]">
              {t('ocImport')}
            </button>
          </p>
        )}

        {showBatchOperations && (
          <div className="px-6 pb-2">
            <BatchOperationsPanel
              selectedCount={selectedContacts.size}
              customTags={customTags}
              tagColors={tagColors}
              whatsappLabels={whatsappLabels}
              batchOperationType={batchOperationType}
              batchOperationMode={batchOperationMode}
              batchSelectedTags={batchSelectedTags}
              batchSelectedLabels={batchSelectedLabels}
              batchProcessing={batchProcessing}
              onClose={() => setShowBatchOperations(false)}
              onTypeChange={(type) => {
                setBatchOperationType(type);
                setBatchSelectedTags([]);
                setBatchSelectedLabels([]);
              }}
              onModeChange={setBatchOperationMode}
              onTagToggle={(tag) => {
                if (batchSelectedTags.includes(tag)) {
                  setBatchSelectedTags(batchSelectedTags.filter(x => x !== tag));
                } else {
                  setBatchSelectedTags([...batchSelectedTags, tag]);
                }
              }}
              onLabelToggle={(labelId) => {
                if (batchSelectedLabels.includes(labelId)) {
                  setBatchSelectedLabels(batchSelectedLabels.filter(id => id !== labelId));
                } else {
                  setBatchSelectedLabels([...batchSelectedLabels, labelId]);
                }
              }}
              onExecute={handleBatchOperation}
            />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          {loading ? (
            <LoadingSpinner progress={syncProgress} status={syncStatus} />
          ) : filteredContacts.length > 0 ? (
            <>
              <ul className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2 xl:grid-cols-3">
                {paginatedItems.map(contact => (
                  <ContactRow
                    key={contact.id}
                    contact={contact}
                    active={contact.id === activeId}
                    selected={selectedContacts.has(contact.id)}
                    tagColors={tagColors}
                    labelsById={labelsById}
                    onOpen={(c) => openContact(c)}
                    onToggleSelect={(c) => selectContact(c.contactInfo?.isManual, c.id)}
                    onOpenChat={(c) => handleSendMessage(c)}
                    onViewCalls={(c) => openContact(c, 'calls')}
                    onEdit={canUpdateContact ? (c) => openEditor(c) : undefined}
                    onDelete={canDeleteContact ? (c) => handleDeleteContact(c) : undefined}
                    t={t}
                  />
                ))}
              </ul>
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                startItem={startItem}
                endItem={endItem}
                totalItems={filteredContacts.length}
                onPageChange={goToPage}
                onPrevPage={prevPage}
                onNextPage={nextPage}
              />
            </>
          ) : (
            <EmptyState
              searchTerm={searchTerm}
              onAddContact={canCreateContact ? () => setShowAddModal(true) : undefined}
              t={t}
            />
          )}
        </div>
      </div>

      {activeContact && (
        <div
          className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden"
          onClick={() => setActiveId(null)}
          aria-hidden="true"
        />
      )}
      {activeContact && (
      <aside
        className="absolute inset-y-0 right-0 z-30 flex w-[400px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
        aria-label={t('ctDetails')}
      >
        <ContactDetail
          contact={activeContact}
          tagColors={tagColors}
          calls={history.calls}
          todos={history.todos}
          syncState={activeContact ? messageSyncHook.getSyncState(activeContact.id) : null}
          uploadInfo={uploadInfo?.contactId === activeId ? uploadInfo : null}
          canUpdate={canUpdateContact}
          canDelete={canDeleteContact}
          canSyncMessages={canSyncContacts && cloudSyncOn}
          onClose={() => setActiveId(null)}
          closeOnEscape={!editingContact && !showAddModal && !showGroupMembersModal && !showCsvConfirm}
          initialHistoryTab={detailTab.tab}
          historyTabKey={detailTab.request}
          onOpenChat={(c) => handleSendMessage(c)}
          onAddToBulk={handleAddToBulk}
          onEdit={(c) => openEditor(c)}
          onTogglePin={handleTogglePin}
          onViewGroupMembers={handleViewGroupMembers}
          onSyncMessages={messageSyncHook.startSync}
          onCancelSync={messageSyncHook.cancelSync}
          onDelete={async (c) => {
            await handleDeleteContact(c);
          }}
          t={t}
        />
      </aside>
      )}

      <CsvUploadModal
        isOpen={showCsvConfirm}
        csvData={csvData}
        csvUploading={csvUploading}
        csvUploadProgress={csvUploadProgress}
        onClose={cancelCsvUpload}
        onConfirm={confirmCsvUpload}
      />

      {showAddModal && (
        <ContactModal
          contact={null}
          customTags={customTags}
          whatsappLabels={whatsappLabels}
          contactService={contactService}
          showAlert={showAlert}
          onClose={() => setShowAddModal(false)}
          onSave={() => {
            loadContacts();
            setShowAddModal(false);
          }}
          onAssignLabels={assignLabelsToContact}
          onAddTag={addTag}
        />
      )}

      {editingContact && (
        <ContactModal
          contact={editingContact}
          customTags={customTags}
          whatsappLabels={whatsappLabels}
          contactService={contactService}
          showAlert={showAlert}
          onClose={() => setEditingContact(null)}
          onSave={() => {
            loadContacts();
            setEditingContact(null);
          }}
          onAssignLabels={assignLabelsToContact}
          onAddTag={addTag}
        />
      )}

      <GroupMembersModal
        isOpen={showGroupMembersModal}
        groupContact={selectedGroupContact}
        members={groupMembers}
        loading={loadingGroupMembers}
        failed={groupMembersFailed}
        onRetry={() => handleViewGroupMembers(selectedGroupContact)}
        onClose={closeGroupMembersModal}
      />
    </div>
  );
};

export default Contacts;
