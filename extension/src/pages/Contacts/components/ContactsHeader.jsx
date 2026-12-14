import React from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';

/**
 * ContactsHeader Component
 * Displays page title and add contact button
 *
 * @param {Function} onAddContact - Handler for add contact button
 */
const ContactsHeader = ({ onAddContact, canAddContact = true }) => {
  const { t } = useTranslation();

  return (
    <div className="flex justify-between items-center mb-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {t('contacts')}
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          {t('contactsDescription')}
        </p>
      </div>
      {canAddContact && (
        <button
          onClick={onAddContact}
          className="btn-primary flex items-center"
        >
          <Plus size={16} className="mr-2" title={t('addContact')} />
          {t('addContact')}
        </button>
      )}
    </div>
  );
};

export default ContactsHeader;
