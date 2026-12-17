import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Search, Users, Upload, X, CheckCircle, ChevronDown, ChevronUp, Hash, Tag, Cake, Filter, Check, Pin, Calendar } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Switch from '../../../components/ui/Switch';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';
import { GetDisplayNameFromContact, isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth, getDaysUntilBirthday } from '../../../utils/functions';
import Pagination from '../../../components/ui/Pagination';
import { getFilteredContact } from '../../../utils/common';
import whatsappService from '../../../services/whatsapp';

/**
 * ContactSelector Component (Original UI from backup)
 * Original contact selector UI with exact styling and logic from backup file
 */
const ContactSelectorOriginal = ({
  activeTab,
  onTabChange,
  contacts,
  groups,
  paginatedContacts,
  filteredContacts,
  selectedContacts,
  contactSearch,
  onSearchChange,
  selectedTags,
  selectedLabels,
  selectedBirthdayFilter,
  enableCedFilter,
  cedFilterDays,
  showSelectedOnly,
  onShowSelectedOnlyChange,
  availableTags,
  availableLabels,
  tagColors,
  isTagsFilterExpanded,
  isLabelsFilterExpanded,
  isBirthdayFilterExpanded,
  onTagsChange,
  onLabelsChange,
  onBirthdayFilterChange,
  onEnableCedFilterChange,
  onCedFilterDaysChange,
  onTagsFilterToggle,
  onLabelsFilterToggle,
  onBirthdayFilterToggle,
  contactPage,
  totalContactPages,
  startContactItem,
  endContactItem,
  totalContacts,
  onPageChange,
  onPrevPage,
  onNextPage,
  onContactToggle,
  onSelectAll,
  onClose,
  isCollapsed,
  showPhoneInput,
  phoneInputText,
  isProcessingPhones,
  onPhoneInputToggle,
  onPhoneInputChange,
  onProcessPhones,
  onToggleCollapse,
  onCsvUpload,
  csvFileInputRef
}) => {
  const { t } = useTranslation();

  // Local state for filter visibility (default to hidden)
  const [allFiltersExpanded, setAllFiltersExpanded] = useState(false);
  const [whatsappLabels, setWhatsappLabels] = useState([]);
  const [hasCed, setHasCed] = useState(false);

  // Check hasCed setting on mount
  useEffect(() => {
    const checkHasCed = localStorage.getItem('hasCed') === 'true';
    setHasCed(checkHasCed);
  }, []);

  // Load WhatsApp labels on mount
  useEffect(() => {
    const loadWhatsAppLabels = async () => {
      try {
        const whatsappLabelsData = await whatsappService.request('GET_ALL_LABELS');
        debugLogger.log('ContactSelectorOriginal - Loaded WhatsApp labels:', whatsappLabelsData);
        debugLogger.log('ContactSelectorOriginal - WhatsApp labels sample:', whatsappLabelsData?.slice(0, 3));
        setWhatsappLabels(whatsappLabelsData || []);
      } catch (error) {
        debugLogger.error('ContactSelectorOriginal - Failed to load WhatsApp labels:', error);
      }
    };
    loadWhatsAppLabels();
  }, []);

  // Complete filtering logic from backup - handles all filters in one place
  const getDisplayContacts = useCallback(() => {
    let filtered = activeTab === 'personal' ? contacts : groups;

    // Filter personal contacts by serverName === 'Personal'
    if (activeTab === 'personal') {
      filtered = filtered.filter(contact => {
        // Exclude specific problematic contact
        if (contact.id === '0@c.us') return false;

        // Include contacts with serverName === 'Personal' (includes both c.us and lid)
        const serverName = contact.contactInfo?.serverName || contact.serverName;
        return serverName === 'Personal';
      });

      // Remove duplicate Me contacts - keep only one
      const meContacts = filtered.filter(contact => contact.contactInfo?.isMe);
      const otherContacts = filtered.filter(contact => !contact.contactInfo?.isMe);

      // Keep only the first Me contact to avoid duplicates
      const uniqueMe = meContacts.length > 0 ? [meContacts[0]] : [];

      filtered = [...uniqueMe, ...otherContacts];
    }

    // Apply "show selected only" filter first (from backup line 2986)
    if (showSelectedOnly) {
      filtered = filtered.filter(contact => selectedContacts.has(contact.id));
    }

    // Apply tag filter - skip if ALL is selected
    if (selectedTags.length > 0 && !selectedTags.includes('ALL')) {
      filtered = filtered.filter(contact =>
        contact.customData?.customTags?.some(tag => selectedTags.includes(tag))
      );
    }

    // Apply label filter
    if (selectedLabels.length > 0) {
      filtered = filtered.filter(contact =>
        contact.contactInfo?.labels?.some(label => selectedLabels.includes(label.id || label))
      );
    }

    // Apply birthday filter
    if (selectedBirthdayFilter) {
      filtered = filtered.filter(contact => {
        const birthday = contact.customData?.birthday;
        if (!birthday) return false;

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

    // Apply CED (Contract End Date) filter
    if (enableCedFilter && hasCed) {
      const now = new Date();
      const cutoffDate = new Date(now.getTime() + cedFilterDays * 24 * 60 * 60 * 1000);

      filtered = filtered.filter(contact => {
        const ced = contact.customData?.ced;
        if (!ced) return false;

        const contractEndDate = new Date(ced);
        // Include contacts whose CED is within the specified days from now (in the past)
        return contractEndDate <= cutoffDate && contractEndDate >= now;
      });
    }

    // Sort by pin priority first, then birthday priority, then by lastMessageTimestamp (desc)
    filtered = [...filtered].sort((a, b) => {
      // Priority 0: Pinned contacts first
      const aIsPinned = a?.contactInfo?.pin === true;
      const bIsPinned = b?.contactInfo?.pin === true;
      if (aIsPinned && !bIsPinned) return -1;
      if (!aIsPinned && bIsPinned) return 1;

      const aBirthday = a?.customData?.birthday;
      const bBirthday = b?.customData?.birthday;

      // Priority 1: Today's birthdays first
      const aIsBirthdayToday = isBirthdayToday(aBirthday);
      const bIsBirthdayToday = isBirthdayToday(bBirthday);
      if (aIsBirthdayToday && !bIsBirthdayToday) return -1;
      if (!aIsBirthdayToday && bIsBirthdayToday) return 1;

      // Priority 2: This week's birthdays
      const aIsBirthdayThisWeek = isBirthdayThisWeek(aBirthday);
      const bIsBirthdayThisWeek = isBirthdayThisWeek(bBirthday);
      if (aIsBirthdayThisWeek && !bIsBirthdayThisWeek) return -1;
      if (!aIsBirthdayThisWeek && bIsBirthdayThisWeek) return 1;

      // If both birthdays this week, sort by days until
      if (aIsBirthdayThisWeek && bIsBirthdayThisWeek) {
        const aDays = getDaysUntilBirthday(aBirthday);
        const bDays = getDaysUntilBirthday(bBirthday);
        if (aDays !== bDays) return aDays - bDays;
      }

      // Priority 3: Sort by lastMessageTimestamp
      const ta = a?.customData?.lastMessageTimestamp ?? 0;
      const tb = b?.customData?.lastMessageTimestamp ?? 0;
      return tb - ta;
    });

    // Apply search filter (from backup line 3054)
    if (contactSearch) {
      const searchTerm = contactSearch.toLowerCase();
      // filtered = filtered.filter(contact =>
      //   // GetDisplayNameFromContact(contact).toLowerCase().includes(searchTerm) ||
      //   contact.contactInfo?.phone?.includes(contactSearch) ||
      //   contact.contactInfo?.formattedName?.toLowerCase().includes(searchTerm) ||
      //   contact.contactInfo?.pushname?.toLowerCase().includes(searchTerm) ||
      //   contact.contactInfo?.name?.toLowerCase().includes(searchTerm) ||
      //   contact.contactInfo?.shortName?.toLowerCase().includes(searchTerm) ||
      //   contact.contactInfo?.notifyName?.toLowerCase().includes(searchTerm)
      // );
      filtered = getFilteredContact(filtered, searchTerm);
    }

    // Apply pagination for non-search results
    if (!contactSearch && !showSelectedOnly) {
      const startIndex = (contactPage - 1) * 20;
      const endIndex = startIndex + 20;
      return filtered.slice(startIndex, endIndex);
    }

    return filtered;
  }, [
    activeTab, contacts, groups, selectedContacts, showSelectedOnly,
    selectedTags, selectedLabels, selectedBirthdayFilter, contactSearch,
    contactPage, isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth,
    getDaysUntilBirthday, enableCedFilter, hasCed, cedFilterDays
  ]);
  const [localTagsFilterExpanded, setLocalTagsFilterExpanded] = useState(false);
  const [localLabelsFilterExpanded, setLocalLabelsFilterExpanded] = useState(false);
  const [localBirthdayFilterExpanded, setLocalBirthdayFilterExpanded] = useState(false);

  // Use parent state or local state for filter expansion
  const tagsFilterExpanded = isTagsFilterExpanded !== undefined ? isTagsFilterExpanded : localTagsFilterExpanded;
  const labelsFilterExpanded = isLabelsFilterExpanded !== undefined ? isLabelsFilterExpanded : localLabelsFilterExpanded;
  const birthdayFilterExpanded = isBirthdayFilterExpanded !== undefined ? isBirthdayFilterExpanded : localBirthdayFilterExpanded;

  // Create a shared map of label ID to label object for quick lookup
  const whatsappLabelMap = useMemo(() => {
    const map = new Map();
    whatsappLabels.forEach(label => {
      map.set(label.id, label);
    });
    return map;
  }, [whatsappLabels]);

  // Calculate available labels using the shared whatsappLabelMap
  const calculatedAvailableLabels = useMemo(() => {
    // Always use the loaded WhatsApp labels for better data quality
    const currentTabContacts = activeTab === 'personal' ? contacts : groups;
    const labelIds = new Set();

    currentTabContacts.forEach(contact => {
      if (contact.contactInfo?.labels) {
        contact.contactInfo.labels.forEach(label => {
          const labelId = typeof label === 'object' ? label.id : label;
          if (labelId) {
            labelIds.add(labelId);
          }
        });
      }
    });

    // Create labels array with full WhatsApp label info using the shared map
    const labelsArray = [];
    labelIds.forEach(labelId => {
      const whatsappLabel = whatsappLabelMap.get(labelId);
      if (whatsappLabel) {
        labelsArray.push(whatsappLabel);
      } else {
        // Fallback for labels not found in WhatsApp labels
        labelsArray.push({ id: labelId, name: labelId });
      }
    });

    const result = labelsArray.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    debugLogger.log('ContactSelectorOriginal - calculatedAvailableLabels:', result);
    return result;
  }, [activeTab, contacts, groups, whatsappLabelMap]);

  // Calculate counts for current tab
  const filterCounts = useMemo(() => {
    const currentTabContacts = activeTab === 'personal'
      ? contacts.filter(contact => {
          if (contact.id === '0@c.us') return false;
          const serverName = contact.contactInfo?.serverName || contact.serverName;
          // Include contacts with serverName === 'Personal' (includes both c.us and lid)
          return serverName === 'Personal' && !contact.contactInfo?.isGroup;
        })
      : groups;

    // Count contacts with custom tags - count unique contacts that have any available tag
    const contactsWithCustomTags = currentTabContacts.filter(contact => {
      if (!contact.customData?.customTags) return false;
      const contactTagArray = Array.isArray(contact.customData.customTags)
        ? contact.customData.customTags
        : typeof contact.customData.customTags === 'string'
          ? [contact.customData.customTags]
          : [];
      const hasAvailableTag = contactTagArray.some(tag =>
        availableTags.includes(tag)
      );
      return hasAvailableTag;
    }).length;

    // Count contacts with WhatsApp labels - count unique contacts that have any available label
    const contactsWithLabels = currentTabContacts.filter(contact => {
      if (!contact.contactInfo?.labels || !Array.isArray(contact.contactInfo.labels)) return false;
      const availableLabelIds = calculatedAvailableLabels.map(label => label.id || label);
      const hasAvailableLabel = contact.contactInfo.labels.some(label => {
        const labelId = label.id || label;
        return availableLabelIds.includes(labelId);
      });
      return hasAvailableLabel;
    }).length;

    return {
      customTags: contactsWithCustomTags,
      labels: contactsWithLabels
    };
  }, [activeTab, contacts, groups, availableTags, calculatedAvailableLabels]);

  // Master filter toggle - hide all filter sections
  const handleMasterFilterToggle = () => {
    // Always hide all filters when clicked
    setAllFiltersExpanded(allFiltersExpanded ? false : true);
  };

  // Helper functions for individual filter toggle
  const handleTagsFilterToggle = () => {
    if (onTagsFilterToggle) {
      onTagsFilterToggle();
    } else {
      setLocalTagsFilterExpanded(!tagsFilterExpanded);
    }
  };

  const handleLabelsFilterToggle = () => {
    if (onLabelsFilterToggle) {
      onLabelsFilterToggle();
    } else {
      setLocalLabelsFilterExpanded(!labelsFilterExpanded);
    }
  };

  const handleBirthdayFilterToggle = () => {
    if (onBirthdayFilterToggle) {
      onBirthdayFilterToggle();
    } else {
      setLocalBirthdayFilterExpanded(!birthdayFilterExpanded);
    }
  };

  
  // Get all filtered contacts without pagination and without search filter
  // This is used for updateSelectionBasedOnCurrentFilters to avoid clearing selection when searching
  const getAllFilteredContactsWithoutSearch = useCallback(() => {
    let filtered = activeTab === 'personal' ? contacts : groups;

    // Filter personal contacts by serverName === 'Personal'
    if (activeTab === 'personal') {
      filtered = filtered.filter(contact => {
        // Exclude specific problematic contact
        if (contact.id === '0@c.us') return false;

        // Include contacts with serverName === 'Personal' (includes both c.us and lid)
        const serverName = contact.contactInfo?.serverName || contact.serverName;
        return serverName === 'Personal';
      });

      // Remove duplicate Me contacts - keep only one
      const meContacts = filtered.filter(contact => contact.contactInfo?.isMe);
      const otherContacts = filtered.filter(contact => !contact.contactInfo?.isMe);

      // Keep only the first Me contact to avoid duplicates
      const uniqueMe = meContacts.length > 0 ? [meContacts[0]] : [];

      filtered = [...uniqueMe, ...otherContacts];
    }

    // Apply "show selected only" filter first
    if (showSelectedOnly) {
      filtered = filtered.filter(contact => selectedContacts.has(contact.id));
    }

    // Apply tag filter - skip if ALL is selected
    if (selectedTags.length > 0 && !selectedTags.includes('ALL')) {
      filtered = filtered.filter(contact =>
        contact.customData?.customTags?.some(tag => selectedTags.includes(tag))
      );
    }

    // Apply label filter
    if (selectedLabels.length > 0) {
      filtered = filtered.filter(contact =>
        contact.contactInfo?.labels?.some(label => selectedLabels.includes(label.id || label))
      );
    }

    // Apply birthday filter
    if (selectedBirthdayFilter) {
      filtered = filtered.filter(contact => {
        const birthday = contact.customData?.birthday;
        if (!birthday) return false;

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

    // Apply CED (Contract End Date) filter
    if (enableCedFilter && hasCed) {
      const now = new Date();
      const cutoffDate = new Date(now.getTime() - cedFilterDays * 24 * 60 * 60 * 1000);

      filtered = filtered.filter(contact => {
        const ced = contact.customData?.ced;
        if (!ced) return false;

        const contractEndDate = new Date(ced);
        return contractEndDate >= cutoffDate && contractEndDate <= now;
      });
    }

    // Sort by pin priority first, then birthday priority, then by lastMessageTimestamp (desc)
    filtered = [...filtered].sort((a, b) => {
      // Priority 0: Pinned contacts first
      const aIsPinned = a?.contactInfo?.pin === true;
      const bIsPinned = b?.contactInfo?.pin === true;
      if (aIsPinned && !bIsPinned) return -1;
      if (!aIsPinned && bIsPinned) return 1;

      const aBirthday = a?.customData?.birthday;
      const bBirthday = b?.customData?.birthday;

      // Priority 1: Today's birthdays first
      const aIsBirthdayToday = isBirthdayToday(aBirthday);
      const bIsBirthdayToday = isBirthdayToday(bBirthday);
      if (aIsBirthdayToday && !bIsBirthdayToday) return -1;
      if (!aIsBirthdayToday && bIsBirthdayToday) return 1;

      // Priority 2: This week's birthdays
      const aIsBirthdayThisWeek = isBirthdayThisWeek(aBirthday);
      const bIsBirthdayThisWeek = isBirthdayThisWeek(bBirthday);
      if (aIsBirthdayThisWeek && !bIsBirthdayThisWeek) return -1;
      if (!aIsBirthdayThisWeek && bIsBirthdayThisWeek) return 1;

      // If both birthdays this week, sort by days until
      if (aIsBirthdayThisWeek && bIsBirthdayThisWeek) {
        const aDays = getDaysUntilBirthday(aBirthday);
        const bDays = getDaysUntilBirthday(bBirthday);
        if (aDays !== bDays) return aDays - bDays;
      }

      // Priority 3: Sort by lastMessageTimestamp
      const ta = a?.customData?.lastMessageTimestamp ?? 0;
      const tb = b?.customData?.lastMessageTimestamp ?? 0;
      return tb - ta;
    });

    // NOTE: We do NOT apply search filter here - this is for selection update purposes only

    return filtered;
  }, [
    activeTab, contacts, groups, selectedContacts, showSelectedOnly,
    selectedTags, selectedLabels, selectedBirthdayFilter,
    isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth,
    getDaysUntilBirthday, enableCedFilter, hasCed, cedFilterDays
  ]);

  // Get all filtered contacts without pagination
  const getAllFilteredContacts = useCallback(() => {
    let filtered = activeTab === 'personal' ? contacts : groups;

    // Filter personal contacts by serverName === 'Personal'
    if (activeTab === 'personal') {
      filtered = filtered.filter(contact => {
        // Exclude specific problematic contact
        if (contact.id === '0@c.us') return false;

        // Include contacts with serverName === 'Personal' (includes both c.us and lid)
        const serverName = contact.contactInfo?.serverName || contact.serverName;
        return serverName === 'Personal';
      });

      // Remove duplicate Me contacts - keep only one
      const meContacts = filtered.filter(contact => contact.contactInfo?.isMe);
      const otherContacts = filtered.filter(contact => !contact.contactInfo?.isMe);

      // Keep only the first Me contact to avoid duplicates
      const uniqueMe = meContacts.length > 0 ? [meContacts[0]] : [];

      filtered = [...uniqueMe, ...otherContacts];
    }

    // Apply "show selected only" filter first
    if (showSelectedOnly) {
      filtered = filtered.filter(contact => selectedContacts.has(contact.id));
    }

    // Apply tag filter - skip if ALL is selected
    if (selectedTags.length > 0 && !selectedTags.includes('ALL')) {
      filtered = filtered.filter(contact =>
        contact.customData?.customTags?.some(tag => selectedTags.includes(tag))
      );
    }

    // Apply label filter
    if (selectedLabels.length > 0) {
      filtered = filtered.filter(contact =>
        contact.contactInfo?.labels?.some(label => selectedLabels.includes(label.id || label))
      );
    }

    // Apply birthday filter
    if (selectedBirthdayFilter) {
      filtered = filtered.filter(contact => {
        const birthday = contact.customData?.birthday;
        if (!birthday) return false;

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

    // Apply CED (Contract End Date) filter
    if (enableCedFilter && hasCed) {
      const now = new Date();
      const cutoffDate = new Date(now.getTime() - cedFilterDays * 24 * 60 * 60 * 1000);

      filtered = filtered.filter(contact => {
        const ced = contact.customData?.ced;
        if (!ced) return false;

        const contractEndDate = new Date(ced);
        return contractEndDate >= cutoffDate && contractEndDate <= now;
      });
    }

    // Sort by pin priority first, then birthday priority, then by lastMessageTimestamp (desc)
    filtered = [...filtered].sort((a, b) => {
      // Priority 0: Pinned contacts first
      const aIsPinned = a?.contactInfo?.pin === true;
      const bIsPinned = b?.contactInfo?.pin === true;
      if (aIsPinned && !bIsPinned) return -1;
      if (!aIsPinned && bIsPinned) return 1;

      const aBirthday = a?.customData?.birthday;
      const bBirthday = b?.customData?.birthday;

      // Priority 1: Today's birthdays first
      const aIsBirthdayToday = isBirthdayToday(aBirthday);
      const bIsBirthdayToday = isBirthdayToday(bBirthday);
      if (aIsBirthdayToday && !bIsBirthdayToday) return -1;
      if (!aIsBirthdayToday && bIsBirthdayToday) return 1;

      // Priority 2: This week's birthdays
      const aIsBirthdayThisWeek = isBirthdayThisWeek(aBirthday);
      const bIsBirthdayThisWeek = isBirthdayThisWeek(bBirthday);
      if (aIsBirthdayThisWeek && !bIsBirthdayThisWeek) return -1;
      if (!aIsBirthdayThisWeek && bIsBirthdayThisWeek) return 1;

      // If both birthdays this week, sort by days until
      if (aIsBirthdayThisWeek && bIsBirthdayThisWeek) {
        const aDays = getDaysUntilBirthday(aBirthday);
        const bDays = getDaysUntilBirthday(bBirthday);
        if (aDays !== bDays) return aDays - bDays;
      }

      // Priority 3: Sort by lastMessageTimestamp
      const ta = a?.customData?.lastMessageTimestamp ?? 0;
      const tb = b?.customData?.lastMessageTimestamp ?? 0;
      return tb - ta;
    });

    // Apply search filter
    if (contactSearch) {
      const searchTerm = contactSearch.toLowerCase();
      filtered = getFilteredContact(filtered, searchTerm);
    }

    return filtered;
  }, [
    activeTab, contacts, groups, selectedContacts, showSelectedOnly,
    selectedTags, selectedLabels, selectedBirthdayFilter, contactSearch,
    isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth,
    getDaysUntilBirthday, enableCedFilter, hasCed, cedFilterDays
  ]);

  const selectAllContacts = () => {
    // Get all filtered contacts (without pagination)
    const allFilteredContacts = getAllFilteredContacts();

    if (selectedContacts.size === 0 || selectedContacts.size < allFilteredContacts.length) {
      // Select all filtered contacts
      const newSelectedContacts = new Set(allFilteredContacts.map(c => c.id));
      onSelectAll(newSelectedContacts);

      // Check if current selection requires updates due to label/tag changes
      updateSelectionBasedOnCurrentFilters(newSelectedContacts);
    } else {
      onSelectAll(new Set());
    }
  };

  const clearSelection = () => {
    onSelectAll(new Set());

    // Clear label and tag selections as well
    // if (onTagsChange) {
    //   onTagsChange(['ALL']);
    // }
    // if (onLabelsChange) {
    //   onLabelsChange([]);
    // }
    // if (onBirthdayFilterChange) {
    //   onBirthdayFilterChange(null);
    // }
  };

  // Helper function to update selection when filters change
  // Note: We use getAllFilteredContactsWithoutSearch to avoid clearing selection when searching
  const updateSelectionBasedOnCurrentFilters = useCallback((currentSelection) => {
    // If we have current selection and filters are active, we need to re-evaluate the selection
    if (currentSelection.size > 0) {
      // Use getAllFilteredContactsWithoutSearch to preserve selection during search
      const allFilteredContacts = getAllFilteredContactsWithoutSearch();
      const filteredIds = new Set(allFilteredContacts.map(c => c.id));

      // Keep only selected contacts that are still in the filtered results
      const updatedSelection = new Set(
        Array.from(currentSelection).filter(contactId => filteredIds.has(contactId))
      );

      // Update selection if it changed
      if (updatedSelection.size !== currentSelection.size) {
        onSelectAll(updatedSelection);
      }
    }
  }, [selectedContacts, selectedTags, selectedLabels, selectedBirthdayFilter, showSelectedOnly, getAllFilteredContactsWithoutSearch, enableCedFilter, hasCed, cedFilterDays]);

  // Effect to handle filter changes and update selection
  // Note: We don't include contactSearch here because search should not affect selection
  useEffect(() => {
    if (selectedContacts.size > 0) {
      updateSelectionBasedOnCurrentFilters(selectedContacts);
    }
  }, [selectedTags, selectedLabels, selectedBirthdayFilter, showSelectedOnly, enableCedFilter, cedFilterDays]);

  
  if (isCollapsed) {
    return (
      <div className="flex justify-start">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center px-4 py-2 text-sm font-medium text-wa-green border border-wa-green rounded-full hover:bg-wa-green hover:text-white transition-colors"
          aria-label={t('expandSection')}
        >
          <ChevronDown size={16} className="mr-2" />
          {t('expandSection')}
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      <div className={`flex items-center justify-between ${isCollapsed ? 'mb-2' : 'mb-4'}`}>
        <div className="flex items-center space-x-2">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('selectContacts')}
          </h3>
          {/* {selectedContacts.size > 0 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-wa-green/10 text-wa-green">
              {selectedContacts.size} {t('selected')}
            </span>
          )} */}
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={selectedContacts.size > 0 ? clearSelection : selectAllContacts}
            className={`text-sm font-medium transition-colors ${
              selectedContacts.size > 0
                ? 'text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300'
                : 'text-wa-green hover:text-wa-green-dark'
            }`}
          >
            {selectedContacts.size > 0
              ? `${t('clearSelection')}(${selectedContacts.size})`
              : t('selectAll')
            }
          </button>
        </div>
      </div>

      <div className="space-y-4">
        {/* Tab Selection */}
        <UnifiedTabs
          tabs={[
            {
              key: 'personal',
              label: t('personal'),
              count: contacts.filter(c => {
                if (c.id === '0@c.us') return false;
                const serverName = c.contactInfo?.serverName || c.serverName;
                // Include contacts with serverName === 'Personal' (includes both c.us and lid)
                return serverName === 'Personal' && !c.contactInfo?.isGroup;
              }).length
            },
            {
              key: 'group',
              label: t('groups'),
              count: groups.length,
              showBadge: true
            },
            {
              key: 'manual',
              label: t('manual') || 'Manual',
              icon: <Users size={16} />,
              showBadge: false
            }
          ]}
          activeTab={activeTab}
          onTabChange={onTabChange}
          style="underline"
        />

        {/* Search and Actions */}
        <div>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => onSearchChange(e.target.value)}
              className="input-field pl-10 pr-20"
              placeholder={t('searchContacts')}
            />
            <div className="absolute right-2 top-1/2 transform -translate-y-1/2 flex space-x-1">
              <button
                onClick={onPhoneInputToggle}
                className="p-1 text-gray-500 hover:text-wa-green transition-colors"
                title={t('addPhoneNumbers')}
              >
                <Users size={16} />
              </button>
              <button
                onClick={() => csvFileInputRef.current?.click()}
                className="p-1 text-gray-500 hover:text-wa-green transition-colors"
                title={t('uploadCSVFile')}
              >
                <Upload size={16} />
              </button>
            </div>
          </div>

          <input
            ref={csvFileInputRef}
            type="file"
            accept=".csv"
            onChange={onCsvUpload}
            className="hidden"
          />

          {/* Phone Input - Show when Manual tab is active or when explicitly toggled */}
          {(showPhoneInput || activeTab === 'manual') && (
            <div className="mt-3 p-4 bg-gray-50 dark:bg-gray-700 rounded-lg border">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('addPhoneNumbersTitle')}
                </h4>
                {activeTab !== 'manual' && (
                  <button
                    onClick={onPhoneInputToggle}
                    className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                {t('phoneNumbersInputHint')}
              </p>
              <textarea
                value={phoneInputText}
                onChange={(e) => onPhoneInputChange(e.target.value)}
                className="w-full p-2 text-sm border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                rows="5"
                placeholder={t('phoneNumbersInputPlaceholder')}
              />
              <div className="flex items-center justify-end mt-3 gap-2">
                <button
                  onClick={() => csvFileInputRef.current?.click()}
                  className="p-2 border border-wa-green text-wa-green rounded hover:bg-wa-green hover:text-white transition-colors"
                  disabled={isProcessingPhones}
                  title={t('uploadCSVTooltip')}
                >
                  <Upload size={16} />
                </button>
                <button
                  onClick={onProcessPhones}
                  disabled={!phoneInputText.trim() || isProcessingPhones}
                  className="px-4 py-2 text-sm bg-wa-green text-white rounded hover:bg-wa-green-dark disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
                >
                  {isProcessingPhones ? (
                    <>
                      <div className="animate-spin w-3 h-3 border border-white border-t-transparent rounded-full mr-2"></div>
                      {t('processing')}
                    </>
                  ) : (
                    t('addAndSelect')
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Show Selected Only Toggle & Filter Toggle */}
          <div className="flex items-center justify-between space-x-3 pt-2">
            <button
              onClick={handleMasterFilterToggle}
              className={`
                flex items-center space-x-1 py-1 text-xs text-wa-green hover:text-wa-green-dark hover:bg-wa-green/10 rounded-md transition-colors
                ${allFiltersExpanded ? 'bg-wa-green/10' : ''}
                `}
              title={t('toggleFilters') || 'Toggle Filters'}
            >
              <Filter size={16} />
              <span className="px-1 hidden sm:inline">
                {t('filters') || 'Filters'}
              </span>
              {allFiltersExpanded ? (
                <ChevronUp size={16} className="ml-2 text-gray-500" />
              ) : (
                <ChevronDown size={16} className="ml-2 text-gray-500" />
              )}
            </button>
            <div className="flex items-center space-x-2">
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {t('showSelectedOnly') || 'Selected Only'}
              </span>
              <Switch
                checked={showSelectedOnly}
                onChange={onShowSelectedOnlyChange}
              />
            </div>
          </div>
        </div>

        {/* Tags Filter */}
        {allFiltersExpanded && availableTags.length > 0 && (
          <div>
            <div
              className="flex items-center justify-between mb-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 p-2 rounded transition-colors"
              onClick={handleTagsFilterToggle}
            >
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer flex items-center">
                <Tag size={14} className="inline mr-1" />
                {t('customTags')}
                <span className="ml-2 px-2 py-0.5 bg-wa-green/10 text-wa-green text-xs rounded-full">
                  {filterCounts.customTags}
                </span>
                {tagsFilterExpanded ? (
                  <ChevronUp size={16} className="ml-2 text-gray-500" />
                ) : (
                  <ChevronDown size={16} className="ml-2 text-gray-500" />
                )}
              </label>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('clickToFilter')}
              </span>
            </div>
            {tagsFilterExpanded && (
              <div className="flex flex-wrap gap-2">
                {availableTags.map(tag => {
                  const currentTabContacts = activeTab === 'personal'
                    ? contacts.filter(contact => {
                        if (contact.id === '0@c.us') return false;
                        const serverName = contact.contactInfo?.serverName || contact.serverName;
                        return serverName === 'Personal';
                      })
                    : groups;
                  const contactCount = currentTabContacts.filter(contact =>
                    contact.customData?.customTags?.includes(tag)
                  ).length;
                  const tagColor = tagColors[tag];
                  const isSelected = selectedTags.includes(tag);

                  return (
                    <button
                      key={tag}
                      onClick={() => {
                        const newTags = selectedTags.includes('ALL')
                          ? [tag]
                          : selectedTags.includes(tag)
                          ? selectedTags.filter(t => t !== tag)
                          : [...selectedTags, tag];
                        onTagsChange(newTags.length === 0 ? ['ALL'] : newTags);
                      }}
                      className={`px-3 py-1 rounded-full text-gray-700 dark:text-white text-xs font-medium transition-all duration-200 border ${
                        isSelected
                          ? 'shadow-md dark:bg-wa-green dark:border-wa-green'
                          : 'hover:shadow-sm dark:hover:shadow-md dark:bg-gray-800 dark:border-gray-800 dark:hover:text-white'
                      }`}
                      style={{
                        backgroundColor: isSelected
                          ? tagColor || '#5B3BEA'
                          : tagColor ? `${tagColor}33` : '#f3f4f6',
                        borderColor: isSelected
                          ? (tagColor || '#5B3BEA')
                          : (tagColor || '#d1d5db'),
                        color: isSelected
                          ? 'white'
                          : ''
                      }}
                      onMouseEnter={(e) => {
                        if (!isSelected && tagColor) {
                          e.target.style.backgroundColor = `${tagColor}40`;
                          // e.target.style.color = '#111827';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isSelected && tagColor) {
                          e.target.style.backgroundColor = `${tagColor}20`;
                        }
                      }}
                    >
                      <span className="relative">
                        {tag} ({contactCount})
                        {isSelected && (
                          <Check
                            size={12}
                            className="absolute -top-2 -right-2 text-white bg-wa-green rounded-full p-0.5"
                            strokeWidth={3}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Labels Filter */}
        {allFiltersExpanded && calculatedAvailableLabels.length > 0 && (
          <div>
            <div
              className="flex items-center justify-between mb-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 p-2 rounded transition-colors"
              onClick={handleLabelsFilterToggle}
            >
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer flex items-center">
                <Hash size={14} className="inline mr-1" />
                {t('whatsappLabels')}
                <span className="ml-2 px-2 py-0.5 bg-wa-green/10 text-wa-green text-xs rounded-full">
                  {filterCounts.labels}
                </span>
                {labelsFilterExpanded ? (
                  <ChevronUp size={16} className="ml-2 text-gray-500 dark:text-white-400" />
                ) : (
                  <ChevronDown size={16} className="ml-2 text-gray-500 dark:text-white-400" />
                )}
              </label>
              <span className="text-xs text-gray-500 dark:text-white-400">
                {t('clickToFilter')}
              </span>
            </div>
            {labelsFilterExpanded && (
              <div className="flex flex-wrap gap-2">
                {calculatedAvailableLabels.map(label => {
                  const labelId = label.id || label;

                  // Get the correct display name for the label (similar to LabelManager approach)
                  const labelName = label.name || `Label ${labelId}`;
                  debugLogger.log('ContactSelectorOriginal - rendering label:', { labelId, labelName, label });
                  const currentTabContacts = activeTab === 'personal'
                    ? contacts.filter(contact => {
                        if (contact.id === '0@c.us') return false;
                        const serverName = contact.contactInfo?.serverName || contact.serverName;
                        return serverName === 'Personal';
                      })
                    : groups;
                  const contactCount = currentTabContacts.filter(contact =>
                    contact.contactInfo?.labels?.some(l => (l.id || l) === labelId)
                  ).length;
                  const isSelected = selectedLabels.includes(labelId);

                  return (
                    <button
                      key={labelId}
                      onClick={() => {
                        if (isSelected) {
                          onLabelsChange(selectedLabels.filter(l => l !== labelId));
                        } else {
                          onLabelsChange([...selectedLabels, labelId]);
                        }
                      }}
                      className={`px-3 py-1 text-gray-700 dark:text-white rounded-full text-xs font-medium transition-all duration-200 border ${
                        isSelected
                          ? 'shadow-md dark:bg-wa-green dark:border-wa-green'
                          : 'hover:shadow-sm dark:hover:shadow-md dark:bg-gray-800 dark:border-gray-800 dark:hover:text-white'
                      }`}
                      style={{
                        backgroundColor: isSelected
                          ? (label.colorHex || '#5B3BEA')
                          : (label.colorHex ? `${label.colorHex}33` : '#f3f4f6'),
                        borderColor: isSelected
                          ? (label.colorHex || '#5B3BEA')
                          : (label.colorHex || '#d1d5db'),
                        color: isSelected
                        ? 'white'
                        : ''
                      }}
                      onMouseEnter={(e) => {
                        if (!isSelected && label.colorHex) {
                          e.target.style.backgroundColor = `${label.colorHex}40`;
                          // e.target.style.color = '#111827';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isSelected && label.colorHex) {
                          e.target.style.backgroundColor = `${label.colorHex}20`;
                        }
                      }}
                    >
                      <span className="relative">
                        {labelName} ({contactCount})
                        {isSelected && (
                          <Check
                            size={12}
                            className="absolute -top-2 -right-2 text-white bg-wa-green rounded-full p-0.5"
                            strokeWidth={3}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Birthday Filter */}
        {allFiltersExpanded && (
          <div>
            <div
              className="flex items-center justify-between mb-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 p-2 rounded transition-colors"
              onClick={handleBirthdayFilterToggle}
            >
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer flex items-center">
                <Cake size={14} className="inline mr-1" />
                {t('birthdayFilter')}
                {birthdayFilterExpanded ? (
                  <ChevronUp size={16} className="ml-2 text-gray-500" />
                ) : (
                  <ChevronDown size={16} className="ml-2 text-gray-500" />
                )}
              </label>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('clickToFilter')}
              </span>
            </div>
            {birthdayFilterExpanded && (
              <div className="flex flex-wrap gap-2">
                {[
                  { value: 'TODAY', label: t('birthdayToday') },
                  { value: 'THIS_WEEK', label: t('birthdayThisWeek') },
                  { value: 'THIS_MONTH', label: t('birthdayThisMonth') }
                ].map(option => {
                  const currentTabContacts = activeTab === 'personal'
                    ? contacts.filter(contact => {
                        if (contact.id === '0@c.us') return false;
                        const serverName = contact.contactInfo?.serverName || contact.serverName;
                        return serverName === 'Personal';
                      })
                    : groups;

                  let contactCount = 0;
                  if (option.value === 'TODAY') {
                    contactCount = currentTabContacts.filter(c => isBirthdayToday(c.customData?.birthday)).length;
                  } else if (option.value === 'THIS_WEEK') {
                    contactCount = currentTabContacts.filter(c => isBirthdayThisWeek(c.customData?.birthday)).length;
                  } else if (option.value === 'THIS_MONTH') {
                    contactCount = currentTabContacts.filter(c => isBirthdayThisMonth(c.customData?.birthday)).length;
                  }

                  const isSelected = selectedBirthdayFilter === option.value;

                  return (
                    <button
                      key={option.value}
                      onClick={() => {
                        const newFilter = isSelected ? null : option.value;
                        onBirthdayFilterChange(newFilter);
                      }}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                        isSelected
                          ? 'bg-gradient-to-r from-pink-500 to-purple-500 text-white shadow-md'
                          : 'bg-gray-100 text-gray-700 hover:bg-pink-50 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                      }`}
                    >
                      {option.label} ({contactCount})
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* CED (Contract End Date) Filter - Only show if hasCed is true */}
        {hasCed && (
          <div className="mb-4">
            <div className="flex items-center justify-between p-2 rounded-lg bg-gray-50 dark:bg-gray-800">
              <div className="flex items-center space-x-2">
                <Calendar size={16} className="text-gray-700 dark:text-gray-300" />
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t('cedFilter') || 'CED Filter'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {enableCedFilter && (
                  <select
                    value={cedFilterDays}
                    onChange={(e) => onCedFilterDaysChange(Number(e.target.value))}
                    className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 focus:ring-2 focus:ring-wa-green focus:border-transparent"
                  >
                    <option value={7}>{t('within') || 'Within'} 7 days</option>
                    <option value={14}>{t('within') || 'Within'} 14 days</option>
                    <option value={30}>{t('within') || 'Within'} 30 days</option>
                    <option value={60}>{t('within') || 'Within'} 60 days</option>
                    <option value={90}>{t('within') || 'Within'} 90 days</option>
                    <option value={180}>{t('within') || 'Within'} 180 days</option>
                    <option value={365}>{t('within') || 'Within'} 1 year</option>
                  </select>
                )}
                <label className="flex items-center gap-1 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableCedFilter}
                    onChange={(e) => onEnableCedFilterChange(e.target.checked)}
                    className="rounded"
                  />
                  <span>{t('enable') || 'Enable'}</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Contact List - Hide when Manual tab is active */}
        {activeTab !== 'manual' && (
          <div className="max-h-96 overflow-y-auto space-y-2">
          {getDisplayContacts().length > 0 ? getDisplayContacts().map(contact => {
            const displayName = GetDisplayNameFromContact(contact.contactInfo);
            const displayPhone = contact.contactInfo?.formattedPhone || contact.contactInfo?.phone || contact.id;
            const isMe = contact.contactInfo?.isMe;
            const birthday = contact.customData?.birthday;
            const hasBirthdayToday = isBirthdayToday(birthday);
            const hasBirthdayThisWeek = isBirthdayThisWeek(birthday);

            return (
              <div
                key={contact.id}
                className={`relative flex items-center gap-3 rounded-lg border py-3 pl-3 pr-10 transition-colors cursor-pointer ${
                  selectedContacts.has(contact.id)
                    ? 'bg-wa-green/10 border-wa-green/30 shadow-sm'
                    : hasBirthdayToday
                    ? 'bg-pink-50 dark:bg-pink-900/20 border-pink-200 dark:border-pink-600'
                    : hasBirthdayThisWeek
                    ? 'bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-600'
                    : 'hover:bg-gray-50 dark:hover:bg-gray-700 border-gray-200 dark:border-gray-600'
                }`}
                onClick={() => onContactToggle(contact.id)}
              >
                {/* Selected indicator in top-right corner */}
                {selectedContacts.has(contact.id) && (
                  <div className="absolute top-2 right-2 z-10">
                    <div className="bg-wa-green text-white rounded-full p-1">
                      <CheckCircle size={12} />
                    </div>
                  </div>
                )}

                {/* Avatar and Info */}
                <div className="flex-shrink-0">
                  {contact.customData?.profilePicThumb ? (
                    <img
                      src={contact.customData.profilePicThumb}
                      alt={displayName}
                      className="w-10 h-10 rounded-full object-cover border-2 border-gray-200 dark:border-gray-600"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                  ) : null}
                  <div className={`w-10 h-10 rounded-full bg-[#F3F0FF] dark:bg-[#7C63F7]/20 ${contact.customData?.profilePicThumb ? 'hidden' : 'flex'} items-center justify-center text-[#5B3BEA] dark:text-[#B9A8FF] font-semibold`}>
                    {displayName.charAt(0).toUpperCase()}
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    {/* Pin Status Indicator */}
                    {contact.contactInfo?.pin && (
                      <span className="text-red-600 dark:text-red-400 flex-shrink-0">
                        <Pin size={14} fill="currentColor" title={t('pinnedContact')} />
                      </span>
                    )}
                    <p className="font-medium text-gray-900 dark:text-gray-100">
                      {displayName}
                    </p>
                    {isMe && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">
                        {t('me')}
                      </span>
                    )}
                    {/* Birthday Display */}
                    {hasBirthdayToday && (
                      <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-gradient-to-r from-pink-500 to-purple-500 text-white">
                        <Cake size={14} className="mr-1" />
                        {t('birthdayToday')}
                      </span>
                    )}
                    {birthday && !hasBirthdayToday && (
                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                        hasBirthdayThisWeek
                          ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200'
                          : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
                      }`}>
                        <Cake size={14} className="mr-1" />
                        {new Date(birthday).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                        {hasBirthdayThisWeek && ` (${getDaysUntilBirthday(birthday)} ${t('days')})`}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-600 dark:text-gray-400 mb-1">
                    {displayPhone}
                  </p>
                  {contact.customData?.customTags?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-1">
                      {contact.customData.customTags.map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded text-xs font-medium"
                          style={{
                            backgroundColor: tagColors[tag] || '#f3f4f6',
                            color: tagColors[tag] ? 'white' : '#6b7280'
                          }}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {/* WhatsApp Labels */}
                  {contact.contactInfo?.labels && contact.contactInfo.labels.length > 0 && (
                    <div className="flex flex-wrap gap-1 mb-1">
                      {contact.contactInfo.labels.map((label) => {
                        const labelId = typeof label === 'object' ? label.id : label;

                        // Use whatsappLabelMap for faster lookup
                        const whatsappLabel = whatsappLabelMap.get(labelId);
                        const labelName = whatsappLabel?.name || labelId;
                        const labelColor = whatsappLabel?.colorHex || '#3b82f6';

                        return (
                          <span
                            key={labelId}
                            className="px-1.5 py-0.5 rounded text-xs font-medium border"
                            style={{
                              backgroundColor: `${labelColor}20`,
                              color: labelColor,
                              borderColor: labelColor
                            }}
                          >
                            {labelName}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          }) : (
            <div className="text-center py-8 text-gray-500 dark:text-gray-400">
              {t('noContactsFound')}
            </div>
          )}
        </div>
        )}

        {/* Pagination - Hide when Manual tab is active */}
        {activeTab !== 'manual' && !contactSearch && !showSelectedOnly && totalContactPages > 1 && (
          <div className="mt-4 pt-4 border-t">
            <Pagination
              currentPage={contactPage}
              totalPages={totalContactPages}
              startItem={startContactItem}
              endItem={endContactItem}
              totalItems={totalContacts}
              onPageChange={onPageChange}
              onPrevPage={onPrevPage}
              onNextPage={onNextPage}
              styleConfig={{
                layout: 'vertical',
                theme: 'green',
                showItemsInfo: true,
                visiblePages: 1
              }}
              showOnlyOnMultiplePages={false} // We already handle the conditional rendering above
            />
          </div>
        )}

        {/* Selection count - Hide when Manual tab is active */}
        {activeTab !== 'manual' && (
          <div className="mt-4 text-sm text-gray-600 dark:text-gray-400 text-center">
            {selectedContacts.size} / {getAllFilteredContacts().length} {t('contacts')} {t('selected')}
          </div>
        )}
      </div>
    </div>
  );
};

export default ContactSelectorOriginal;