import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { debugLogger } from '../utils/debug';
import { Search, Users, X, ChevronLeft, ChevronRight, Tag as TagIcon, Hash, Pin, Loader2 } from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import UnifiedTabs from './ui/UnifiedTabs';
import whatsappService from '../services/whatsapp';
import { filterContactsByCED, getCedFilterOptions } from '../utils/contactSortFilter';
import OtherContactsNotice from './OtherContactsNotice';
import { onePerPerson } from '../utils/contactPairs';
import { isOwnContact } from '../utils/ownContacts';
import {
  getContactDisplayName,
  getContactPhone,
  isGroupContact,
  isPersonalContact,
  matchesContactSelectorQuery,
  sortContactsForSelector,
} from '../utils/contactSelectorUtils';

/**
 * ContactSelector: reusable searchable multi-select for contacts
 *
 * Props:
 * - contacts: Array<DbContact>
 * - value: string[] (selected contact IDs)
 * - onChange: (ids: string[]) => void
 * - buttonLabel?: string (used in popover mode)
 * - inline?: boolean (if true, renders the panel inline, without trigger button)
 * - className?: string
 */
const ContactSelector = ({
  contacts = [],
  value = [],
  onChange,
  buttonLabel,
  inline = false,
  className = ''
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeTab, setActiveTab] = useState('personal'); // 'personal' | 'group'
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedCustomTags, setSelectedCustomTags] = useState([]);
  const [selectedLabels, setSelectedLabels] = useState([]);
  const [showFilters, setShowFilters] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [whatsappLabels, setWhatsappLabels] = useState([]);
  const [labelsLoading, setLabelsLoading] = useState(false);
  const [enableCedFilter, setEnableCedFilter] = useState(false);
  const [cedFilterDays, setCedFilterDays] = useState(90);
  const [hasCed, setHasCed] = useState(false);
  const itemsPerPage = 10;
  const debounceTimeoutRef = useRef(null);

  // Check hasCed setting on mount
  useEffect(() => {
    const checkHasCed = localStorage.getItem('hasCed') === 'true';
    setHasCed(checkHasCed);
    // Also listen for storage changes
    const handleStorageChange = () => {
      setHasCed(localStorage.getItem('hasCed') === 'true');
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Load WhatsApp labels on mount (with loading state)
  useEffect(() => {
    const loadWhatsAppLabels = async () => {
      setLabelsLoading(true);
      try {
        const whatsappLabelsData = await whatsappService.request('GET_ALL_LABELS');
        setWhatsappLabels(whatsappLabelsData || []);
      } catch (error) {
        debugLogger.error('ContactSelector - Failed to load WhatsApp labels:', error);
        setWhatsappLabels([]);
      } finally {
        setLabelsLoading(false);
      }
    };
    loadWhatsAppLabels();
  }, []);

  // Debounce search input to reduce filtering frequency
  useEffect(() => {
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    debounceTimeoutRef.current = setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);

    return () => {
      if (debounceTimeoutRef.current) {
        clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, [query]);

  // Extract all unique custom tags and WhatsApp labels
  const { allCustomTags, allLabels } = useMemo(() => {
    const customTags = new Set();

    contacts.forEach(contact => {
      // Extract custom tags from customData.customTags
      if (contact.customData?.customTags) {
        let tags = [];
        if (typeof contact.customData.customTags === 'string') {
          tags = contact.customData.customTags.split(',').map(tag => tag.trim()).filter(tag => tag);
        } else if (Array.isArray(contact.customData.customTags)) {
          tags = contact.customData.customTags;
        }
        tags.forEach(tag => customTags.add(tag));
      }
    });

    // Create a map of label ID to label object for quick lookup
    const whatsappLabelMap = new Map();
    whatsappLabels.forEach(label => {
      whatsappLabelMap.set(label.id, label);
    });

    // Extract unique label IDs from contacts and get their full info from WhatsApp labels
    const labelIds = new Set();
    contacts.forEach(contact => {
      if (contact.contactInfo?.labels) {
        contact.contactInfo.labels.forEach(label => {
          const labelId = typeof label === 'object' ? label.id : label;
          if (labelId) {
            labelIds.add(labelId);
          }
        });
      }
    });

    // Create allLabels with full WhatsApp label info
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

    return {
      allCustomTags: Array.from(customTags).sort(),
      allLabels: labelsArray.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    };
  }, [contacts, whatsappLabels]);

  const tabFiltered = useMemo(() => {
    let base = contacts || [];
    debugLogger.log('tabFiltered - starting with', base.length, 'contacts');

    // Filter by tab (personal/group)
    if (activeTab === 'group') {
      base = base.filter(isGroupContact);
    } else {
      base = base.filter(isPersonalContact);
    }

    // Filter by selected custom tags
    if (selectedCustomTags.length > 0) {
      base = base.filter(contact => {
        if (!contact.customData?.customTags) return false;
        let contactTags = [];
        if (typeof contact.customData.customTags === 'string') {
          contactTags = contact.customData.customTags.split(',').map(tag => tag.trim()).filter(tag => tag);
        } else if (Array.isArray(contact.customData.customTags)) {
          contactTags = contact.customData.customTags;
        }
        return selectedCustomTags.some(tag => contactTags.includes(tag));
      });
    }

    // Filter by selected WhatsApp labels
    if (selectedLabels.length > 0) {
      base = base.filter(contact => {
        if (!contact.contactInfo?.labels) return false;
        let contactLabelIds = [];
        if (Array.isArray(contact.contactInfo.labels)) {
          contactLabelIds = contact.contactInfo.labels.map(label => {
            // Extract label ID from both object format {id, name} and string format
            return typeof label === 'object' ? label.id : label;
          }).filter(labelId => labelId !== null && labelId !== undefined);
        } else if (typeof contact.contactInfo.labels === 'string') {
          contactLabelIds = contact.contactInfo.labels.split(',').map(label => label.trim()).filter(label => label);
        }
        // Compare using label IDs
        return selectedLabels.some(selectedLabelId => contactLabelIds.includes(selectedLabelId));
      });
    }

    debugLogger.log('tabFiltered - final result:', base.length);
    return base;
  }, [contacts, activeTab, selectedCustomTags, selectedLabels]);

  const matching = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    let base = tabFiltered;

    // Apply search filter
    if (q) {
      base = base.filter(c => matchesContactSelectorQuery(c, q));
    }

    // Apply CED filter
    base = filterContactsByCED(base, { enableCedFilter, cedFilterDays });

    // Sort by priority: pin > ced (asc) > preview timestamp (desc) > hasChat > others
    return sortContactsForSelector(base);
  }, [tabFiltered, debouncedQuery, enableCedFilter, cedFilterDays]);

  // People that the user never had contact with are only listed when asked for, or if they are already selected.
  const [own, others] = useMemo(() => [matching.filter(isOwnContact), matching.filter(c => !isOwnContact(c))]
    .map(list => onePerPerson(list, contacts, value || [])), [matching, contacts, value]);
  const filtered = useMemo(() => {
    if (showOthers) return others;
    const listed = new Set([...own.map(c => c.id), ...(value || [])]);
    const found = new Set(matching.map(c => c.id));
    // One that is selected can stand for the person's other ID, which a filter has found.
    return [...matching.filter(c => listed.has(c.id)), ...own.filter(c => !found.has(c.id))];
  }, [matching, own, others, showOthers, value]);
  const personalCount = useMemo(() =>
    onePerPerson(contacts.filter(contact => isPersonalContact(contact) && isOwnContact(contact)), contacts).length, [contacts]);

  // Calculate paginated contacts
  const paginatedContacts = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return filtered.slice(startIndex, endIndex);
  }, [filtered, currentPage]);

  // Calculate pagination info
  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const startItem = (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, filtered.length);

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [tabFiltered.length, debouncedQuery, selectedCustomTags, selectedLabels, enableCedFilter, cedFilterDays, showOthers]);

  // Another tab or filter starts with the own contacts again
  useEffect(() => {
    setShowOthers(false);
  }, [activeTab, selectedCustomTags, selectedLabels, enableCedFilter]);

  // Pagination handlers - memoized with useCallback
  const handlePageChange = useCallback((page) => {
    setCurrentPage(page);
  }, []);

  const handlePrevPage = useCallback(() => {
    setCurrentPage(prev => Math.max(1, prev - 1));
  }, []);

  const handleNextPage = useCallback(() => {
    setCurrentPage(prev => Math.min(totalPages, prev + 1));
  }, [totalPages]);

  const toggleId = useCallback((id) => {
    const selected = new Set(value || []);
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    onChange(Array.from(selected));
  }, [value, onChange]);

  const toggleCustomTag = useCallback((tag) => {
    setSelectedCustomTags(prev =>
      prev.includes(tag)
        ? prev.filter(t => t !== tag)
        : [...prev, tag]
    );
  }, []);

  const toggleLabel = useCallback((labelId) => {
    setSelectedLabels(prev =>
      prev.includes(labelId)
        ? prev.filter(l => l !== labelId)
        : [...prev, labelId]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setSelectedCustomTags([]);
    setSelectedLabels([]);
    setEnableCedFilter(false);
  }, []);

  const selectAllFiltered = useCallback(() => {
    const selected = new Set(value || []);
    filtered.forEach(c => selected.add(c.id));
    onChange(Array.from(selected));
  }, [value, filtered, onChange]);

  const clearAll = useCallback(() => {
    onChange([]);
  }, [onChange]);

  const hasSelection = (value?.length || 0) > 0;
  const hasFilters = selectedCustomTags.length > 0 || selectedLabels.length > 0 || enableCedFilter;

  // Memoize contact counts for tags and labels to avoid recalculation on every render
  const tagContactCounts = useMemo(() => {
    const counts = {};
    allCustomTags.forEach(tag => {
      counts[tag] = contacts.filter(contact => {
        if (!contact.customData?.customTags) return false;
        let contactTags = [];
        if (typeof contact.customData.customTags === 'string') {
          contactTags = contact.customData.customTags.split(',').map(tag => tag.trim()).filter(tag => tag);
        } else if (Array.isArray(contact.customData.customTags)) {
          contactTags = contact.customData.customTags;
        }
        return contactTags.includes(tag);
      }).length;
    });
    return counts;
  }, [contacts, allCustomTags]);

  const labelContactCounts = useMemo(() => {
    const counts = {};
    allLabels.forEach(label => {
      counts[label.id] = contacts.filter(contact => {
        if (!contact.contactInfo?.labels) return false;
        let contactLabelIds = [];
        if (Array.isArray(contact.contactInfo.labels)) {
          contactLabelIds = contact.contactInfo.labels.map(label => {
            return typeof label === 'object' ? label.id : label;
          }).filter(labelId => labelId !== null && labelId !== undefined);
        } else if (typeof contact.contactInfo.labels === 'string') {
          contactLabelIds = contact.contactInfo.labels.split(',').map(label => label.trim()).filter(label => label);
        }
        return contactLabelIds.includes(label.id);
      }).length;
    });
    return counts;
  }, [contacts, allLabels]);

  const handleBulkSelection = useCallback(() => {
    if (hasSelection) {
      clearAll();
    } else {
      selectAllFiltered();
    }
  }, [hasSelection, clearAll, selectAllFiltered]);

  const Panel = (
    <div className={`relative p-2 rounded-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-sm flex flex-col gap-2 ${inline ? '' : 'w-72'}`}>
      {!inline && (
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="absolute top-1 right-1 p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500"
          title={t('close')}
          aria-label={t('close')}
        >
          <X size={14} />
        </button>
      )}
      {/* Tabs */}
      {/* <div className="flex items-center space-x-1">
        {['personal', 'group'].map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-3 py-1 rounded-md text-sm ${activeTab === tab ? 'bg-wa-green text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'}`}
          >
            {tab === 'group' ? t('groups') : t('personal')}
          </button>
        ))}
      </div> */}
      <UnifiedTabs
        tabs={[
          { key: 'personal', label: t('Personal'), count: personalCount },
          { key: 'group', label: t('Groups'), count: contacts.filter(isGroupContact).length }
        ]}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        showCountBadges={true}
        className="flex-shrink-0"
        style="underline"
      />
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchContacts')}
          className="w-full pl-9 pr-3 py-2 rounded-md bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-wa-green"
        />
      </div>

      {/* Filters Toggle */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => setShowFilters(!showFilters)}
          className="text-xs text-wa-green hover:text-wa-green/80 flex items-center gap-1"
          disabled={labelsLoading}
        >
          {labelsLoading ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <TagIcon size={12} />
          )}
          {t('filters')} {hasFilters && `(${selectedCustomTags.length + selectedLabels.length + (enableCedFilter ? 1 : 0)})`}
        </button>
        {hasFilters && (
          <button
            onClick={clearFilters}
            className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
          >
            {t('clearFilters')}
          </button>
        )}
      </div>

      {/* Filters Panel */}
      {showFilters && (
        <div className="space-y-3 p-2 bg-gray-50 dark:bg-gray-700 rounded-md">
          {/* Custom Tags Filter */}
          {allCustomTags.length > 0 && (
            <div>
              <div className="text-xs font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1">
                <TagIcon size={12} />
                {t('customTags')}
              </div>
              <div className="flex flex-wrap gap-1">
                {allCustomTags.map(tag => {
                  const contactCount = tagContactCounts[tag] || 0;

                  return (
                    <button
                      key={tag}
                      onClick={() => toggleCustomTag(tag)}
                      className={`px-2 py-1 rounded text-xs transition-colors ${
                        selectedCustomTags.includes(tag)
                          ? 'bg-wa-green text-white'
                          : 'bg-white dark:bg-gray-600 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-500 hover:bg-gray-50 dark:hover:bg-gray-500'
                      }`}
                    >
                      {tag} ({contactCount})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* WhatsApp Labels Filter */}
          {allLabels.length > 0 && (
            <div>
              <div className="text-xs font-medium text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1">
                <Hash size={12} />
                {t('whatsappLabels')}
              </div>
              <div className="flex flex-wrap gap-1">
                {allLabels.map(label => {
                  const contactCount = labelContactCounts[label.id] || 0;

                  return (
                    <button
                      key={label.id}
                      onClick={() => toggleLabel(label.id)}
                      className={`px-2 py-1 rounded text-xs transition-colors ${
                        selectedLabels.includes(label.id)
                          ? 'bg-blue-500 text-white'
                          : 'bg-white dark:bg-gray-600 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-500 hover:bg-gray-50 dark:hover:bg-gray-500'
                      }`}
                    >
                      {label.name} ({contactCount})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* CED (Contract End Date) Filter - Only show if hasCed is true */}
          {hasCed && (
            <div>
              <div className="text-xs font-medium text-gray-700 dark:text-gray-300 mb-2">
                {t('cedFilter') || 'CED Filter'}
              </div>
              <div className="flex items-center gap-2 mb-2">
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={enableCedFilter}
                    onChange={(e) => setEnableCedFilter(e.target.checked)}
                    className="rounded"
                  />
                  <span>{t('enable') || 'Enable'}</span>
                </label>
                {enableCedFilter && (
                  <select
                    value={cedFilterDays}
                    onChange={(e) => setCedFilterDays(Number(e.target.value))}
                    className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300"
                  >
                    {getCedFilterOptions().map(option => (
                      <option key={option.value} value={option.value}>
                        {t('within')} {option.value === 365 ? t('oneYear') : t('daysCount', { count: option.value })}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{t('selectedContacts') || 'Selected Contacts'}: {value?.length || 0}</span>
        <div className="space-x-2">
          <button
            onClick={handleBulkSelection}
            className="underline hover:text-gray-700 dark:hover:text-gray-200"
          >
            {hasSelection ? (t('clearSelection') || 'Clear Selection') : t('selectAll')}
          </button>
        </div>
      </div>
      <OtherContactsNotice count={others.length} showing={showOthers} onChange={setShowOthers} />
      <div className="max-h-64 overflow-auto flex flex-col gap-1">
        {labelsLoading || filtered.length === 0 ? (
          <div className="text-xs text-gray-500 flex items-center justify-center gap-2">
            {labelsLoading && <Loader2 size={14} className="animate-spin" />}
            {filtered.length === 0 ? (t('noContacts') || t('noData')) : ''}
          </div>
        ) : paginatedContacts.map(c => {
          const displayName = getContactDisplayName(c);
          const phone = getContactPhone(c);
          const title = phone ? `${displayName} (${phone})` : displayName;

          return (
          <label key={c.id} className="cursor-pointer text-sm text-gray-800 dark:text-gray-100 inline-flex items-center gap-2 px-1 py-1 rounded hover:bg-gray-50 dark:hover:bg-gray-700">
            <input
              type="checkbox"
              checked={value?.includes(c.id)}
              onChange={() => toggleId(c.id)}
            />
            {/* Avatar */}
            <div className="flex-shrink-0">
              {c.customData?.profilePicThumb ? (
                <img
                  src={c.customData.profilePicThumb}
                  alt={displayName}
                  className="w-8 h-8 rounded-full object-cover border border-gray-300 dark:border-gray-600"
                  onError={(e) => {
                    e.target.style.display = 'none';
                    e.target.nextElementSibling.style.display = 'flex';
                  }}
                />
              ) : null}
              <div className={`w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-pink-600 ${c.customData?.profilePicThumb ? 'hidden' : 'flex'} items-center justify-center text-white font-medium text-sm`}>
                {displayName.charAt(0).toUpperCase()}
              </div>
            </div>
            <div className="flex items-center gap-1 truncate" title={title}>
              {/* Pin Status Indicator */}
              {c.contactInfo?.pin && (
                <span className="text-red-600 dark:text-red-400 flex-shrink-0">
                  <Pin size={12} fill="currentColor" title={t('pinnedContact')} />
                </span>
              )}
              <span className="truncate">{phone ? `${displayName} (${phone})` : displayName}</span>
            </div>
          </label>
          );
        })}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex flex-col items-center space-y-2">
          {/* Items info */}
          <div className="text-xs text-gray-600 dark:text-gray-400">
            {t('showingItems', { start: startItem, end: endItem, total: filtered.length })}
          </div>

          {/* Pagination buttons */}
          <div className="flex items-center space-x-1">
            {/* Previous button */}
            <button
              onClick={handlePrevPage}
              disabled={currentPage === 1}
              className="px-1 py-0.5 text-xs rounded-md border border-gray-300 dark:border-gray-600
                       bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300
                       hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed
                       transition-colors duration-150"
            >
              <ChevronLeft size={10} />
            </button>

            {/* Page numbers */}
            <div className="flex items-center space-x-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => {
                // Show first page, last page, current page, and pages around current
                if (
                  page === 1 ||
                  page === totalPages ||
                  page === currentPage ||
                  Math.abs(page - currentPage) <= 1
                ) {
                  return (
                    <button
                      key={page}
                      onClick={() => handlePageChange(page)}
                      className={`px-1 py-0.5 text-xs rounded-md transition-colors duration-150 ${
                        currentPage === page
                          ? 'bg-blue-500 text-white'
                          : 'border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      {page}
                    </button>
                  );
                }

                // Show ellipsis for gaps
                if (page === currentPage - 2 || page === currentPage + 2) {
                  return (
                    <span key={page} className="px-1 text-gray-500">
                      ...
                    </span>
                  );
                }

                return null;
              })}
            </div>

            {/* Next button */}
            <button
              onClick={handleNextPage}
              disabled={currentPage === totalPages}
              className="px-1 py-0.5 text-xs rounded-md border border-gray-300 dark:border-gray-600
                       bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300
                       hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed
                       transition-colors duration-150"
            >
              <ChevronRight size={10} />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  if (inline) {
    return <div className={className}>{Panel}</div>;
  }

  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="inline-flex items-center gap-1 px-3 py-2 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:opacity-90"
      >
        <Users size={16} /> {buttonLabel || t('selectContacts')} {value?.length > 0 ? `(${value.length})` : ''}
      </button>
      {open && (
        <div className="absolute z-50 mt-2 w-[18rem]">{Panel}</div>
      )}
    </div>
  );
};

export default ContactSelector;
