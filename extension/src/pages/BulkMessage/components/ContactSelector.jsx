import React, { useRef } from 'react';
import { Search, Users, Upload, X } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Switch from '../../../components/ui/Switch';

/**
 * ContactSelector Component
 * Original contact selector UI from backup file
 */
const ContactSelector = ({
  activeTab,
  onTabChange,
  contacts,
  groups,
  paginatedContacts,
  selectedContacts,
  contactSearch,
  onSearchChange,
  selectedTags,
  selectedLabels,
  selectedBirthdayFilter,
  showSelectedOnly,
  availableTags,
  availableLabels,
  tagColors,
  isTagsFilterExpanded,
  isLabelsFilterExpanded,
  isBirthdayFilterExpanded,
  onTagsChange,
  onLabelsChange,
  onBirthdayFilterChange,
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
  isBirthdayToday,
  isBirthdayThisWeek,
  getDaysUntilBirthday,
  showPhoneInput,
  phoneInputText,
  isProcessingPhones,
  onPhoneInputToggle,
  onPhoneInputChange,
  onProcessPhones,
  isCollapsed,
  onToggleCollapse,
  onShowSelectedOnlyChange,
  onCsvUpload,
  csvFileInputRef
}) => {
  const { t } = useTranslation();

  return (
    <div className={`card ${isCollapsed ? '' : ''}`}>
      <div className="flex items-center justify-between mb-4 cursor-pointer" onClick={onToggleCollapse}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('selectContacts')}
        </h3>
        <div className="text-gray-400">
          {isCollapsed ? '▶' : '▼'}
        </div>
      </div>

      {!isCollapsed && (
        <>
          {/* Tab Selection */}
          <div className="flex space-x-2 mb-4">
            <button
              onClick={() => onTabChange('personal')}
              className={`px-4 py-2 rounded-md text-sm font-medium ${
                activeTab === 'personal'
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {t('contacts')} ({contacts.length})
            </button>
            <button
              onClick={() => onTabChange('group')}
              className={`px-4 py-2 rounded-md text-sm font-medium ${
                activeTab === 'group'
                  ? 'bg-wa-green text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
              }`}
            >
              {t('groups')} ({groups.length})
            </button>
          </div>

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

            {/* Phone Input */}
            {showPhoneInput && (
              <div className="mt-3 p-4 bg-gray-50 dark:bg-gray-700 rounded-lg border">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('addPhoneNumbersTitle')}
                  </h4>
                  <button
                    onClick={onPhoneInputToggle}
                    className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    <X size={16} />
                  </button>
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
                <div className="flex justify-end space-x-2 mt-3">
                  <button
                    onClick={() => {
                      onPhoneInputChange('');
                      onPhoneInputToggle();
                    }}
                    className="px-3 py-1 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    onClick={onProcessPhones}
                    disabled={!phoneInputText.trim() || isProcessingPhones}
                    className="px-3 py-1 text-sm bg-wa-green text-white rounded hover:bg-wa-green-dark disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
                  >
                    {isProcessingPhones ? (
                      <>
                        <div className="animate-spin w-3 h-3 border border-white border-t-transparent rounded-full mr-1"></div>
                        {t('processing')}
                      </>
                    ) : (
                      t('addAndSelect')
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Filters */}
            <div className="mt-4 space-y-3">
              {/* Tags Filter */}
              {availableTags.length > 0 && (
                <div>
                  <button
                    onClick={onTagsFilterToggle}
                    className="flex items-center space-x-1 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                  >
                    <span>{t('tags')}</span>
                    <span>{isTagsFilterExpanded ? '▼' : '▶'}</span>
                  </button>
                  {isTagsFilterExpanded && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        onClick={() => onTagsChange(['ALL'])}
                        className={`px-2 py-1 text-xs rounded ${
                          selectedTags.includes('ALL')
                            ? 'bg-wa-green text-white'
                            : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {t('all')}
                      </button>
                      {availableTags.map(tag => (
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
                          className={`px-2 py-1 text-xs rounded ${
                            selectedTags.includes(tag) && !selectedTags.includes('ALL')
                              ? 'bg-wa-green text-white'
                              : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                          }`}
                          style={{
                            backgroundColor: selectedTags.includes(tag) && !selectedTags.includes('ALL')
                              ? tagColors[tag]
                              : undefined
                          }}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Birthday Filter */}
              <div>
                <button
                  onClick={onBirthdayFilterToggle}
                  className="flex items-center space-x-1 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                >
                  <span>{t('birthday')}</span>
                  <span>{isBirthdayFilterExpanded ? '▼' : '▶'}</span>
                </button>
                {isBirthdayFilterExpanded && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {['ALL', 'TODAY', 'THIS_WEEK', 'THIS_MONTH'].map(filter => (
                      <button
                        key={filter}
                        onClick={() => onBirthdayFilterChange(filter)}
                        className={`px-2 py-1 text-xs rounded ${
                          selectedBirthdayFilter === filter
                            ? 'bg-wa-green text-white'
                            : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {t(filter === 'ALL' ? 'all' : filter === 'TODAY' ? 'today' : filter === 'THIS_WEEK' ? 'this week' : 'this month')}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Show Selected Only Toggle */}
            <div className="flex items-center justify-end space-x-2 pt-2">
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {t('showSelectedOnly')}
              </span>
              <Switch
                checked={showSelectedOnly}
                onChange={onShowSelectedOnlyChange}
              />
            </div>
          </div>

          {/* Contact List */}
          <div className="mt-4 border-t pt-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm text-gray-600 dark:text-gray-400">
                {selectedContacts.size} {t('selected')}
              </div>
              <button
                onClick={() => onSelectAll(
                  selectedContacts.size === paginatedContacts.length
                    ? new Set()
                    : new Set(paginatedContacts.map(c => c.id))
                )}
                className="text-sm text-wa-green hover:text-wa-green-dark"
              >
                {selectedContacts.size === paginatedContacts.length ? t('deselectAll') : t('selectAll')}
              </button>
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto">
              {paginatedContacts.map((contact) => {
                const isSelected = selectedContacts.has(contact.id);
                const birthday = contact.customData?.birthday;
                const isBirthday = isBirthdayToday(birthday);
                const isThisWeek = isBirthdayThisWeek(birthday);
                const daysUntil = getDaysUntilBirthday(birthday);

                return (
                  <div
                    key={contact.id}
                    className={`flex items-center p-3 rounded-lg border cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-wa-green bg-wa-green/5'
                        : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                    }`}
                    onClick={() => onContactToggle(contact.id)}
                  >
                    <div className="flex-1">
                      <div className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => onContactToggle(contact.id)}
                          className="rounded border-gray-300 text-wa-green focus:ring-wa-green"
                        />
                        <div className="flex-1">
                          <div className="font-medium text-gray-900 dark:text-gray-100">
                            {contact.contactInfo?.name || contact.contactInfo?.formattedName || contact.contactInfo?.phone || 'Unknown'}
                          </div>
                          <div className="text-sm text-gray-500 dark:text-gray-400">
                            {contact.contactInfo?.phone || contact.id}
                          </div>
                          {birthday && (
                            <div className={`text-xs ${isBirthday ? 'text-wa-green font-semibold' : isThisWeek ? 'text-blue-600' : 'text-gray-500'}`}>
                              🎂 {birthday} {daysUntil === 0 ? '(Today!)' : daysUntil <= 7 ? `(${daysUntil} days)` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination */}
            {totalContactPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t">
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  {startContactItem}-{endContactItem} {t('of')} {totalContacts}
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    onClick={onPrevPage}
                    disabled={contactPage === 1}
                    className="px-3 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t('previous')}
                  </button>
                  <span className="text-sm text-gray-600 dark:text-gray-400">
                    {contactPage} / {totalContactPages}
                  </span>
                  <button
                    onClick={onNextPage}
                    disabled={contactPage === totalContactPages}
                    className="px-3 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t('next')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default ContactSelector;