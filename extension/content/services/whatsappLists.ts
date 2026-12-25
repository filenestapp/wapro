import type { ListAnswer, WAListState } from '../../src/types/whatsapp';
import { debugLogger } from '../utils/debug';

/**
 * WhatsApp's own labels (Business accounts) and lists (all accounts). For WhatsApp they are the same thing. Only the
 * ones that a person has made or uses count: its built-in filters are of other types.
 */
const CUSTOM = 5;
const TEMPLATE = 4;
const CHATS_PER_CHANGE = 50;
const CONFIRM_MS = 3000;

const text = (id: any): string => id?._serialized ?? (id == null ? '' : String(id));
/** Another one after each reload. */
const PAGE = Math.random().toString(36).slice(2);
const removedChats = new Map<string, number>();

/** The labels of a deleted chat are gone too, and the chat can come back without them. */
export function watchChats(): void {
  window.WPP?.whatsapp?.ChatStore?.on?.('remove', (chat: any) => removedChats.set(text(chat?.id), Date.now()));
}

async function until(isDone: () => boolean): Promise<boolean> {
  const end = Date.now() + CONFIRM_MS;
  while (!isDone() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 100));
  return isDone();
}

const allChats = (): any[] => window.WPP?.whatsapp?.ChatStore?.getModelsArray?.() ?? [];
const chatOf = (id: string): any => window.WPP?.whatsapp?.ChatStore?.get?.(id);
const labelOf = (id: string): any => window.WPP?.whatsapp?.LabelStore?.get?.(id);
const membersOf = (label: any): string[] => [...new Set<string>((label?.labelItemCollection?._models ?? [])
  .filter((item: any) => item.parentType === 'Chat')
  .map((item: any) => text(chatOf(text(item.parentId))?.id))
  .filter(Boolean))];

function isEditable(): boolean {
  try {
    return window.WPP?.whatsapp?.functions?.labelsEditingEnabled?.() !== false;
  } catch {
    return false;
  }
}

/** Null while WhatsApp has not loaded its chats. */
export function readLists(): Omit<WAListState, 'linked'> | null {
  const { lists: api, whatsapp } = window.WPP ?? {};
  const chats = allChats();
  if (!api || !whatsapp?.LabelStore || chats.length === 0) return null;
  const colors = new Map(api.list().map(({ id, hexColor }) => [id, hexColor]));
  const labels: any[] = whatsapp.LabelStore.getModelsArray();
  const lists = labels
    .filter((label: any) => label.isActive !== false && [CUSTOM, TEMPLATE].includes(label.type) && label.name?.trim())
    .map((label: any) => ({
      id: String(label.id),
      name: label.name.trim(),
      colorHex: colors.get(String(label.id)) ?? label.hexColor ?? undefined,
      chats: membersOf(label),
      isPreset: label.type === TEMPLATE,
    }));
  return {
    isEditable: isEditable(),
    hasLabels: labels.length > 0,
    lists,
    chatIds: chats.map(({ id }) => text(id)).filter(Boolean),
    removedChats: Object.fromEntries(removedChats),
    page: PAGE,
  };
}

/** The answer has the code of the refusal, because the panel explains it. */
async function answer(run: () => Promise<ListAnswer>): Promise<ListAnswer> {
  try {
    return await run();
  } catch (error: any) {
    debugLogger.error('WhatsApp refused a change of a list:', error);
    return { error: String(error?.code || 'failed') };
  }
}

/**
 * Adds chats to a list and takes others out. `changed` has the ones that are as wanted afterwards: WhatsApp can say yes
 * and do nothing.
 */
export const changeList = (listId: string, add: string[] = [], remove: string[] = []): Promise<ListAnswer> => answer(async () => {
  const api = window.WPP!.lists!;
  const wanted = (ids: string[]) => ids.filter(id => chatOf(id)).slice(0, CHATS_PER_CHANGE);
  const added = wanted(add);
  const removed = wanted(remove);
  if (added.length > 0) await api.addChats(listId, added);
  if (removed.length > 0) await api.removeChats(listId, removed);
  const done = () => {
    const members = new Set(membersOf(labelOf(listId)));
    return [...added.filter(id => members.has(id)), ...removed.filter(id => !members.has(id))];
  };
  await until(() => done().length === added.length + removed.length);
  return { changed: done() };
});

const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));

/** WhatsApp only takes the colours of its own palette. */
function nearestColor(color?: string): string | undefined {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined;
  const wanted = rgb(color);
  const distance = (other: string) => rgb(other).reduce((sum, part, index) => sum + (part - wanted[index]) ** 2, 0);
  try {
    return window.WPP!.lists!.getColorPalette()
      .filter(hex => /^#[0-9a-f]{6}/i.test(hex))
      .sort((a, b) => distance(a) - distance(b))[0];
  } catch {
    return undefined;
  }
}

export const createList = (name: string, color?: string): Promise<ListAnswer> => answer(async () => {
  const id = await window.WPP!.lists!.create(name, [], nearestColor(color));
  return { id: String(id) };
});

export const renameList = (listId: string, name: string): Promise<ListAnswer> => answer(async () => {
  await window.WPP!.lists!.rename(listId, name);
  // Otherwise the old name would look like a rename by a person.
  return await until(() => labelOf(listId)?.name?.trim() === name.trim()) ? {} : { error: 'not_renamed' };
});

export const deleteList = (listId: string): Promise<ListAnswer> => answer(async () => {
  if (labelOf(listId)) await window.WPP!.lists!.remove(listId);
  return {};
});
