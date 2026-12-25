import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cake, Check, ChevronDown, ChevronLeft, ChevronRight, ListChecks, Pin, Search, SlidersHorizontal, Upload, Users, X } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { GetDisplayNameFromContact, isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth } from '../../../utils/functions';
import { contactLabels, labelsByIdOf } from '../../Contacts/contactsModel';
import { buildLabelCatalog, buildTagCatalog, labelIdOf, tagsOf } from '../utils/recipientFilters';
import { isGroupContact } from '../../../utils/contactSelectorUtils';
import { getRecipientSafetyFlags } from '../utils/recipientSafety';
import { formatDate } from '../../../utils/localFormat';
import OtherContactsNotice from '../../../components/OtherContactsNotice';

const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-wa-green';
const smallButton = `inline-flex min-h-8 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;
const muted = 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700';
const active = 'bg-wa-green/10 text-wa-green dark:bg-wa-green/20 dark:text-purple-200';
const toggle = (values, value) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];
const birthdayOptions = [
  ['TODAY', 'birthdayToday', isBirthdayToday],
  ['THIS_WEEK', 'birthdayThisWeek', isBirthdayThisWeek],
  ['THIS_MONTH', 'birthdayThisMonth', isBirthdayThisMonth],
];

function FilterChips({ title, items, selected, onChange }) {
  if (!items.length) return null;
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-1">
      <legend className="mb-1 font-medium text-gray-600 dark:text-gray-300">{title}</legend>
      {items.map(({ id, name, count, colorHex }) => (
        <button key={id} type="button" aria-pressed={selected.includes(id)} onClick={() => onChange(id)}
          className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-1 ${focus} ${selected.includes(id)
            ? 'border-wa-green bg-wa-green/10 text-wa-green dark:text-purple-200'
            : 'border-gray-200 bg-white hover:border-wa-green dark:border-gray-600 dark:bg-gray-800'}`}>
          {selected.includes(id) ? <Check size={12} /> : colorHex && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: colorHex }} />}
          <span className="truncate">{name}</span><span className="tabular-nums opacity-75">{count}</span>
        </button>
      ))}
    </fieldset>
  );
}

function RecipientRow({ contact, refused, selected, onToggle, labelMap, tagColors, busy, t }) {
  const info = contact.contactInfo || {};
  const phone = info.formattedPhone || info.phone || contact.id;
  const name = String(GetDisplayNameFromContact(info, info.formattedName || phone) || phone);
  const group = isGroupContact(contact);
  // The person's other ID can be the one that is blocked.
  const flags = getRecipientSafetyFlags(refused || contact);
  const birthday = contact.customData?.birthday;
  const birthdaySoon = isBirthdayThisWeek(birthday) || isBirthdayToday(birthday);
  const tags = tagsOf(contact);
  const labels = contactLabels(contact, labelMap);
  const badge = flags.isBlocked ? 'recipientSafetyBlocked' : flags.isSpam ? 'recipientSafetySpam'
    : flags.isManual ? 'recipientSafetyManual' : group ? 'groups' : flags.isSelf ? 'me' : null;
  const details = [...tags, ...labels.map(label => label.name)].join(' · ');
  const avatar = contact.customData?.profilePicThumb;
  return (
    <button type="button" role="checkbox" aria-checked={selected}
      aria-label={[name, phone, badge && t(badge), selected && t('bsDeselect')].filter(Boolean).join(' · ')}
      disabled={busy || (flags.isHardBlocked && !selected)}
      onClick={() => onToggle(contact.id)}
      className={`flex h-12 w-full items-center gap-2.5 border-b border-gray-100 px-3 text-left last:border-b-0 disabled:opacity-60 dark:border-gray-700 ${focus} ${selected
        ? 'bg-wa-green/10 dark:bg-wa-green/20' : 'hover:bg-gray-50 dark:hover:bg-gray-700/60'}`}>
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected
        ? 'border-wa-green bg-wa-green text-white' : 'border-gray-400 dark:border-gray-500'}`}>
        {selected && <Check size={13} strokeWidth={3} />}
      </span>
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#F3F0FF] text-sm font-semibold text-[#5B3BEA] dark:bg-purple-900 dark:text-purple-100">
        {group ? <Users size={16} /> : Array.from(name)[0]}
        {avatar && <img src={avatar} loading="lazy" alt="" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.hidden = true; }} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium text-gray-900 dark:text-gray-100">
          {info.pin && <Pin size={12} className="shrink-0 text-wa-green" />}
          <span className="truncate" title={name}>{name}</span>
          {birthday && <span className={`inline-flex shrink-0 items-center gap-1 text-[11px] ${birthdaySoon ? 'text-pink-600 dark:text-pink-300' : 'text-gray-500 dark:text-gray-400'}`}>
            <Cake size={12} />{formatDate(birthday, { month: 'short', day: 'numeric' })}
          </span>}
        </span>
        <span className="block truncate text-xs text-gray-500 dark:text-gray-400" title={phone}>{phone}</span>
      </span>
      {badge && !selected && <span className="shrink-0 text-[11px] text-gray-500 dark:text-gray-300">{t(badge)}</span>}
      {details && !selected && <span className="hidden max-w-[27%] items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-200 sm:inline-flex" title={details}>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tagColors[tags[0]] || labels[0]?.colorHex || '#5B3BEA' }} />
        <span className="truncate">{details}</span>
      </span>}
      {selected && <span className="flex shrink-0 flex-col items-end sm:flex-row sm:items-center sm:gap-2">
        {badge && <span className="text-[11px] text-gray-500 dark:text-gray-300">{t(badge)}</span>}
        <span className="inline-flex items-center gap-1 text-xs font-medium text-wa-green dark:text-purple-200">
          <X size={14} />{t('bsDeselect')}
        </span>
      </span>}
    </button>
  );
}

export default function ContactSelectorOriginal({
  picker, selectedContacts, setSelectedContacts, activeTab, onTabChange,
  savedTags, availableTags, tagColors = {}, whatsappLabels,
  phoneInputText, isProcessingPhones, onPhoneInputChange, onProcessPhones, onCsvUpload, csvFileInputRef,
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const list = useRef(null);
  const { tabContacts, filteredContacts, currentPage, totalPages, setPage, rows, reviewing, setSelectedOnly,
    eligible, search, setSearch, tags, labels, birthday, filterCount, setTags, setLabels, setBirthday } = picker;
  const manual = activeTab === 'manual' && !reviewing;
  const count = selectedContacts.size;
  const remaining = eligible.filter(contact => !selectedContacts.has(contact.id)).length;
  const labelMap = useMemo(() => labelsByIdOf(whatsappLabels), [whatsappLabels]);
  const tagOptions = useMemo(() => buildTagCatalog([...(savedTags || []), ...(availableTags || [])], tabContacts)
    .map(tag => ({ ...tag, id: tag.name, colorHex: tagColors[tag.name] })), [savedTags, availableTags, tagColors, tabContacts]);
  const labelOptions = useMemo(() => buildLabelCatalog(whatsappLabels, tabContacts)
    .map(label => ({ ...label, id: labelIdOf(label) })), [whatsappLabels, tabContacts]);

  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [currentPage, activeTab, reviewing, search, tags, labels, birthday]);

  const toggleOne = id => setSelectedContacts(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const selectFiltered = () => setSelectedContacts(previous => {
    const next = new Set(previous);
    eligible.forEach(contact => next.add(contact.id));
    return next;
  });
  const clear = () => {
    setSelectedContacts(new Set());
    setSelectedOnly(false);
  };
  const clearFilters = () => {
    setTags([]);
    setLabels([]);
    setBirthday('');
  };
  const tabs = [['personal', t('personal'), picker.peopleCount], ['group', t('groups'), picker.groupCount], ['manual', t('manual')]];

  return (
    <section aria-label={t('selectContacts')} className="flex min-h-[324px] flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-sm text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-gray-100 px-2 py-1.5 dark:border-gray-700">
        <div className="flex items-center gap-0.5">
          {tabs.map(([key, title, total]) => (
            <button key={key} type="button" className={`${smallButton} ${!reviewing && key === activeTab ? active : muted}`}
              aria-pressed={!reviewing && key === activeTab}
              onClick={() => { setSelectedOnly(false); onTabChange(key); }}>
              {title}{total != null && <span className="tabular-nums opacity-75">{total}</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-pressed={reviewing} onClick={() => setSelectedOnly(!reviewing)}
            disabled={!count} className={`${smallButton} ${reviewing ? active : muted}`}>
            <ListChecks size={15} />{t('bsSelectedCount', { count })}
          </button>
          <button type="button" disabled={!count || isProcessingPhones} onClick={clear}
            className={`${smallButton} text-gray-600 hover:bg-red-50 hover:text-red-700 dark:text-gray-300 dark:hover:bg-red-900/30 dark:hover:text-red-300`}>
            <X size={14} />{t('bsClearRecipients', { count })}
          </button>
        </div>
      </div>

      <input ref={csvFileInputRef} type="file" accept=".csv" onChange={onCsvUpload} className="hidden" />
      {manual ? (
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <label htmlFor="bulk-phone-input" className="font-medium">{t('addPhoneNumbersTitle')}</label>
          <p className="text-xs text-gray-500 dark:text-gray-300">{t('phoneNumbersInputHint')}</p>
          <textarea id="bulk-phone-input" value={phoneInputText} rows={5} disabled={isProcessingPhones}
            onChange={e => onPhoneInputChange(e.target.value)} placeholder={t('phoneNumbersInputPlaceholder')}
            className="w-full rounded-lg border border-gray-300 bg-transparent p-2 text-sm dark:border-gray-600" />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => csvFileInputRef.current?.click()} disabled={isProcessingPhones} className={`${smallButton} ${muted}`}>
              <Upload size={15} />{t('uploadCSVFile')}
            </button>
            <button type="button" onClick={onProcessPhones} disabled={!phoneInputText.trim() || isProcessingPhones}
              className={`${smallButton} bg-wa-green text-white`}>{t(isProcessingPhones ? 'processing' : 'addAndSelect')}</button>
          </div>
        </div>
      ) : (
        <>
          {reviewing ? (
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1 text-xs">
              <span>{t('bsReviewAllRecipients')}</span>
              <button type="button" onClick={() => setSelectedOnly(false)} className={`${smallButton} ${active}`}>{t('bsBack')}</button>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 px-3 pt-2">
                <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-gray-200 px-2.5 focus-within:border-wa-green dark:border-gray-600">
                  <Search size={16} className="shrink-0 text-gray-400" />
                  <input type="search" aria-label={t('searchContacts')} placeholder={t('searchContacts')} value={search}
                    onChange={e => setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
                </label>
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
                  className={`${smallButton} ${expanded || filterCount ? active : muted}`}>
                  <SlidersHorizontal size={15} />{t('filters')}{filterCount > 0 && <span>({filterCount})</span>}
                  <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
                </button>
                <button type="button" onClick={() => csvFileInputRef.current?.click()} title={t('uploadCSVFile')} aria-label={t('uploadCSVFile')}
                  className={`${smallButton} ${muted}`} disabled={isProcessingPhones}><Upload size={16} /></button>
              </div>
              {expanded && (
                <div role="region" aria-label={t('filters')} className="mx-3 mt-2 max-h-[min(20vh,8rem)] min-h-[3rem] space-y-2 overflow-y-auto overscroll-contain rounded-lg bg-gray-50 p-2 text-xs dark:bg-gray-900">
                  {filterCount > 0 && <button type="button" className="float-right text-wa-green" onClick={clearFilters}>{t('clearFilters')}</button>}
                  <FilterChips title={t('customTags')} items={tagOptions} selected={tags} onChange={id => setTags(toggle(tags, id))} />
                  <FilterChips title={t('whatsappLabels')} items={labelOptions} selected={labels} onChange={id => setLabels(toggle(labels, id))} />
                  <FilterChips title={t('birthdayFilter')} items={birthdayOptions.map(([id, key, matches]) => ({
                    id, name: t(key), count: tabContacts.filter(contact => matches(contact.customData?.birthday)).length,
                  }))} selected={[birthday]} onChange={id => setBirthday(id === birthday ? '' : id)} />
                </div>
              )}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 px-3 py-1 text-xs">
                <span className="text-gray-500 dark:text-gray-300">{t('bsMatchingRecipients', { count: filteredContacts.length })}</span>
                {picker.hiddenCount > 0 && <button type="button" className="text-amber-800 underline dark:text-amber-300"
                  onClick={() => setSelectedOnly(true)}>{t('bsOutsideList', { count: picker.hiddenCount })}</button>}
                <button type="button" disabled={!remaining || isProcessingPhones} onClick={selectFiltered}
                  className={`${smallButton} text-wa-green dark:text-purple-200`}>{t('bsSelectFiltered', { count: eligible.length })}</button>
              </div>
              <OtherContactsNotice count={picker.othersCount} showing={picker.showOthers} onChange={picker.setShowOthers} className="shrink-0 px-3 pb-1" />
            </>
          )}

          <div ref={list} className="min-h-[6rem] flex-1 overflow-y-auto overscroll-contain border-t border-gray-100 dark:border-gray-700" role="group" aria-label={t('contactList')}>
            {rows.length ? rows.map(contact => (
              <RecipientRow key={contact.id} contact={contact} refused={picker.refused.get(contact.id)} selected={selectedContacts.has(contact.id)}
                onToggle={toggleOne} labelMap={labelMap} tagColors={tagColors} busy={isProcessingPhones} t={t} />
            )) : <p className="p-5 text-center text-sm text-gray-500 dark:text-gray-400">{t('noContactsFound')}</p>}
          </div>
          {totalPages > 1 && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-gray-100 px-3 py-1 text-xs tabular-nums dark:border-gray-700">
              <span>{picker.offset + 1}–{picker.offset + rows.length} / {filteredContacts.length}</span>
              <div className="flex items-center gap-1">
                <button type="button" className={`${smallButton} ${muted}`} disabled={currentPage <= 1} aria-label={t('bsPrevRecipients')} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>
                <span>{currentPage} / {totalPages}</span>
                <button type="button" className={`${smallButton} ${muted}`} disabled={currentPage >= totalPages} aria-label={t('bsNextRecipients')} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
