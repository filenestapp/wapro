import { useEffect, useMemo, useState } from 'react';
import { isPersonalContact } from '../../../utils/contactSelectorUtils';
import { getFilteredContact } from '../../../utils/common';
import { getDaysUntilBirthday, isBirthdayToday, isBirthdayThisWeek, isBirthdayThisMonth } from '../../../utils/functions';
import { hasAnyLabel, tagsOf } from '../utils/recipientFilters';
import { onePerPerson, refusedContacts } from '../../../utils/contactPairs';
import { isOwnContact } from '../../../utils/ownContacts';

const PAGE_SIZE = 20;
const emptyList = [];
const birthdays = { TODAY: isBirthdayToday, THIS_WEEK: isBirthdayThisWeek, THIS_MONTH: isBirthdayThisMonth };

function birthdayRank(contact) {
  const date = contact.customData?.birthday;
  return isBirthdayThisWeek(date) ? getDaysUntilBirthday(date) : 8;
}

function priority(a, b) {
  const pinned = Number(b.contactInfo?.pin === true) - Number(a.contactInfo?.pin === true);
  if (pinned) return pinned;
  return birthdayRank(a) - birthdayRank(b) || (b.customData?.lastMessageTimestamp ?? 0) - (a.customData?.lastMessageTimestamp ?? 0);
}

export function useContactFilters(contacts, groups, activeTab, selected, contactMap) {
  const [search, setSearch] = useState('');
  const [tags, setTags] = useState([]);
  const [labels, setLabels] = useState([]);
  const [birthday, setBirthday] = useState('');
  const [showOthers, setShowOthers] = useState(false);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const reviewing = selectedOnly && selected.size > 0;
  const filterCount = tags.length + labels.length + Number(Boolean(birthday));

  const people = useMemo(() => {
    let seenSelf = false;
    return contacts.filter(contact => {
      const info = contact.contactInfo;
      if (!contact.id || contact.id === '0@c.us' || info?.isGroup) return false;
      if (!isPersonalContact(contact) && contact.serverName !== 'Personal' && !info?.isManual) return false;
      if (!info?.isMe) return true;
      if (seenSelf) return false;
      seenSelf = true;
      return true;
    });
  }, [contacts]);
  const tabContacts = activeTab === 'personal' ? people : activeTab === 'group' ? groups : emptyList;

  // Search, counts, pagination and select-all use the same set. An immediate
  // search prevents a click selecting results for the previous query.
  const matching = useMemo(() => tabContacts.filter(contact =>
    (!tags.length || tagsOf(contact).some(tag => tags.includes(tag))) &&
    hasAnyLabel(contact, labels) &&
    (!birthday || birthdays[birthday](contact.customData?.birthday))
  ).sort(priority), [tabContacts, tags, labels, birthday]);
  // People that the user never had contact with are only listed when asked for. "Select all" then takes only them.
  const [own, others] = useMemo(() => {
    const found = search.trim() ? getFilteredContact(matching, search.trim().toLowerCase()) : matching;
    return [found.filter(isOwnContact), found.filter(contact => !isOwnContact(contact))].map(list => onePerPerson(list, people, selected));
  }, [matching, search, people, selected]);
  const results = showOthers ? others : own;

  // The review view includes every selected ID, even on another tab or
  // outside the filters. A missing contact can still be explicitly removed.
  const filteredContacts = useMemo(() => reviewing
    ? Array.from(selected, id => contactMap.get(id) || { id })
    : results, [reviewing, selected, contactMap, results]);
  const refused = useMemo(() => refusedContacts([...contacts, ...groups]), [contacts, groups]);
  const eligible = useMemo(() => results.filter(contact => !refused.has(contact.id)), [results, refused]);
  // A filter can change after selection. Only summarize tags that describe
  // the recipients and never imply that an unrelated selection is filtered.
  const recipientTags = useMemo(() => {
    if (!tags.length || !selected.size) return [];
    const represented = new Set();
    for (const id of selected) {
      const matches = tagsOf(contactMap.get(id)).filter(tag => tags.includes(tag));
      if (!matches.length) return [];
      matches.forEach(tag => represented.add(tag));
    }
    return tags.filter(tag => represented.has(tag));
  }, [tags, selected, contactMap]);
  const hiddenCount = reviewing ? 0 : selected.size - results.filter(contact => selected.has(contact.id)).length;
  const totalPages = Math.max(1, Math.ceil(filteredContacts.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * PAGE_SIZE;

  useEffect(() => { setPage(1); }, [activeTab, search, tags, labels, birthday, reviewing, showOthers]);
  // Another tab or filter starts with the own contacts again.
  useEffect(() => { setShowOthers(false); }, [activeTab, tags, labels, birthday, reviewing]);
  useEffect(() => { if (!selected.size) setSelectedOnly(false); }, [selected.size]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const peopleCount = useMemo(() => onePerPerson(people.filter(isOwnContact), people).length, [people]);

  return {
    search, setSearch, tags, setTags, labels, setLabels, birthday, setBirthday,
    filterCount, reviewing, setSelectedOnly, hiddenCount, tabContacts, filteredContacts, recipientTags,
    othersCount: others.length, showOthers, setShowOthers,
    peopleCount, groupCount: groups.length, eligible, refused,
    currentPage, totalPages, setPage, offset,
    rows: filteredContacts.slice(offset, offset + PAGE_SIZE),
  };
}
