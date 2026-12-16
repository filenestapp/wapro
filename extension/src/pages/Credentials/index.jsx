import React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { useNotification } from '../../contexts/NotificationContext';
import CredentialsHeader from './components/CredentialsHeader';
import CredentialsToolbar from './components/CredentialsToolbar';
import CredentialList from './components/CredentialList';
import CredentialModal from './components/CredentialModal';
import { useCredentialsData } from './hooks/useCredentialsData';
import { useCredentialSearch } from './hooks/useCredentialSearch';
import { useCredentialModal } from './hooks/useCredentialModal';
import { buildCredentialPayload } from './utils/credentialHelpers';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';

const Credentials = () => {
  const { t } = useTranslation();
  const { showAlert, showConfirm } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const canUpdateCredentials = hasOperation('credentials:update');

  const {
    credentials,
    loading,
    showPasswords,
    togglePasswordVisibility,
    addCredential,
    updateCredential,
    deleteCredential,
  } = useCredentialsData(t, showAlert, showConfirm);

  const {
    searchTerm,
    setSearchTerm,
    filteredCredentials,
  } = useCredentialSearch(credentials);

  const {
    isModalOpen,
    editingCredential,
    formData,
    openCreateModal,
    openEditModal,
    closeModal,
    handleFieldChange,
    validateForm,
  } = useCredentialModal(t, showAlert);

  const handleSubmit = async () => {
    if (!canUpdateCredentials) {
      showAlert({ title: t('error'), message: 'No permission', type: 'error' });
      return;
    }
    if (!validateForm()) {
      return;
    }

    const payload = buildCredentialPayload(formData);
    const success = editingCredential
      ? await updateCredential(editingCredential.id, payload)
      : await addCredential(payload);

    if (success) {
      closeModal();
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="theme-grape flex-1 overflow-y-auto bg-[#FAF9FF] p-6 dark:bg-gray-900">
      <CredentialsHeader
        title={t('credentials')}
        description={t('credentialsDescription')}
        onAdd={openCreateModal}
        t={t}
        canUpdate={canUpdateCredentials}
      />

      <CredentialsToolbar
        t={t}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
      />

      <CredentialList
        credentials={filteredCredentials}
        searchTerm={searchTerm}
        t={t}
        onEdit={openEditModal}
        onDelete={deleteCredential}
        showPasswords={showPasswords}
        togglePasswordVisibility={togglePasswordVisibility}
        canUpdate={canUpdateCredentials}
      />

      <CredentialModal
        t={t}
        isOpen={isModalOpen}
        onClose={closeModal}
        onSubmit={handleSubmit}
        formData={formData}
        onFieldChange={handleFieldChange}
        editingCredential={editingCredential}
      />
    </div>
  );
};

export default Credentials;
