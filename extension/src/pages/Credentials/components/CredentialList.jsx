import React from 'react';
import { Key } from 'lucide-react';
import CredentialCard from './CredentialCard';

const CredentialList = ({
  credentials,
  searchTerm,
  t,
  onEdit,
  onDelete,
  showPasswords,
  togglePasswordVisibility,
  canUpdate = true,
}) => (
  <>
    {credentials.length === 0 ? (
      <div className="card text-center py-12">
        <Key size={48} className="mx-auto text-gray-400 mb-4" />
        <p className="text-gray-600 dark:text-gray-400">
          {searchTerm ? t('noMatchingEntries') : t('noCredentials')}
        </p>
      </div>
    ) : (
      <div className="grid gap-4">
        {credentials.map(credential => (
          <CredentialCard
            key={credential.id}
            credential={credential}
            t={t}
            onEdit={onEdit}
            onDelete={onDelete}
            showPasswords={showPasswords}
            togglePasswordVisibility={togglePasswordVisibility}
            canUpdate={canUpdate}
          />
        ))}
      </div>
    )}
  </>
);

export default CredentialList;
