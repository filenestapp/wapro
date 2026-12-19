// Pure helpers for the recipient filters on the bulk-send page.
import { buildLabelCatalog, labelIdOf } from '../../Contacts/contactsModel';

export { buildLabelCatalog, labelIdOf };

export function tagsOf(contact) {
  const raw = contact?.customData?.customTags;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw) return [raw];
  return [];
}

/**
 * Every custom tag worth filtering by, with how many of `contacts` carry it.
 * Saved tags come first in their saved order (even when no contact has them yet),
 * then tags only seen on contacts, so none are hidden.
 */
export function buildTagCatalog(tagNames, contacts) {
  const entries = new Map();
  (tagNames || []).forEach((name) => {
    if (name && !entries.has(name)) entries.set(name, { name, count: 0 });
  });
  const extras = [];
  (contacts || []).forEach((contact) => {
    new Set(tagsOf(contact)).forEach((name) => {
      if (!name) return;
      let entry = entries.get(name);
      if (!entry) {
        entry = { name, count: 0 };
        entries.set(name, entry);
        extras.push(entry);
      }
      entry.count += 1;
    });
  });
  const saved = Array.from(entries.values()).filter((entry) => !extras.includes(entry));
  extras.sort((a, b) => a.name.localeCompare(b.name));
  return [...saved, ...extras];
}

/** True when the contact has any of the selected WhatsApp labels (ids compared as strings). */
export function hasAnyLabel(contact, selectedLabels) {
  if (!selectedLabels || selectedLabels.length === 0) return true;
  const wanted = new Set(selectedLabels.map(labelIdOf));
  const labels = contact?.contactInfo?.labels;
  return Array.isArray(labels) && labels.some((label) => wanted.has(labelIdOf(label)));
}
