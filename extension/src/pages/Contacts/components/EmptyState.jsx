import React from 'react';
import { Plus } from 'lucide-react';
import EmptyStateUniversal from '../../../components/ui/EmptyState';

/**
 * Contacts EmptyState Component
 * Wrapper around the universal EmptyState with Contacts-specific defaults
 *
 * @param {string} searchTerm - Current search term
 * @param {Function} onAddContact - Handler for add contact button
 * @param {Function} t - Translation function
 * @param {Object} props - Additional props to pass to universal component
 */
const EmptyState = ({ searchTerm, onAddContact, t, ...props }) => {
  return (
    <EmptyStateUniversal
      type={searchTerm ? 'search' : 'contacts'}
      searchTerm={searchTerm}
      onAction={onAddContact}
      showAction={true}
      size="md"
      actionText={t('addContact')}
      {...props}
    />
  );
};

export default EmptyState;
