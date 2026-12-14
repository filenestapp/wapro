import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { sortContactsByPriority, filterContactsByCED } from '../../../utils/contactSortFilter';

/**
 * Custom hook for managing contact filters and pagination
 * Handles tags, labels, birthday filters, CED filters, search, and pagination
 * PERFORMANCE: Includes 300ms search debouncing to reduce filter operations
 */
export const useContactFilters = (contacts, groups, activeTab) => {
  const [contactSearch, setContactSearch] = useState('');
  const [debouncedContactSearch, setDebouncedContactSearch] = useState('');
  const [selectedContacts, setSelectedContacts] = useState(new Set());
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const debounceTimeoutRef = useRef(null);

  // Filter states
  const [selectedTags, setSelectedTags] = useState(['ALL']);
  const [selectedLabels, setSelectedLabels] = useState([]);
  const [selectedBirthdayFilter, setSelectedBirthdayFilter] = useState(null);
  const [enableCedFilter, setEnableCedFilter] = useState(false);
  const [cedFilterDays, setCedFilterDays] = useState(90);
  const [isTagsFilterExpanded, setIsTagsFilterExpanded] = useState(true);
  const [isLabelsFilterExpanded, setIsLabelsFilterExpanded] = useState(true);
  const [isBirthdayFilterExpanded, setIsBirthdayFilterExpanded] = useState(true);

  // Pagination
  const [contactPage, setContactPage] = useState(1);
  const [contactsPerPage] = useState(20);

  // Debounce search input to reduce filtering frequency (300ms delay)
  useEffect(() => {
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    debounceTimeoutRef.current = setTimeout(() => {
      setDebouncedContactSearch(contactSearch);
    }, 300);

    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, [contactSearch]);

  // Birthday helper functions
  const isBirthdayToday = useCallback((birthday) => {
    if (!birthday) return false;
    const today = new Date();
    const bday = new Date(birthday);
    return today.getMonth() === bday.getMonth() && today.getDate() === bday.getDate();
  }, []);

  const isBirthdayThisWeek = useCallback((birthday) => {
    if (!birthday) return false;
    const today = new Date();
    const bday = new Date(birthday);
    const dayOfYear = (date) => {
      const start = new Date(date.getFullYear(), 0, 0);
      const diff = date - start;
      const oneDay = 1000 * 60 * 60 * 24;
      return Math.floor(diff / oneDay);
    };

    const todayDayOfYear = dayOfYear(today);
    const bdayDayOfYear = dayOfYear(new Date(today.getFullYear(), bday.getMonth(), bday.getDate()));

    return Math.abs(bdayDayOfYear - todayDayOfYear) <= 7;
  }, []);

  const isBirthdayThisMonth = useCallback((birthday) => {
    if (!birthday) return false;
    const today = new Date();
    const bday = new Date(birthday);
    return today.getMonth() === bday.getMonth();
  }, []);

  const getDaysUntilBirthday = useCallback((birthday) => {
    if (!birthday) return 0;
    const today = new Date();
    const bday = new Date(birthday);
    const thisYearBday = new Date(today.getFullYear(), bday.getMonth(), bday.getDate());

    if (thisYearBday < today) {
      thisYearBday.setFullYear(today.getFullYear() + 1);
    }

    const diffTime = thisYearBday - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays;
  }, []);

  // Get available tags and labels
  const availableTags = useMemo(() => {
    const currentContacts = activeTab === 'personal' ? contacts : groups;
    const tags = new Set();
    currentContacts.forEach(contact => {
      contact.customData?.customTags?.forEach(tag => tags.add(tag));
    });
    return Array.from(tags);
  }, [contacts.length, groups.length, activeTab]); // Optimize: use lengths instead of array references

  const availableLabels = useMemo(() => {
    const currentContacts = activeTab === 'personal' ? contacts : groups;
    const labelMap = new Map(); // Use Map to avoid duplicates and preserve original objects

    currentContacts.forEach(contact => {
      contact.contactInfo?.labels?.forEach(label => {
        const labelId = label.id || label;
        if (!labelMap.has(labelId)) {
          labelMap.set(labelId, label);
        }
      });
    });
    return Array.from(labelMap.values());
  }, [contacts.length, groups.length, activeTab]); // Optimize: use lengths instead of array references

  // Filter contacts
  const filteredContacts = useMemo(() => {
    let currentContacts = activeTab === 'personal'
      ? contacts.filter(c => {
          if (c.id === '0@c.us') return false;
          const contactServer = c.contactInfo?.id?.server || c.id?.split('@')[1] || 'c.us';
          return contactServer === 'c.us' && !c.contactInfo?.isGroup;
        })
      : groups;

    // Apply search filter (using debounced search term)
    if (debouncedContactSearch) {
      const searchLower = debouncedContactSearch.toLowerCase();
      currentContacts = currentContacts.filter(contact => {
        const name = (contact.contactInfo?.name || contact.contactInfo?.formattedName || '').toLowerCase();
        const phone = (contact.contactInfo?.phone || contact.id || '').toLowerCase();
        return name.includes(searchLower) || phone.includes(searchLower);
      });
    }

    // Apply tag filter
    if (!selectedTags.includes('ALL') && selectedTags.length > 0) {
      currentContacts = currentContacts.filter(contact =>
        contact.customData?.customTags?.some(tag => selectedTags.includes(tag))
      );
    }

    // Apply label filter
    if (selectedLabels.length > 0) {
      currentContacts = currentContacts.filter(contact =>
        contact.contactInfo?.labels?.some(label => {
          const labelId = label.id || label;
          return selectedLabels.includes(labelId);
        })
      );
    }

    // Apply birthday filter
    if (selectedBirthdayFilter) {
      currentContacts = currentContacts.filter(contact => {
        const birthday = contact.customData?.birthday;
        switch (selectedBirthdayFilter) {
          case 'TODAY':
            return isBirthdayToday(birthday);
          case 'THIS_WEEK':
            return isBirthdayThisWeek(birthday);
          case 'THIS_MONTH':
            return isBirthdayThisMonth(birthday);
          default:
            return true;
        }
      });
    }

    // Apply show selected only filter
    if (showSelectedOnly) {
      currentContacts = currentContacts.filter(contact =>
        selectedContacts.has(contact.id)
      );
    }

    // Apply CED filter
    currentContacts = filterContactsByCED(currentContacts, {
      enableCedFilter,
      cedFilterDays
    });

    // Sort by priority: pin > ced (asc) > preview timestamp (desc) > hasChat > others
    currentContacts = sortContactsByPriority(currentContacts);

    return currentContacts;
  }, [
    contacts,
    groups,
    activeTab,
    debouncedContactSearch,
    selectedTags,
    selectedLabels,
    selectedBirthdayFilter,
    showSelectedOnly,
    enableCedFilter,
    cedFilterDays,
    selectedContacts
  ]);

  // Pagination
  const totalContactPages = Math.ceil(filteredContacts.length / contactsPerPage);
  const startContactItem = (contactPage - 1) * contactsPerPage + 1;
  const endContactItem = Math.min(contactPage * contactsPerPage, filteredContacts.length);
  const paginatedContacts = filteredContacts.slice(
    (contactPage - 1) * contactsPerPage,
    contactPage * contactsPerPage
  );

  const handleContactPageChange = useCallback((page) => {
    setContactPage(page);
  }, []);

  const handleContactPrevPage = useCallback(() => {
    setContactPage(prev => Math.max(1, prev - 1));
  }, []);

  const handleContactNextPage = useCallback(() => {
    setContactPage(prev => Math.min(totalContactPages, prev + 1));
  }, [totalContactPages]);

  // Contact selection
  const handleContactToggle = useCallback((contactId) => {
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

  const handleSelectAll = useCallback(() => {
    if (selectedContacts.size === filteredContacts.length && filteredContacts.length > 0) {
      setSelectedContacts(new Set());
    } else {
      setSelectedContacts(new Set(filteredContacts.map(c => c.id)));
    }
  }, [filteredContacts, selectedContacts.size]);

  const clearSelection = useCallback(() => {
    setSelectedContacts(new Set());
  }, []);

  return {
    // Search and filters
    contactSearch,
    setContactSearch,
    selectedContacts,
    setSelectedContacts,
    showSelectedOnly,
    setShowSelectedOnly,

    // Filter states
    selectedTags,
    selectedLabels,
    selectedBirthdayFilter,
    enableCedFilter,
    setEnableCedFilter,
    cedFilterDays,
    setCedFilterDays,
    isTagsFilterExpanded,
    isLabelsFilterExpanded,
    isBirthdayFilterExpanded,
    setSelectedTags,
    setSelectedLabels,
    setSelectedBirthdayFilter,
    setIsTagsFilterExpanded,
    setIsLabelsFilterExpanded,
    setIsBirthdayFilterExpanded,

    // Available options
    availableTags,
    availableLabels,

    // Filtered and paginated data
    filteredContacts,
    paginatedContacts,

    // Pagination
    contactPage,
    totalContactPages,
    startContactItem,
    endContactItem,
    handleContactPageChange,
    handleContactPrevPage,
    handleContactNextPage,

    // Birthday helpers
    isBirthdayToday,
    isBirthdayThisWeek,
    isBirthdayThisMonth,
    getDaysUntilBirthday,

    // Contact selection
    handleContactToggle,
    handleSelectAll,
    clearSelection
  };
};
