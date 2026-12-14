import React from 'react';
import { Edit2, Trash2, Key, Lock, Shield, Eye, EyeOff } from 'lucide-react';
import { getCredentialTypeLabel } from '../utils/credentialHelpers';

const CredentialCard = ({
  credential,
  t,
  onEdit,
  onDelete,
  showPasswords,
  togglePasswordVisibility,
  canUpdate = true,
}) => {
  const renderCredentialIcon = () => {
    switch (credential.type) {
      case 'basic':
        return <Lock size={16} className="text-blue-500" />;
      case 'bearer':
        return <Shield size={16} className="text-green-500" />;
      case 'apiKey':
      default:
        return <Key size={16} className="text-purple-500" />;
    }
  };

  const maskedValue = (value, length = 8) => (showPasswords[credential.id] ? value : '•'.repeat(length));

  return (
    <div className="card hover:shadow-lg transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-2">
            {renderCredentialIcon()}
            <h3 className="font-semibold text-gray-900 dark:text-gray-100">
              {credential.name}
            </h3>
            <span className="px-2 py-1 text-xs rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
              {getCredentialTypeLabel(t, credential.type)}
            </span>
          </div>
          {credential.description && (
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              {credential.description}
            </p>
          )}
          <div className="space-y-2 text-sm">
            {credential.type === 'basic' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 dark:text-gray-400 w-24">{t('username')}:</span>
                  <span className="text-gray-900 dark:text-gray-100">{credential.username}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 dark:text-gray-400 w-24">{t('password')}:</span>
                  <span className="text-gray-900 dark:text-gray-100 font-mono">
                    {maskedValue(credential.password || '')}
                  </span>
                  <button
                    onClick={() => togglePasswordVisibility(credential.id)}
                    className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showPasswords[credential.id] ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </>
            )}

            {credential.type === 'bearer' && (
              <div className="flex items-center gap-2">
                <span className="text-gray-500 dark:text-gray-400 w-24">{t('token')}:</span>
                <span className="text-gray-900 dark:text-gray-100 font-mono">
                  {maskedValue(credential.token || '', 16)}
                </span>
                <button
                  onClick={() => togglePasswordVisibility(credential.id)}
                  className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  {showPasswords[credential.id] ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            )}

            {credential.type === 'apiKey' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 dark:text-gray-400 w-24">{t('keyName')}:</span>
                  <span className="text-gray-900 dark:text-gray-100">{credential.apiKeyName}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 dark:text-gray-400 w-24">{t('keyValue')}:</span>
                  <span className="text-gray-900 dark:text-gray-100 font-mono">
                    {maskedValue(credential.apiKeyValue || '', 16)}
                  </span>
                  <button
                    onClick={() => togglePasswordVisibility(credential.id)}
                    className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showPasswords[credential.id] ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 dark:text-gray-400 w-24">{t('keyLocation')}:</span>
                  <span className="text-gray-900 dark:text-gray-100">{t(credential.apiKeyLocation)}</span>
                </div>
              </>
            )}
          </div>
        </div>
        {canUpdate && (
          <div className="flex gap-2 ml-4">
            <button
              onClick={() => onEdit(credential)}
              className="p-2 text-gray-600 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 transition-colors"
              title={t('editCredential')}
            >
              <Edit2 size={18} />
            </button>
            <button
              onClick={() => onDelete(credential.id)}
              className="p-2 text-gray-600 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 transition-colors"
              title={t('deleteCredential')}
            >
              <Trash2 size={18} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default CredentialCard;
