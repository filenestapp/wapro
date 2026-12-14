import React, { useState, useEffect, useRef } from 'react';
import { debugLogger } from '../../utils/debug';
import { useTranslation } from '../../hooks/useTranslation';
import { contactService } from '../../services/contactService';
import whatsappService from '../../services/whatsapp';
import { useNotification } from '../../contexts/NotificationContext';
import Modal from '../../components/ui/Modal';

// Import custom hooks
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

// Import child components
import ContactCard from './components/ContactCard';
import ContactsHeader from './components/ContactsHeader';
import ContactsTabs from './components/ContactsTabs';
import TagManager from './components/TagManager';
import LabelManager from './components/LabelManager';
import ActionsBar from './components/ActionsBar';
import LoadingSpinner from './components/LoadingSpinner';
import EmptyState from './components/EmptyState';
import Pagination from './components/Pagination';
import ContactModal from './components/ContactModal';
import BatchOperationsPanel from './components/BatchOperationsPanel';
import GroupMembersModal from './components/GroupMembersModal';
import CsvUploadModal from './components/CsvUploadModal';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

/**
 * Refactored Contacts Page
 *
 * This is a modular version of the original 3000+ line component.
 * All business logic has been extracted into custom hooks.
 * UI components will be extracted into separate files.
 *
 * @component
 */
const Contacts = () => {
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
    contacts,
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

  const paginationHook = usePagination(filteredContacts, 10);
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

  const groupMembersHook = useGroupMembers(whatsappService, showAlert, t);
  const {
    showGroupMembersModal,
    selectedGroupContact,
    groupMembers,
    loadingGroupMembers,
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
  }, [searchTerm, selectedTag, selectedLabel, birthdayFilter, resetPage]);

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
    const handleOpenSettings = async (contactId, customData) => {
      debugLogger.log('[Contacts Page] Attempting to open settings for contact:', contactId);
      debugLogger.log('[Contacts Page] Total contacts:', contacts.length);

      // Find the contact by ID (async operation)
      const contact = await contactService.get(contactId);

      if (contact) {
        debugLogger.log('[Contacts Page] Contact found, opening modal:', contact);
        // Update contact's customData if provided
        if (customData && contact.customData !== customData) {
          contact.customData = customData;
        }
        // Open the contact modal for editing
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
        const { contactId, customData } = pendingSettings;
        const success = await handleOpenSettings(contactId, customData);
        if (success) {
          debugLogger.log('[Contacts Page] Pending settings opened successfully');
        }
      }
    };

    // Listen for openContactSettings event
    const handleEvent = async (event) => {
      const { contactId, customData } = event.detail || {};
      debugLogger.log('[Contacts Page] openContactSettings event received:', { contactId, customData });
      const success = await handleOpenSettings(contactId, customData);
      if (!success) {
        // If contact not found, store as pending and wait for contacts to load
        debugLogger.log('[Contacts Page] Storing as pending, waiting for contacts to load...');
        window.__pendingContactSettings = { contactId, customData };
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

  // Separate effect to check pending settings whenever contacts change
  useEffect(() => {
    const pendingSettings = window.__pendingContactSettings;
    if (pendingSettings && contacts.length > 0) {
      debugLogger.log('[Contacts Page] Contacts updated, checking pending settings...');
      const { contactId, customData } = pendingSettings;
      const contact = contacts.find(c => c.id === contactId);

      if (contact) {
        debugLogger.log('[Contacts Page] Contact found after contacts update, opening modal:', contact);
        if (customData && contact.customData !== customData) {
          contact.customData = customData;
        }
        setEditingContact(contact);
        // Clear the pending settings
        delete window.__pendingContactSettings;
      }
    }
  }, [contacts]);

  // Handler functions
  const handleDeleteContact = async (contact) => {
    if (!canDeleteContact) {
      showAlert({ title: t('error'), message: 'No permission', type: 'error' });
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
      showAlert({ title: t('error'), message: 'No permission', type: 'error' });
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
      showAlert({ title: t('error'), message: 'No permission', type: 'error' });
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
        showAlert({ title: 'Error', message: 'Failed to toggle pin status', type: 'error' });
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

      showAlert({ title: 'Success', message: `Contact ${isPin ? 'pinned' : 'unpinned'} successfully`, type: 'success' });
    } catch (error) {
      debugLogger.error('Failed to toggle pin:', error);
      showAlert({ title: 'Error', message: 'Failed to toggle pin status', type: 'error' });
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      {/* Header */}
      <ContactsHeader onAddContact={() => setShowAddModal(true)} canAddContact={canCreateContact} />

      {/* Server Tabs */}
      <ContactsTabs
        contactsByServer={contactsByServer}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      {/* Custom Tags Management */}
      <TagManager
        customTags={customTags}
        tagColors={tagColors}
        selectedTag={selectedTag}
        showTagManager={showTagManager}
        showTagSection={showTagSection}
        loadingTags={loadingTags}
        editingTag={editingTag}
        contactsByServer={contactsByServer}
        activeTab={activeTab}
        contacts={contacts}
        onAddTag={handleAddTag}
        onRenameTag={renameTag}
        onSetTagColor={setTagColor}
        onSelectTag={setSelectedTag}
        onToggleManager={() => setShowTagManager(!showTagManager)}
        onToggleSection={() => setShowTagSection(!showTagSection)}
        onLoadTags={loadCustomTags}
        setEditingTag={setEditingTag}
        setCustomTags={setCustomTags}
        setTagColors={setTagColors}
        setSelectedTag={setSelectedTag}
        setContacts={setContacts}
      />

      {/* WhatsApp Labels Management */}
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

      {/* Actions Bar (Search, Import/Export, Batch Operations) */}
      <ActionsBar
        searchTerm={searchTerm}
        activeTab={activeTab}
        selectedCount={selectedContacts.size}
        showSelectedOnly={showSelectedOnly}
        showManualOnly={showManualOnly}
        showSpamOnly={showSpamOnly}
        birthdayFilter={birthdayFilter}
        csvUploading={csvUploading}
        allSelected={selectedContacts.size === filteredContacts.length && filteredContacts.length > 0}
        enableCedFilter={enableCedFilter}
        cedFilterDays={cedFilterDays}
        onSearchChange={setSearchTerm}
        onExport={handleExportContacts}
        onCsvUpload={handleCsvUpload}
        onSync={syncWhatsAppContacts}
        onSelectAll={handleSelectAll}
        onClearSelection={clearSelection}
        onToggleBatchOps={() => setShowBatchOperations(!showBatchOperations)}
        onToggleShowSelected={() => setShowSelectedOnly(!showSelectedOnly)}
        onToggleShowManual={() => setShowManualOnly(!showManualOnly)}
        onToggleShowSpam={() => setShowSpamOnly(!showSpamOnly)}
        onSetBirthdayFilter={setBirthdayFilter}
        onToggleEnableCedFilter={() => setEnableCedFilter(!enableCedFilter)}
        onSetCedFilterDays={setCedFilterDays}
        canImport={canCreateContact || canUpdateContact}
        canSync={canSyncContacts}
        canBatchUpdate={canUpdateContact}
      />

      {/* Hidden CSV input reference */}
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv"
        onChange={handleCsvUpload}
        className="hidden"
        disabled={csvUploading}
      />

      {/* Batch Operations Panel */}
      {showBatchOperations && (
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
              setBatchSelectedTags(batchSelectedTags.filter(t => t !== tag));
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
      )}

      {/* Contacts Grid */}
      {loading ? (
        <LoadingSpinner progress={syncProgress} status={syncStatus} />
      ) : filteredContacts.length > 0 ? (
        <>
          {/* Contact Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {paginatedItems.map(contact => (
              <ContactCard
                key={contact.id}
                contact={contact}
                isSelected={selectedContacts.has(contact.id)}
                tagColors={tagColors}
                onSelect={selectContact}
                onEdit={(contact) => setEditingContact(contact)}
                onSendMessage={handleSendMessage}
                onViewGroupMembers={handleViewGroupMembers}
                onDelete={handleDeleteContact}
                onTogglePin={handleTogglePin}
                syncState={messageSyncHook.getSyncState(contact.id)}
                onSyncMessages={messageSyncHook.startSync}
                onCancelSync={messageSyncHook.cancelSync}
                canUpdate={canUpdateContact}
                canDelete={canDeleteContact}
                canSyncMessages={canSyncContacts}
              />
            ))}
          </div>

          {/* Pagination */}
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

      {/* CSV Upload Modal */}
      <CsvUploadModal
        isOpen={showCsvConfirm}
        csvData={csvData}
        csvUploading={csvUploading}
        csvUploadProgress={csvUploadProgress}
        onClose={cancelCsvUpload}
        onConfirm={confirmCsvUpload}
      />

      {/* Contact Add/Edit Modals */}
      {showAddModal && (
        <ContactModal
          contact={null}
          contacts={contacts}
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
          contacts={contacts}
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

      {/* Group Members Modal */}
      <GroupMembersModal
        isOpen={showGroupMembersModal}
        groupContact={selectedGroupContact}
        members={groupMembers}
        loading={loadingGroupMembers}
        onClose={closeGroupMembersModal}
      />
    </div>
  );
};

export default Contacts;
