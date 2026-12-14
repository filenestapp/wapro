import { useCallback, useState } from 'react';
import {
  initialFormState,
  buildFormStateFromCredential,
} from '../utils/credentialHelpers';

export const useCredentialModal = (t, showAlert) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCredential, setEditingCredential] = useState(null);
  const [formData, setFormData] = useState({ ...initialFormState });

  const openCreateModal = useCallback(() => {
    setEditingCredential(null);
    setFormData({ ...initialFormState });
    setIsModalOpen(true);
  }, []);

  const openEditModal = useCallback((credential) => {
    setEditingCredential(credential);
    setFormData(buildFormStateFromCredential(credential));
    setIsModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    setIsModalOpen(false);
  }, []);

  const handleFieldChange = useCallback((field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  }, []);

  const validateForm = useCallback(() => {
    if (!formData.name.trim()) {
      showAlert({
        title: t('validationError') || 'Validation Error',
        message: t('credentialNameRequired'),
        type: 'error'
      });
      return false;
    }

    if (formData.type === 'basic') {
      if (!formData.username.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('usernameRequired'),
          type: 'error'
        });
        return false;
      }
      if (!formData.password.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('passwordRequired'),
          type: 'error'
        });
        return false;
      }
    } else if (formData.type === 'bearer') {
      if (!formData.token.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('tokenRequired'),
          type: 'error'
        });
        return false;
      }
    } else if (formData.type === 'apiKey') {
      if (!formData.apiKeyName.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('keyNameRequired'),
          type: 'error'
        });
        return false;
      }
      if (!formData.apiKeyValue.trim()) {
        showAlert({
          title: t('validationError') || 'Validation Error',
          message: t('keyValueRequired'),
          type: 'error'
        });
        return false;
      }
    }

    return true;
  }, [formData, showAlert, t]);

  return {
    isModalOpen,
    editingCredential,
    formData,
    openCreateModal,
    openEditModal,
    closeModal,
    handleFieldChange,
    validateForm,
  };
};

export default useCredentialModal;
