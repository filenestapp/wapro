type Contact = { id: string; duplicateIds?: string[] | null };

/**
 * For the other ID of a person the contact that lists it. A person has one ID with the phone number (@c.us) and one
 * without it (@lid). Any other list, or an ID in two lists, is not used.
 */
export function getOtherIds(contacts: Contact[]): Map<string, string> {
  const pairs = contacts.flatMap(({ id, duplicateIds: listed }) => {
    const duplicateIds = listed ?? [];
    const kinds = [id, ...duplicateIds].map(each => each.split('@')[1]).sort().join();
    return kinds === 'c.us,lid' ? [[duplicateIds[0], id] as const] : [];
  });
  const count = new Map<string, number>();
  for (const [other] of pairs) count.set(other, (count.get(other) ?? 0) + 1);
  return new Map(pairs.filter(([other]) => count.get(other) === 1));
}
