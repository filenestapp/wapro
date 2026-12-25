// Pure helpers for the Groups page, kept apart from React so they can be tested.
import { GetDisplayNameFromContact } from '../../utils/functions';
import { isGroupContact } from '../../utils/contactSelectorUtils';
import { memberName, memberPhone } from '../../utils/groupMembers';
import { areTwoKinds } from '../../utils/contactPairs';
import { isOwnContact } from '../../utils/ownContacts';

const MEDIA_LABELS = {
  image: 'gpTypeImage',
  video: 'gpTypeVideo',
  gif: 'gpTypeVideo',
  audio: 'gpTypeVoice',
  ptt: 'gpTypeVoice',
  document: 'gpTypeFile',
  sticker: 'gpTypeSticker',
};

const lastSeconds = ({ contactInfo, customData }) => Math.max(contactInfo?.preview?.t || 0, customData?.lastMessageTimestamp || 0);

/** The last message as a text or a translation key. The body of a file is a small picture, never a text to show. */
export function lastMessageOf(preview) {
  if (!preview) return {};
  if (MEDIA_LABELS[preview.type]) return { labelKey: MEDIA_LABELS[preview.type] };
  return !preview.type || preview.type === 'chat' ? { text: preview.body || '' } : {};
}

/** Whether the user can write in a group, or undefined while WhatsApp does not say. */
export const canSendIn = ({ isMember, onlyAdminsSend, role } = {}) =>
  (isMember && onlyAdminsSend !== undefined ? !onlyAdminsSend || role !== 'member' : isMember === false ? false : undefined);

/** Why no message can be sent to a group, as a translation key, for each group where WhatsApp says so. */
export const closedGroupsOf = (infos) => new Map((infos || []).filter((info) => canSendIn(info) === false)
  .map(({ id, isMember }) => [id, isMember ? 'gpAdminsSend' : 'gpLeft']));

/**
 * The groups of the list, newest first. `infos` is what WhatsApp knows about them now. While it does not say,
 * `role`, `isMember` and `canSend` are undefined: that is neither yes nor no.
 */
export function buildGroups(contacts, infos, syncedIds, formerIds = new Set()) {
  const infoById = new Map((infos || []).map((info) => [info.id, info]));
  return (contacts || [])
    .filter((contact) => isGroupContact(contact) && !infoById.get(contact.id)?.isCommunity)
    .map((contact) => {
      const info = infoById.get(contact.id) || {};
      const { isMember, role, onlyAdminsSend } = info;
      return {
        id: contact.id,
        contact,
        name: GetDisplayNameFromContact(contact.contactInfo, contact.id.split('@')[0]),
        tags: contact.customData?.customTags || [],
        last: lastMessageOf(contact.contactInfo?.preview),
        time: lastSeconds(contact) * 1000,
        memberCount: info.memberCount,
        isMember,
        role,
        onlyAdminsSend,
        canSend: canSendIn(info),
        isSynced: syncedIds.has(contact.id),
        wasSynced: formerIds.has(contact.id),
      };
    })
    .sort((a, b) => b.time - a.time || a.name.localeCompare(b.name));
}

export const FILTERS = {
  all: () => true,
  admin: ({ role }) => role === 'admin' || role === 'owner',
  send: ({ canSend }) => canSend === true,
  sync: ({ isSynced }) => isSynced,
};

export function filterGroups(groups, filter, search) {
  const text = search.trim().toLowerCase();
  return groups.filter((group) => FILTERS[filter](group) && group.name.toLowerCase().includes(text));
}

/** People who are already in the user's contacts, by ID. The strangers of groups are saved too, but do not count. */
export function customersById(contacts) {
  const customers = new Map((contacts || [])
    .filter((contact) => !isGroupContact(contact) && !contact.contactInfo?.isMe && isOwnContact(contact))
    .map((contact) => [contact.id, contact]));
  // The person's other ID, with or without a phone number, if only that one is in the group.
  const others = new Map([...customers.values()].flatMap((contact) => (contact.contactInfo?.duplicateIds?.length === 1
    && areTwoKinds(contact.id, contact.contactInfo.duplicateIds[0]) ? [[contact.contactInfo.duplicateIds[0], contact]] : [])));
  return new Map([...others, ...customers]);
}

/** The members with their saved contact as `customer`: the same ID, or the other one that WhatsApp links with it. */
export const withCustomers = (members, customers) => (members || []).map((member) => ({
  ...member,
  customer: member.isMe ? undefined : customers.get(member.id) || customers.get(member.linkedId),
}));

const customerName = ({ contactInfo }) => (contactInfo?.name ? contactInfo.name : '');

/** The name that the user gave a customer, otherwise the one of the member. */
export const shownName = (member) => (member.customer && customerName(member.customer)) || memberName(member);

/** WhatsApp replaces digits of a hidden number by dots. */
const isWhole = (phone) => /^\+?[\d\s().-]+$/.test(phone);

/** The saved number of a customer. WhatsApp can hide it in the group. */
export const shownPhone = (member) => {
  const saved = member.customer ? memberPhone({ ...member.customer.contactInfo, id: member.customer.id }) : '';
  return isWhole(saved) ? saved : memberPhone(member) || saved;
};

export function filterMembers(members, search, onlyCustomers) {
  const text = search.trim().toLowerCase();
  const digits = /^[\d\s+().-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  return members.filter((member) => {
    if (onlyCustomers && !member.customer) return false;
    return `${shownName(member)} ${memberName(member)}`.toLowerCase().includes(text)
      || (!!digits && shownPhone(member).replace(/\D/g, '').includes(digits));
  });
}

/** A name that begins like a formula must stay a text when the file is opened in a spreadsheet. */
const cell = (value) => `"${String(value ?? '').replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
const phoneCell = (value) => (/^\+?[\d\s().-]*$/.test(value) ? `"${value}"` : cell(value));

/** Name, number and tags of the customers in a group. Nobody else gets into the file. */
export const customersCsv = (members) => [
  'Name,Phone,Tags',
  ...members.filter(({ customer }) => customer).map((member) => [
    phoneCell(shownName(member)), // the name of some is their number
    phoneCell(isWhole(shownPhone(member)) ? shownPhone(member) : ''),
    cell((member.customer.customData?.customTags || []).join('; ')),
  ].join(',')),
].join('\r\n');

export const csvFileName = (groupName, date = new Date()) =>
  `${groupName.replace(/[\\/:*?"<>|\s\p{Cc}]+/gu, ' ').trim().slice(0, 60) || 'group'}-${date.toISOString().slice(0, 10)}.csv`;
