import React, { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, Tag } from 'lucide-react';
import { countActiveFilters } from '../contactsModel';

const CED_DAY_OPTIONS = [7, 30, 60, 90, 180];

const Chip = ({ active, onClick, children }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={`flex-none whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium ${
      active
        ? 'border-[#5B3BEA] bg-[#5B3BEA] text-white'
        : 'border-gray-200 bg-white text-gray-700 hover:border-[#5B3BEA] hover:text-[#4A2BC9] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
    }`}
  >
    {children}
  </button>
);

/** A WhatsApp label filter pill with the label's colour dot and contact count. */
const LabelPill = ({ label, active, count, onClick }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={`inline-flex flex-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium ${
      active
        ? 'border-[#5B3BEA] bg-[#F3F0FF] text-[#4A2BC9] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
        : 'border-gray-200 bg-white text-gray-700 hover:border-[#5B3BEA] hover:text-[#4A2BC9] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
    }`}
  >
    <span
      className="h-2 w-2 flex-none rounded-full bg-gray-400"
      style={label.colorHex ? { backgroundColor: label.colorHex } : undefined}
      aria-hidden="true"
    />
    {label.name}
    {count != null && <span className="tabular-nums text-gray-400">{count}</span>}
  </button>
);

const Toggle = ({ checked, onChange, children }) => (
  <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-sm text-gray-700 dark:text-gray-200">
    {children}
    <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 rounded accent-[#5B3BEA]" />
  </label>
);

const selectClass =
  'w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 focus:border-[#5B3BEA] focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200';

/**
 * Search, tag chips and a "More filters" menu holding the less-used filters.
 */
const ContactsToolbar = ({
  searchTerm,
  onSearchChange,
  customTags,
  selectedTag,
  onSelectTag,
  onManageTags,
  showTagTools,
  whatsappLabels,
  selectedLabel,
  onSelectLabel,
  filters,
  setters,
  t,
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const activeCount = countActiveFilters(filters);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const clearAll = () => {
    setters.setBirthdayFilter(null);
    setters.setEnableCedFilter(false);
    setters.setShowManualOnly(false);
    setters.setShowSpamOnly(false);
    setters.setShowSelectedOnly(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{t('ctSearch')}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('ctSearch')}
            className="w-full rounded-full border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-800 placeholder:text-gray-400 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
          />
        </label>
        <div className="relative" ref={ref}>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-sm font-medium ${
              activeCount > 0
                ? 'border-[#5B3BEA] text-[#4A2BC9] dark:text-[#B9A8FF]'
                : 'border-gray-200 text-gray-700 hover:border-[#5B3BEA] dark:border-gray-600 dark:text-gray-200'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            {t('ctMoreFilters')}
            {activeCount > 0 && (
              <span className="rounded-full bg-[#5B3BEA] px-1.5 text-xs leading-5 text-white">{activeCount}</span>
            )}
          </button>
          {open && (
            <div role="dialog" aria-label={t('ctMoreFilters')} className="absolute right-0 top-11 z-20 w-72 rounded-2xl border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-600 dark:bg-gray-800">
              <label className="block pb-3">
                <span className="mb-1 block text-xs text-gray-500 dark:text-gray-400">{t('birthday')}</span>
                <select
                  value={filters.birthdayFilter || ''}
                  onChange={(e) => setters.setBirthdayFilter(e.target.value || null)}
                  className={selectClass}
                >
                  <option value="">{t('allBirthdays')}</option>
                  <option value="today">{t('birthdayToday')}</option>
                  <option value="thisWeek">{t('birthdayThisWeek')}</option>
                  <option value="thisMonth">{t('birthdayThisMonth')}</option>
                </select>
              </label>
              <Toggle checked={filters.enableCedFilter} onChange={(e) => setters.setEnableCedFilter(e.target.checked)}>
                {t('ctContractSoon')}
              </Toggle>
              {filters.enableCedFilter && (
                <select
                  value={filters.cedFilterDays}
                  onChange={(e) => setters.setCedFilterDays(Number(e.target.value))}
                  aria-label={t('ctContractWithin')}
                  className={`${selectClass} mb-2`}
                >
                  {CED_DAY_OPTIONS.map((days) => (
                    <option key={days} value={days}>{t('ctWithinDays', { count: days })}</option>
                  ))}
                </select>
              )}
              <Toggle checked={filters.showSelectedOnly} onChange={() => setters.setShowSelectedOnly(!filters.showSelectedOnly)}>
                {t('ctSelectedOnly')}
              </Toggle>
              <Toggle checked={filters.showManualOnly} onChange={() => setters.setShowManualOnly(!filters.showManualOnly)}>
                {t('ctAddedByHand')}
              </Toggle>
              <Toggle checked={filters.showSpamOnly} onChange={() => setters.setShowSpamOnly(!filters.showSpamOnly)}>
                {t('ctMarkedSpam')}
              </Toggle>
              {activeCount > 0 && (
                <button type="button" onClick={clearAll} className="mt-2 text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                  {t('ctClearFilters')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
      <div className="wa-pro-no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
        <Chip active={!selectedTag} onClick={() => onSelectTag(null)}>{t('ctAllTags')}</Chip>
        {customTags.map((tag) => (
          <Chip key={tag} active={selectedTag === tag} onClick={() => onSelectTag(selectedTag === tag ? null : tag)}>
            {tag}
          </Chip>
        ))}
      </div>
        <button
          type="button"
          onClick={onManageTags}
          aria-expanded={showTagTools}
          className="flex-none whitespace-nowrap px-1 text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]"
        >
          {showTagTools ? t('ctDoneManagingTags') : t('ctManageTags')}
        </button>
      </div>

      {whatsappLabels?.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="inline-flex flex-none items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400">
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            {t('ctWhatsAppLabels')}
          </span>
          <div
            role="group"
            aria-label={t('ctWhatsAppLabels')}
            className="wa-pro-no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]"
          >
            <Chip active={selectedLabel == null} onClick={() => onSelectLabel(null)}>{t('ctAnyLabel')}</Chip>
            {whatsappLabels.map((label) => {
              const id = String(label.id);
              const active = selectedLabel != null && String(selectedLabel) === id;
              return (
                <LabelPill
                  key={id}
                  label={label}
                  active={active}
                  count={label.count}
                  onClick={() => onSelectLabel(active ? null : label.id)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default ContactsToolbar;
