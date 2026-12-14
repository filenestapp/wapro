import React from 'react';
import Modal from '../../../components/ui/Modal';

const CredentialModal = ({
  t,
  isOpen,
  onClose,
  onSubmit,
  formData,
  onFieldChange,
  editingCredential,
}) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title={editingCredential ? t('editCredential') : t('addCredential')}
    size="md"
    footer={
      <div className="flex gap-3">
        <button type="button" onClick={onClose} className="btn-secondary flex-1">
          {t('cancel')}
        </button>
        <button type="button" onClick={onSubmit} className="btn-primary flex-1">
          {editingCredential ? t('save') : t('add')}
        </button>
      </div>
    }
  >
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('credentialName')} *
        </label>
        <input
          type="text"
          value={formData.name}
          onChange={(e) => onFieldChange('name', e.target.value)}
          className="input-field w-full"
          placeholder={t('enterCredentialName')}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('credentialType')} *
        </label>
        <select
          value={formData.type}
          onChange={(e) => onFieldChange('type', e.target.value)}
          className="input-field w-full"
        >
          <option value="basic">{t('basicAuth')}</option>
          <option value="bearer">{t('bearerToken')}</option>
          <option value="apiKey">{t('apiKey')}</option>
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('credentialDescription')}
        </label>
        <textarea
          value={formData.description}
          onChange={(e) => onFieldChange('description', e.target.value)}
          className="input-field w-full"
          placeholder={t('enterDescription')}
          rows={2}
        />
      </div>

      {formData.type === 'basic' && (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('username')} *
            </label>
            <input
              type="text"
              value={formData.username}
              onChange={(e) => onFieldChange('username', e.target.value)}
              className="input-field w-full"
              placeholder={t('enterUsername')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('password')} *
            </label>
            <input
              type="password"
              value={formData.password}
              onChange={(e) => onFieldChange('password', e.target.value)}
              className="input-field w-full"
              placeholder={t('enterPassword')}
            />
          </div>
        </>
      )}

      {formData.type === 'bearer' && (
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('token')} *
          </label>
          <textarea
            value={formData.token}
            onChange={(e) => onFieldChange('token', e.target.value)}
            className="input-field w-full font-mono"
            placeholder={t('enterToken')}
            rows={3}
          />
        </div>
      )}

      {formData.type === 'apiKey' && (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('keyName')} *
            </label>
            <input
              type="text"
              value={formData.apiKeyName}
              onChange={(e) => onFieldChange('apiKeyName', e.target.value)}
              className="input-field w-full"
              placeholder={t('enterKeyName')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('keyValue')} *
            </label>
            <input
              type="password"
              value={formData.apiKeyValue}
              onChange={(e) => onFieldChange('apiKeyValue', e.target.value)}
              className="input-field w-full font-mono"
              placeholder={t('enterKeyValue')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('keyLocation')} *
            </label>
            <select
              value={formData.apiKeyLocation}
              onChange={(e) => onFieldChange('apiKeyLocation', e.target.value)}
              className="input-field w-full"
            >
              <option value="header">{t('header')}</option>
              <option value="query">{t('query')}</option>
            </select>
          </div>
        </>
      )}
    </div>
  </Modal>
);

export default CredentialModal;
