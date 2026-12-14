import { useState, useCallback } from 'react';

/**
 * Custom hook for managing contact selection
 * Handles selection state and operations
 */
export const useContactSelection = () => {
  const [selectedContacts, setSelectedContacts] = useState(new Set());

  const selectContact = useCallback((isManual, contactId) => {
    setSelectedContacts(prev => {
      const newSelected = new Set(prev);
      if (newSelected.has(contactId)) {
        newSelected.delete(contactId);
      } else {
        newSelected.add(contactId);
      }
      return newSelected;
    });
  }, []);

  const selectAll = useCallback((filteredContacts) => {
    // If all contacts are already selected, clear selection
    // Otherwise, select all contacts
    const allContactIds = filteredContacts.map(c => c.id);
    setSelectedContacts(prev => {
      const allSelected = allContactIds.length > 0 
      && allContactIds.length === prev.size
      && allContactIds.every(id => prev.has(id));

      if (allSelected) {
        return new Set();
      } else {
        return new Set(allContactIds);
      }
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedContacts(new Set());
  }, []);

  const removeFromSelection = useCallback((contactIds) => {
    setSelectedContacts(prev => {
      const newSelected = new Set(prev);
      contactIds.forEach(id => newSelected.delete(id));
      return newSelected;
    });
  }, []);

  return {
    selectedContacts,
    setSelectedContacts,
    selectContact,
    selectAll,
    clearSelection,
    removeFromSelection,
  };
};
