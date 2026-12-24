import { DefaultCustomData } from '../../../utils/functions';

/**
 * Saves only the given fields. The page can be older than the stored contact, so nothing else of it may be sent.
 * A contact that was deleted elsewhere while the page was open is added again with these fields.
 */
export const editContact = async (contactService, contact, fields, options) => {
  if (!options?.keepDeleted && !(await contactService.get(contact.id))) {
    await contactService.create({ id: contact.id, contactInfo: contact.contactInfo, customData: DefaultCustomData() });
  }
  await contactService.updateCustomData(contact.id, fields, options);
};

/** Changes the tags that the contact has now, not those on the page. Returns the new ones. */
export const editTags = async (contactService, contact, change, options) => {
  const stored = await contactService.get(contact.id);
  // The sync has just deleted it.
  if (!stored && options?.keepDeleted) return [];
  const customTags = [...new Set(change(stored?.customData?.customTags || []))];
  await editContact(contactService, contact, { customTags }, options);
  return customTags;
};

const isEmpty = value => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** The fields that differ from the ones that the form was opened with. */
export const changedFields = (opened, fields) => Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
  !(isEmpty(value) && isEmpty(opened?.[key])) && JSON.stringify(value) !== JSON.stringify(opened?.[key])));

const withoutTag = (tags, tag, newTag) => [...new Set(tags.flatMap(other => (other !== tag ? [other] : newTag ? [newTag] : [])))];

/** Removes or renames a tag on all contacts. Returns what does the same with the contacts on the page. */
export const replaceTag = async (contactService, tag, newTag) => {
  for (const contact of await contactService.list()) {
    if (contact.customData?.customTags?.includes(tag)) await editTags(contactService, contact, tags => withoutTag(tags, tag, newTag), { keepDeleted: true });
  }
  return contacts => (contacts || []).map(contact => (contact.customData?.customTags?.includes(tag)
    ? { ...contact, customData: { ...contact.customData, customTags: withoutTag(contact.customData.customTags, tag, newTag) } }
    : contact));
};
