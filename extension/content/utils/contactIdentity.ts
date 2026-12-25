export const serializedId = (id: any): string => id?._serialized ?? (typeof id === 'string' ? id : '');

const isNumber = (id: string) => id.endsWith('@c.us');
const isLid = (id: string) => id.endsWith('@lid');

/** The IDs that WhatsApp links with each ID, and those for which it could be asked. */
interface Links { of: Map<string, Set<string>>; asked: Set<string> }

/**
 * What WhatsApp itself links: an ID with the phone number (@c.us) and one without it (@lid). Shown texts like
 * `formattedPhone` do not count: they are not always a full number.
 */
function allLinks(contacts: any[]): Links {
  const links: Links = { of: new Map(), asked: new Set() };
  const link = (a: string, b: string) => links.of.set(a, (links.of.get(a) ?? new Set()).add(b));
  const cache = window.WPP?.whatsapp?.lidPnCache;
  const ask = (method: 'getPhoneNumber' | 'getCurrentLid', id: any): string => {
    if (!cache?.[method]) return '';
    try {
      const other = serializedId(cache[method](id));
      links.asked.add(serializedId(id));
      return other;
    } catch {
      return '';
    }
  };
  for (const contact of contacts) {
    const id = serializedId(contact?.id);
    const others = isLid(id) ? [serializedId(contact.phoneNumber), ask('getPhoneNumber', contact.id)].filter(isNumber)
      : isNumber(id) ? [serializedId(contact.lid), ask('getCurrentLid', contact.id)].filter(isLid)
        : [];
    for (const other of others) {
      link(id, other);
      link(other, id);
    }
  }
  return links;
}

/**
 * For the ID of a person the other one. An ID that is linked with more than one other ID is left out, because it is
 * not sure who that is.
 */
export function linkedIds(contacts: any[]): Map<string, string> {
  const links = allLinks(contacts).of;
  const only = (id: string) => (links.get(id)!.size === 1 ? [...links.get(id)!][0] : undefined);
  return new Map([...links.keys()].flatMap(id => {
    const other = only(id);
    return other && only(other) ? [[id, other] as const] : [];
  }));
}

/** The ID of a number that is shown in full. A hidden one has other signs or words in it. */
function shownNumberId(text: unknown): string {
  if (typeof text !== 'string') return '';
  // Without the invisible signs for the direction of the text, and with one kind of dash.
  const shown = text.replace(/\p{Cf}/gu, '').replace(/\p{Pd}/gu, '-');
  return /^[\d\s+().-]+$/.test(shown) && /\d/.test(shown) ? `${shown.replace(/\D/g, '')}@c.us` : '';
}

/**
 * All IDs that belong to blocked ones over any link, also if it is not clear: a blocked person must not get an answer.
 * For the same reason a number that is shown in full counts here if WhatsApp has no link for the contact.
 * `unsure` are the contacts of which WhatsApp cannot say now whether one of the blocked IDs is theirs.
 */
export function withLinkedIds(blockedIds: Iterable<string>, contacts: any[]): { ids: Set<string>; unsure: Set<string> } {
  const { of, asked } = allLinks(contacts);
  const ids = new Set(blockedIds);
  for (const { id, formattedPhone } of contacts) {
    const [own, shown] = [serializedId(id), shownNumberId(formattedPhone)];
    if (!isLid(own) || of.has(own) || !shown) continue;
    of.set(own, new Set([shown]));
    of.set(shown, (of.get(shown) ?? new Set()).add(own));
  }
  // A set goes on with what is added meanwhile.
  for (const id of ids) of.get(id)?.forEach(other => ids.add(other));
  const unlinked = [...ids].filter(id => !of.has(id));
  const [hasLid, hasNumber] = [unlinked.some(isLid), unlinked.some(isNumber)];
  const isUnsure = (id: string) => !ids.has(id) && !of.has(id) && !asked.has(id) && ((isLid(id) && hasNumber) || (isNumber(id) && hasLid));
  return { ids, unsure: new Set(contacts.map(contact => serializedId(contact?.id)).filter(isUnsure)) };
}
