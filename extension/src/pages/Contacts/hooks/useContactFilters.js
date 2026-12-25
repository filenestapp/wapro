import { useState, useEffect, useCallback, useRef } from 'react';
import { isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth } from '../../../utils/functions';
import { getFilteredContact } from '../../../utils/common';
import { sortContactsByPriority, filterContactsByCED } from '../../../utils/contactSortFilter';
import { labelIdOf } from '../contactsModel';
import { isOwnContact } from '../../../utils/ownContacts';

/**
 * Custom hook for filtering and searching contacts
 * Handles search, tag filters, label filters, and sorting
 * PERFORMANCE: Includes 300ms search debouncing to reduce filter operations
 */
export const useContactFilters = (contactsByServer, activeTab, selectedTag, selectedLabel) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [filteredContacts, setFilteredContacts] = useState([]);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [othersCount, setOthersCount] = useState(0);
  const [showManualOnly, setShowManualOnly] = useState(false);
  const [showSpamOnly, setShowSpamOnly] = useState(false);
  const [birthdayFilter, setBirthdayFilter] = useState(null); // null, 'today', 'thisWeek', 'thisMonth'
  const [enableCedFilter, setEnableCedFilter] = useState(false);
  const [cedFilterDays, setCedFilterDays] = useState(90);
  const debounceTimeoutRef = useRef(null);

  // Debounce search input to reduce filtering frequency (300ms delay)
  useEffect(() => {
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    debounceTimeoutRef.current = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);

    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, [searchTerm]);

  const filterContacts = useCallback((selectedContactIds) => {
    let currentTabContacts = contactsByServer[activeTab] || [];

    // Apply tag filter
    if (selectedTag) {
      currentTabContacts = currentTabContacts.filter(contact =>
        contact.customData?.customTags?.includes(selectedTag)
      );
    }

    // Apply WhatsApp label filter
    if (selectedLabel != null && selectedLabel !== '') {
      const wanted = labelIdOf(selectedLabel);
      currentTabContacts = currentTabContacts.filter(contact => {
        const contactLabels = contact.contactInfo?.labels || [];
        return contactLabels.some(label => labelIdOf(label) === wanted);
      });
    }

    // Apply search filter (using debounced search term)
    if (debouncedSearchTerm) {
      currentTabContacts = getFilteredContact(currentTabContacts, debouncedSearchTerm);
    }

    // Apply CED filter
    currentTabContacts = filterContactsByCED(currentTabContacts, {
      enableCedFilter,
      cedFilterDays
    });

    // Sort by priority: pin > ced (asc) > preview timestamp (desc) > hasChat > others
    currentTabContacts = sortContactsByPriority(currentTabContacts);

    // Apply "show selected only" filter
    if (showSelectedOnly && selectedContactIds) {
      currentTabContacts = currentTabContacts.filter(contact => selectedContactIds.has(contact.id));
    }

    // Apply "show manual only" filter (non-WhatsApp contacts)
    if (showManualOnly) {
      currentTabContacts = currentTabContacts.filter(contact => contact.contactInfo?.isManual === true);
    }

    // Apply "show spam only" filter
    if (showSpamOnly) {
      currentTabContacts = currentTabContacts.filter(contact => contact.contactInfo?.spam === true);
    }

    // Apply birthday filter
    if (birthdayFilter === 'today') {
      currentTabContacts = currentTabContacts.filter(contact => {
        const birthday = contact?.customData?.birthday;
        return isBirthdayToday(birthday);
      });
    } else if (birthdayFilter === 'thisWeek') {
      currentTabContacts = currentTabContacts.filter(contact => {
        const birthday = contact?.customData?.birthday;
        return isBirthdayThisWeek(birthday);
      });
    } else if (birthdayFilter === 'thisMonth') {
      currentTabContacts = currentTabContacts.filter(contact => {
        const birthday = contact?.customData?.birthday;
        return isBirthdayThisMonth(birthday);
      });
    }

    // People that the user never had contact with are only listed when asked for. Selected ones are always listed.
    const others = showSelectedOnly ? [] : currentTabContacts.filter(contact => !isOwnContact(contact));
    setOthersCount(others.length);
    if (showOthers && !showSelectedOnly) currentTabContacts = others;
    else if (others.length) currentTabContacts = currentTabContacts.filter(isOwnContact);

    setFilteredContacts(currentTabContacts);
  }, [contactsByServer, activeTab, selectedTag, selectedLabel, debouncedSearchTerm, showSelectedOnly, showOthers, showManualOnly, showSpamOnly, birthdayFilter, enableCedFilter, cedFilterDays]);

  useEffect(() => {
    filterContacts();
  }, [filterContacts]);

  return {
    searchTerm,
    setSearchTerm,
    filteredContacts,
    showSelectedOnly,
    setShowSelectedOnly,
    showOthers,
    setShowOthers,
    othersCount,
    showManualOnly,
    setShowManualOnly,
    showSpamOnly,
    setShowSpamOnly,
    birthdayFilter,
    setBirthdayFilter,
    enableCedFilter,
    setEnableCedFilter,
    cedFilterDays,
    setCedFilterDays,
    filterContacts,
  };
};
