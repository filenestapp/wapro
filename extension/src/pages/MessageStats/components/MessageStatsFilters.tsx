import React, { useState, useEffect } from 'react';
import { Users, ChevronDown } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { db, DbContact } from '../../../utils/database';

interface MessageStatsFiltersProps {
  dateRange: { start: Date; end: Date };
  setDateRange: (range: { start: Date; end: Date }) => void;
  selectedContactId: string;
  setSelectedContactId: (id: string) => void;
  contacts: DbContact[];
}

const MessageStatsFilters: React.FC<MessageStatsFiltersProps> = ({
  dateRange,
  setDateRange,
  selectedContactId,
  setSelectedContactId,
  contacts
}) => {
  const { t } = useTranslation();
  const [showContactDropdown, setShowContactDropdown] = useState(false);
  const [contactsWithStats, setContactsWithStats] = useState<DbContact[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Load contacts that have stats data
  useEffect(() => {
    const loadContactsWithStats = async () => {
      try {
        // Get all unique contact IDs from stats
        const contactIds = await db.contactDailyStats
          .orderBy('date')
          .reverse()
          .limit(1000)
          .toArray()
          .then(stats => [...new Set(stats.map(s => s.contactId))]);

        if (contactIds.length === 0) {
          setContactsWithStats([]);
          return;
        }

        // Get contact info for these IDs
        const contactsWithData = await db.contacts
          .where('id')
          .anyOf(contactIds)
          .toArray();

        setContactsWithStats(contactsWithData);
      } catch (error) {
        console.error('Failed to load contacts with stats:', error);
        setContactsWithStats([]);
      }
    };

    loadContactsWithStats();
  }, []);

  const presetRanges = [
    {
      label: t('last7Days') || 'Last 7 Days',
      days: 7
    },
    {
      label: t('last15Days') || 'Last 15 Days',
      days: 15
    },
    {
      label: t('last30Days') || 'Last 30 Days',
      days: 30
    }
  ];

  const handlePresetRange = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - days);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
    setDateRange({ start, end });
  };

  // Determine current selected preset
  const getCurrentPreset = () => {
    const now = new Date();
    now.setHours(23, 59, 59, 999);
    for (const preset of presetRanges) {
      const presetStart = new Date();
      presetStart.setDate(presetStart.getDate() - preset.days);
      presetStart.setHours(0, 0, 0, 0);
      if (dateRange.start.getTime() === presetStart.getTime() &&
          dateRange.end.getTime() === now.getTime()) {
        return preset.days;
      }
    }
    return '';
  };

  const formatDate = (date: Date): string => {
    return date.toISOString().split('T')[0];
  };

  // Get selected contact name
  const getSelectedContactName = () => {
    if (selectedContactId) {
      const contact = contactsWithStats.find(c => c.id === selectedContactId);
      return contact?.contactInfo?.name || contact?.contactInfo?.pushname || t('allContacts') || 'All Contacts';
    }
    return t('allContacts') || 'All Contacts';
  };

  // Handle contact selection
  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    setShowContactDropdown(false);
    setSearchQuery(''); // Clear search when selecting
  };

  // Filter contacts based on search query
  const filteredContacts = contactsWithStats.filter(contact => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    const name = contact.contactInfo?.name?.toLowerCase() || '';
    const pushName = contact.contactInfo?.pushname?.toLowerCase() || '';
    const id = contact.id.toLowerCase();
    return name.includes(query) || pushName.includes(query) || id.includes(query);
  });

  // Reset search when dropdown closes
  useEffect(() => {
    if (!showContactDropdown) {
      setSearchQuery('');
    }
  }, [showContactDropdown]);

  return (
    <div className="flex flex-wrap items-center gap-4">
      {/* Contact Selector Button with Dropdown */}
      <div className="relative">
        <button
          onClick={() => setShowContactDropdown(!showContactDropdown)}
          className="flex items-center gap-2 px-4 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 rounded-lg transition-colors text-sm font-medium"
        >
          <Users className="w-4 h-4" />
          <span className="max-w-[200px] truncate">{getSelectedContactName()}</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${showContactDropdown ? 'rotate-180' : ''}`} />
        </button>

        {/* Dropdown Menu */}
        {showContactDropdown && (
          <div className="absolute top-full left-0 mt-2 w-72 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 z-50">
            {/* Search Input */}
            <div className="p-3 border-b border-gray-200 dark:border-gray-700">
              <div className="relative">
                <input
                  type="text"
                  placeholder={t('searchContacts') || 'Search contacts...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400"
                  autoFocus
                />
                <svg
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
              </div>
            </div>

            {/* Contacts List */}
            <div className="max-h-80 overflow-y-auto">
              {/* All Contacts Option */}
              <button
                onClick={() => handleContactSelect('')}
                className={`w-full text-left px-4 py-3 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center gap-2 ${
                  !selectedContactId ? 'bg-wa-green/10 text-wa-green' : 'text-gray-700 dark:text-gray-300'
                }`}
              >
                <Users className="w-4 h-4 flex-shrink-0" />
                <span className="font-medium">{t('allContacts') || 'All Contacts'}</span>
                <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">
                  ({contactsWithStats.length})
                </span>
              </button>

              {/* Individual Contacts */}
              {filteredContacts.length > 0 ? (
                filteredContacts.map(contact => {
              const isActive = selectedContactId === contact.id;
              const name = contact.contactInfo?.name || contact.contactInfo?.pushname || contact.id;
              return (
                <button
                  key={contact.id}
                  onClick={() => handleContactSelect(contact.id)}
                  className={`w-full text-left px-4 py-3 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center gap-2 ${
                    isActive ? 'bg-wa-green/10 text-wa-green' : 'text-gray-700 dark:text-gray-300'
                  }`}
                >
                  <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      {(name || '').charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <span className="flex-1 truncate">{name}</span>
                </button>
                );
              })
              ) : (
                <div className="px-4 py-8 text-center text-gray-500 dark:text-gray-400 text-sm">
                  {searchQuery
                    ? (t('noContactsFound') || 'No contacts found')
                    : (t('noStatsYet') || 'No statistics available')
                  }
                </div>
              )}

              {contactsWithStats.length === 0 && !searchQuery && (
                <div className="px-4 py-8 text-center text-gray-500 dark:text-gray-400 text-sm">
                  {t('noStatsYet') || 'No statistics available'}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Divider */}
      <div className="h-8 w-px bg-gray-300 dark:bg-gray-600"></div>

      {/* Date Range Preset Dropdown */}
      <div className="flex items-center gap-2">
        <select
          value={getCurrentPreset()}
          onChange={(e) => e.target.value && handlePresetRange(parseInt(e.target.value))}
          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-wa-green focus:border-transparent"
        >
          <option value="">{t('selectRange') || 'Select Range'}</option>
          {presetRanges.map(preset => (
            <option key={preset.days} value={preset.days}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      {/* Divider */}
      <div className="h-8 w-px bg-gray-300 dark:bg-gray-600"></div>

      {/* Custom Date Range */}
      <div className="flex items-center gap-2">
        <input
          type="date"
          value={formatDate(dateRange.start)}
          onChange={(e) => {
            const start = new Date(e.target.value);
            start.setHours(0, 0, 0, 0);
            setDateRange({ ...dateRange, start });
          }}
          max={formatDate(dateRange.end)}
          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
        <span className="text-gray-500 dark:text-gray-400">-</span>
        <input
          type="date"
          value={formatDate(dateRange.end)}
          onChange={(e) => {
            const end = new Date(e.target.value);
            end.setHours(23, 59, 59, 999);
            setDateRange({ ...dateRange, end });
          }}
          min={formatDate(dateRange.start)}
          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
      </div>
    </div>
  );
};

export default MessageStatsFilters;
