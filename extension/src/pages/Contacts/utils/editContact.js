import { BEFORE_TAG_EDIT } from '../../../services/tagLinks/localEdits';
import { TAGS_EDITED_EVENT } from '../../../services/tagLinks/keys';
import { DefaultCustomData } from '../../../utils/functions';

/**
 * Saves only the given fields. The page can be older than the stored contact, so nothing else of it may be sent.
 * A contact that was deleted elsewhere while the page was open is added again with these fields.
 * `isQuiet`: the tags are being compared with WhatsApp already.
 */
export const editContact = async (contactService, contact, fields, { isQuiet = false, check, ...options } = {}) => {
  const stored = await contactService.get(contact.id);
  check?.();
  if (!options.keepDeleted && !stored) {
    await contactService.create({ id: contact.id, contactInfo: contact.contactInfo, customData: DefaultCustomData() });
  }
  check?.();
  await contactService.updateCustomData(contact.id, fields, options);
  if (fields.customTags && !isQuiet) {
    window.dispatchEvent(new CustomEvent(TAGS_EDITED_EVENT, {
      detail: { id: contact.id, before: stored?.customData?.customTags || [], after: fields.customTags },
    }));
  }
};

/** Changes the tags that the contact has now, not those on the page. Returns the new ones. */
export const editTags = async (contactService, contact, change, options) => {
  if (contactService.editStoredTags) return contactService.editStoredTags(contact, change);
  const detail = {};
  if (!options?.isQuiet) window.dispatchEvent(new CustomEvent(BEFORE_TAG_EDIT, { detail }));
  const stored = await contactService.get(contact.id);
  detail.check?.();
  // The sync has just deleted it.
  if (!stored && options?.keepDeleted) return [];
  if (detail.prepare) {
    const edit = await detail.prepare;
    edit.check();
    if (!stored) {
      const current = await contactService.get(contact.id);
      edit.check();
      if (!current) await contactService.create({ id: contact.id, contactInfo: contact.contactInfo, customData: DefaultCustomData() });
      edit.check();
    }
    let before, after;
    await contactService.updateCustomData(contact.id, {}, {
      ...options,
      tagEdit: {
        ...edit,
        apply(current) {
          edit.check();
          before = current.customData.customTags ?? [];
          after = [...new Set(change(before))];
          return after;
        },
        committed() {
          window.dispatchEvent(new CustomEvent(TAGS_EDITED_EVENT, { detail: { id: contact.id, before, after, links: detail.links } }));
        },
      },
    });
    return after ?? [];
  }
  const customTags = [...new Set(change(stored?.customData?.customTags || []))];
  await editContact(contactService, contact, { customTags }, { ...options, check: detail.check });
  return customTags;
};

const isEmpty = value => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** The fields that differ from the ones that the form was opened with. */
export const changedFields = (opened, fields) => Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
  !(isEmpty(value) && isEmpty(opened?.[key])) && JSON.stringify(value) !== JSON.stringify(opened?.[key])));

const withoutTag = (tags, tag, newTag) => [...new Set(tags.flatMap(other => (other !== tag ? [other] : newTag ? [newTag] : [])))];

/** Removes or renames a tag on all contacts. `mustGoOn` throws to stop. Returns what does the same with the contacts on the page. */
export const replaceTag = async (contactService, tag, newTag, mustGoOn = () => {}) => {
  for (const contact of await contactService.list()) {
    mustGoOn();
    if (contact.customData?.customTags?.includes(tag)) await editTags(contactService, contact, tags => withoutTag(tags, tag, newTag), { keepDeleted: true, isQuiet: true });
  }
  return contacts => (contacts || []).map(contact => (contact.customData?.customTags?.includes(tag)
    ? { ...contact, customData: { ...contact.customData, customTags: withoutTag(contact.customData.customTags, tag, newTag) } }
    : contact));
};
