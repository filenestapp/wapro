import type { DbContact, WAListState } from '../../types/whatsapp';
import type { WAProDatabase } from '../../utils/database/schema';
import { linkKey, STATE_PREFIX } from './keys';

export const BEFORE_TAG_EDIT = 'tags:before-edit';
export const editKey = (number: string, tag: string, id: string) => `${STATE_PREFIX}edit:${number}:${tag}:${id}`;

export interface LocalEdit {
  stamp: string; session: string; id: string; tagId: string; name: string; labelId: string; mark?: string;
  wanted: boolean; labelled: string[]; chats: string[]; readAt: number;
  version: number; created: number;
}

/** Called inside the same transaction that saved the contact. */
export async function recordEdit(db: WAProDatabase, number: string, session: string, page: WAListState | null, before: DbContact, after: DbContact) {
  const id = before.id;
  const from = before.customData.customTags ?? [];
  const to = after.customData.customTags ?? [];
  const changed = new Set([...from, ...to].filter(name => from.includes(name) !== to.includes(name)));
  const links = new Map<string, Pick<LocalEdit, 'tagId' | 'labelId' | 'mark'>>();
  if (!changed.size) return links;
  const other = page?.linked[id];
  const ids = other && !(await db.contacts.get(other)) ? [id, other] : [id];
  const chats = ids.filter(chat => page?.chatIds.includes(chat)).sort();
  for (const tag of await db.customTags.toArray()) {
    if (!changed.has(tag.name)) continue;
    const key = editKey(number, tag.id!, id);
    const link = (await db.settings.get(linkKey(number, tag.id!)))?.value;
    if (link?.on) links.set(tag.name, { tagId: tag.id!, labelId: link.labelId, mark: link.mark });
    const label = page?.lists.find(item => item.id === link?.labelId);
    const row = await db.settings.get(STATE_PREFIX + tag.id);
    if (row?.value?.answers?.[id] || row?.value?.asked?.includes(id)) {
      delete row.value.answers?.[id];
      row.value.asked = row.value.asked?.filter((who: string) => who !== id);
      await db.settings.put(row);
    }
    if (!link?.on || !page?.hasLabels || !label || label.unreadable || !chats.length) {
      await db.settings.delete(key);
      continue;
    }
    const value: LocalEdit = {
      stamp: crypto.randomUUID(), session, id, tagId: tag.id!, name: tag.name, labelId: link.labelId, mark: link.mark,
      wanted: to.includes(tag.name), chats, labelled: chats.filter(chat => label.chats.includes(chat)),
      readAt: page.readAt, version: after.version ?? 1, created: Number(after.createdAt),
    };
    await db.settings.put({ key, value, updatedAt: new Date() });
  }
  return links;
}
