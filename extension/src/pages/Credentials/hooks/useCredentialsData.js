import { useCallback, useEffect, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { credentialService } from '../../../services/credentialService';

export const useCredentialsData = (t, showAlert, showConfirm) => {
  const [credentials, setCredentials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showPasswords, setShowPasswords] = useState({});

  const loadCredentials = useCallback(async () => {
    try {
      setLoading(true);
      const creds = await credentialService.getAllCredentials();
      setCredentials(creds);
    } catch (error) {
      debugLogger.error('Failed to load credentials:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCredentials();
  }, [loadCredentials]);

  const addCredential = useCallback(async (payload) => {
    try {
      const newCredential = await credentialService.addCredential(payload);
      const added = await credentialService.getCredential(newCredential.id);
      setCredentials(prev => [...prev, added]);
      showAlert({
        title: t('success'),
        message: t('credentialAdded'),
        type: 'success'
      });
      return true;
    } catch (error) {
      debugLogger.error('Failed to add credential:', error);
      showAlert({
        title: t('error'),
        message: t('failedToAddCredential'),
        type: 'error'
      });
      return false;
    }
  }, [showAlert, t]);

  const updateCredential = useCallback(async (id, payload) => {
    try {
      await credentialService.updateCredential(id, payload);
      const updated = await credentialService.getCredential(id);
      setCredentials(prev => prev.map(c => c.id === id ? updated : c));
      showAlert({
        title: t('success'),
        message: t('credentialUpdated'),
        type: 'success'
      });
      return true;
    } catch (error) {
      debugLogger.error('Failed to update credential:', error);
      showAlert({
        title: t('error'),
        message: t('failedToUpdateCredential'),
        type: 'error'
      });
      return false;
    }
  }, [showAlert, t]);

  const deleteCredential = useCallback(async (id) => {
    const confirmed = await showConfirm({
      title: t('confirmDeleteCredential'),
      message: t('confirmDeleteCredentialMessage') || 'This credential will be permanently deleted. Continue?',
      type: 'danger',
      confirmText: t('delete') || 'Delete',
      cancelText: t('cancel') || 'Cancel'
    });

    if (!confirmed) {
      return false;
    }

    try {
      await credentialService.deleteCredential(id);
      setCredentials(prev => prev.filter(c => c.id !== id));
      showAlert({
        title: t('success'),
        message: t('credentialDeleted'),
        type: 'success'
      });
      return true;
    } catch (error) {
      debugLogger.error('Failed to delete credential:', error);
      showAlert({
        title: t('error'),
        message: t('failedToDeleteCredential'),
        type: 'error'
      });
      return false;
    }
  }, [showAlert, showConfirm, t]);

  const togglePasswordVisibility = useCallback((id) => {
    setShowPasswords(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  }, []);

  return {
    credentials,
    loading,
    showPasswords,
    togglePasswordVisibility,
    addCredential,
    updateCredential,
    deleteCredential,
  };
};

export default useCredentialsData;
