import React from 'react';
import Modal from '../../../components/ui/Modal';

const CredentialModal = ({
  t,
  isOpen,
  onClose,
  onSubmit,
  credentialFormData,
  setCredentialFormData,
}) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title={t('newCredential')}
    size="md"
    footer={
      <div className="flex gap-3">
        <button onClick={onClose} className="btn-secondary flex-1">
          {t('cancel')}
        </button>
        <button onClick={onSubmit} className="btn-primary flex-1">
          {t('create')}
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
          value={credentialFormData.name}
          onChange={(e) => setCredentialFormData(prev => ({ ...prev, name: e.target.value }))}
          className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
          placeholder={t('enterCredentialName')}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          {t('credentialType')} *
        </label>
        <select
          value={credentialFormData.type}
          onChange={(e) => setCredentialFormData(prev => ({ ...prev, type: e.target.value }))}
          className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
        >
          <option value="bearer">{t('bearerToken')}</option>
          <option value="basic">{t('basicAuth')}</option>
          <option value="apiKey">{t('apiKey')}</option>
        </select>
      </div>

      {credentialFormData.type === 'bearer' && (
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('token')} *
          </label>
          <textarea
            value={credentialFormData.token}
            onChange={(e) => setCredentialFormData(prev => ({ ...prev, token: e.target.value }))}
            className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded resize-none focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 font-mono"
            placeholder={t('enterToken')}
            rows={3}
          />
        </div>
      )}

      {credentialFormData.type === 'basic' && (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('username')} *
            </label>
            <input
              type="text"
              value={credentialFormData.username}
              onChange={(e) => setCredentialFormData(prev => ({ ...prev, username: e.target.value }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
              placeholder={t('enterUsername')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('password')} *
            </label>
            <input
              type="password"
              value={credentialFormData.password}
              onChange={(e) => setCredentialFormData(prev => ({ ...prev, password: e.target.value }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
              placeholder={t('enterPassword')}
            />
          </div>
        </>
      )}

      {credentialFormData.type === 'apiKey' && (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('apiKeyName')} *
            </label>
            <input
              type="text"
              value={credentialFormData.apiKeyName}
              onChange={(e) => setCredentialFormData(prev => ({ ...prev, apiKeyName: e.target.value }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100"
              placeholder="X-API-Key"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('apiKeyValue')} *
            </label>
            <input
              type="password"
              value={credentialFormData.apiKeyValue}
              onChange={(e) => setCredentialFormData(prev => ({ ...prev, apiKeyValue: e.target.value }))}
              className="w-full p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100 font-mono"
              placeholder={t('enterApiKeyValue')}
            />
          </div>
        </>
      )}
    </div>
  </Modal>
);

export default CredentialModal;
