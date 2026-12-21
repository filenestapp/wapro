import { useCallback, useEffect, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { credentialService } from '../../../services/credentialService';

const initialCredentialForm = {
  name: '',
  type: 'bearer',
  token: '',
  username: '',
  password: '',
  apiKeyName: '',
  apiKeyValue: ''
};

/**
 * Saved keys for web address steps. When `canRead` / `canCreate` are false nothing is read or
 * created, and loaded keys are dropped as soon as access goes away. Callers that pass no access
 * options (the Plugins page, which is itself gated) keep the previous behaviour.
 */
export const useCredentialManager = (t, { success, error, warning }, { canRead = true, canCreate = true } = {}) => {
  const [credentials, setCredentials] = useState([]);
  const [showCredentialModal, setShowCredentialModal] = useState(false);
  const [credentialFormData, setCredentialFormData] = useState({ ...initialCredentialForm });
  const canReadRef = useRef(canRead);
  canReadRef.current = canRead;

  const resetCredentialForm = useCallback(() => {
    setCredentialFormData({ ...initialCredentialForm });
  }, []);

  const loadCredentials = useCallback(async () => {
    if (!canRead) {
      setCredentials([]);
      return;
    }
    try {
      const creds = await credentialService.getAllCredentials();
      // Access may have been withdrawn while the list was loading.
      setCredentials(canReadRef.current ? creds : []);
    } catch (err) {
      debugLogger.error('Failed to load credentials:', err);
    }
  }, [canRead]);

  useEffect(() => {
    loadCredentials();
  }, [loadCredentials]);

  useEffect(() => {
    if (canCreate) return;
    setShowCredentialModal(false);
    setCredentialFormData({ ...initialCredentialForm });
  }, [canCreate]);

  const createCredential = useCallback(async () => {
    if (!canCreate) {
      warning(t('warning'), t('fpNoPermission'));
      return null;
    }
    if (!credentialFormData.name.trim()) {
      warning(t('warning'), t('credentialNameRequired'));
      return null;
    }

    if (credentialFormData.type === 'bearer' && !credentialFormData.token.trim()) {
      warning(t('warning'), t('tokenRequired'));
      return null;
    }

    if (credentialFormData.type === 'basic' && (
      !credentialFormData.username.trim() || !credentialFormData.password.trim()
    )) {
      warning(t('warning'), t('usernamePasswordRequired'));
      return null;
    }

    if (credentialFormData.type === 'apiKey' && (
      !credentialFormData.apiKeyName.trim() || !credentialFormData.apiKeyValue.trim()
    )) {
      warning(t('warning'), t('apiKeyRequired'));
      return null;
    }

    try {
      const credentialData = {
        name: credentialFormData.name,
        type: credentialFormData.type,
      };

      if (credentialFormData.type === 'bearer') {
        credentialData.token = credentialFormData.token;
      } else if (credentialFormData.type === 'basic') {
        credentialData.username = credentialFormData.username;
        credentialData.password = credentialFormData.password;
      } else if (credentialFormData.type === 'apiKey') {
        credentialData.apiKeyName = credentialFormData.apiKeyName;
        credentialData.apiKeyValue = credentialFormData.apiKeyValue;
        credentialData.apiKeyLocation = 'header';
      }

      const newCredential = await credentialService.addCredential(credentialData);
      await loadCredentials();
      setShowCredentialModal(false);
      resetCredentialForm();
      success(t('success'), t('credentialAdded'));
      return newCredential;
    } catch (err) {
      debugLogger.error('Failed to create credential:', err);
      error(t('error'), t('failedToAddCredential'));
      return null;
    }
  }, [canCreate, credentialFormData, error, loadCredentials, resetCredentialForm, success, t, warning]);

  return {
    credentials,
    loadCredentials,
    showCredentialModal,
    setShowCredentialModal,
    credentialFormData,
    setCredentialFormData,
    createCredential,
    resetCredentialForm,
  };
};

export default useCredentialManager;
