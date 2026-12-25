// Pure helpers for the recipient filters on the bulk-send page.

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
