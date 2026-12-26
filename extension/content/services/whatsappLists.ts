import type { ListAnswer, WAListState } from '../../src/types/whatsapp';
import { sameName } from '../../src/services/tagLinks/compare';
import { debugLogger } from '../utils/debug';
import { NO_ANSWER } from '../../src/utils/noAnswer';
import { postMessageToWindow } from '../utils/utils';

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
let pageId = crypto.randomUUID();
let account = '';
let revision = 0;
let previous = '';
function ownNumber(): string {
  try { return text(window.WPP?.conn?.getMyUserId?.()); }
  catch { return ''; }
}
export const isAccount = (expected: string) => Boolean(expected) && ownNumber() === expected;
const custom = (label: any) => [CUSTOM, TEMPLATE].includes(label?.type);
const active = (label: any) => label && label.isActive !== false;
const readable = (label: any) => active(label) && label.labelItemCollection?.isLoaded !== false
  && Array.isArray(label.labelItemCollection?._models);
const removedChats = new Map<string, number>();

const page = window as Window & { waProLists?: { scan(): void; stop(): void } };

/** Collections can be replaced even when the label ID stays the same. */
export function watchLists(): void {
  page.waProLists?.stop();
  const bindings = new Map<any, () => void>();
  const bind = (source: any, events: Record<string, (data: any) => void>) => {
    if (!source?.on || bindings.has(source)) return;
    for (const [name, fn] of Object.entries(events)) source.on(name, fn);
    bindings.set(source, () => {
      for (const [name, fn] of Object.entries(events)) source.off?.(name, fn);
    });
  };
  let pending = false;
  const changed = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (page.waProLists?.scan !== scan) return;
      scan();
      postMessageToWindow({ type: 'LISTS_CHANGED' });
    });
  };
  const focus = () => postMessageToWindow({ type: 'LISTS_FOCUS' });
  const labelChanged = (label: any) => { if (!label || custom(label) || bindings.has(label)) changed(); };
  const membership = (type: string, chatId: string, labelIds: string[]) => {
    if (!chatId || !labelIds.length || !isAccount(account)) return changed();
    postMessageToWindow({
      type: 'UPDATE_LABEL_EVENT',
      payload: { chatId, labelIds, type, number: account, page: pageId },
    });
  };
  const scan = () => {
    const { whatsapp, ev } = window.WPP ?? {};
    const { LabelStore, ChatStore } = whatsapp ?? {};
    const live = new Set([LabelStore, ChatStore, ev]);
    bind(ev, {
      'conn.logout': () => { removedChats.clear(); account = ''; previous = ''; },
      'conn.backend_event': name => { if (name === 'app_state_sync_completed') changed(); },
      'chat.update_label': data => membership(data.type, text(data.chat?.id), (data.ids ?? []).map(String)),
    });
    bind(ChatStore, {
      'change:labels': changed,
      // A deleted chat can come back without its labels.
      remove: chat => { removedChats.set(text(chat?.id), Date.now()); changed(); },
    });
    bind(LabelStore, { add: labelChanged, remove: labelChanged, change: labelChanged, reset: changed });
    for (const label of LabelStore?.getModelsArray?.() ?? []) {
      if (!custom(label) || !active(label)) continue;
      live.add(label);
      live.add(label.labelItemCollection);
      bind(label, { change: changed });
      const itemChanged = (type: string) => (item: any) => {
        if (item?.parentType !== 'Chat' || label.id == null) return changed();
        membership(type, text(item.parentId), [String(label.id)]);
      };
      bind(label.labelItemCollection, {
        add: itemChanged('add'), remove: itemChanged('remove'), reset: changed, change: changed,
      });
    }
    for (const [source, detach] of bindings) if (!live.has(source)) {
      detach();
      bindings.delete(source);
    }
  };
  window.addEventListener('focus', focus);
  page.waProLists = { scan, stop() {
    window.removeEventListener('focus', focus);
    for (const detach of bindings.values()) detach();
    bindings.clear();
    delete page.waProLists;
  } };
  scan();
}

async function until(isDone: () => boolean): Promise<boolean> {
  const end = Date.now() + CONFIRM_MS;
  while (!isDone() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 100));
  return isDone();
}

const allChats = (): any[] => window.WPP?.whatsapp?.ChatStore?.getModelsArray?.() ?? [];
const chatOf = (id: string): any => window.WPP?.whatsapp?.ChatStore?.get?.(id);
const labelOf = (id: string): any => window.WPP?.whatsapp?.LabelStore?.get?.(id);
const membersOf = (label: any, includeUnloaded = false): string[] => [...new Set<string>((label?.labelItemCollection?._models ?? [])
  .filter((item: any) => item.parentType === 'Chat')
  .map((item: any) => includeUnloaded ? text(item.parentId) : text(chatOf(text(item.parentId))?.id))
  .filter(Boolean))];

function isEditable(): boolean {
  try {
    return window.WPP?.whatsapp?.functions?.labelsEditingEnabled?.() !== false;
  } catch {
    return false;
  }
}

/** Null while WhatsApp has not loaded its chats. */
export function readLists(knownRevision?: string): Omit<WAListState, 'linked'> | { unchanged: true } | null {
  page.waProLists?.scan();
  const { lists: api, whatsapp } = window.WPP ?? {};
  if (!api || !whatsapp?.LabelStore || !whatsapp.ChatStore?.get) return null;
  if (account !== ownNumber()) {
    account = ownNumber();
    pageId = crypto.randomUUID();
    removedChats.clear();
    previous = '';
  }
  const readAt = Date.now();
  const colors = new Map(api.list().map(({ id, hexColor }) => [id, hexColor]));
  const labels: any[] = whatsapp.LabelStore.getModelsArray();
  const lists = labels
    .filter((label: any) => active(label) && custom(label) && label.name?.trim())
    .map((label: any) => ({
      id: String(label.id),
      name: label.name.trim(),
      colorHex: colors.get(String(label.id)) ?? label.hexColor ?? undefined,
      ...(readable(label) ? { chats: membersOf(label).sort(), storedChats: membersOf(label, true).sort() } : { unreadable: true, chats: [] }),
      isPreset: label.type === TEMPLATE,
    }));
  const labelsOnly = {
    isEditable: isEditable(), hasLabels: labels.length > 0, lists,
    removedChats: Object.fromEntries(removedChats), page: pageId,
  };
  const fingerprint = JSON.stringify(labelsOnly);
  if (fingerprint !== previous) { previous = fingerprint; revision++; }
  const current = `${pageId}:${revision}`;
  if (knownRevision === current) return { unchanged: true };
  const chats = allChats();
  if (!chats.length) return null;
  return { ...labelsOnly, readAt, revision: current, chatIds: chats.map(({ id }) => text(id)).filter(Boolean) };
}

/** The answer has the code of the refusal, because the panel explains it. */
async function answer(expected: string, run: (current: () => boolean) => Promise<ListAnswer>): Promise<ListAnswer> {
  try {
    const wpp = window.WPP;
    const store = wpp?.whatsapp?.LabelStore;
    if (!isAccount(expected) || !wpp?.lists || !store?.get) return { error: 'failed' };
    const current = () => isAccount(expected) && window.WPP?.lists === wpp.lists && window.WPP?.whatsapp?.LabelStore === store;
    const result = await run(current);
    previous = '';
    return current() ? result : { unknown: true };
  } catch (error: any) {
    debugLogger.error('WhatsApp refused a change of a list:', error);
    if (!error?.code || error.code === NO_ANSWER) return { unknown: true };
    return { error: String(error?.code || 'failed') };
  }
}

/**
 * Adds chats to a list and takes others out. `changed` has the ones that are as wanted afterwards: WhatsApp can say yes
 * and do nothing.
 */
export const changeList = (listId: string, add: string[] = [], remove: string[] = [], expected = ownNumber()): Promise<ListAnswer> => answer(expected, async current => {
  const api = window.WPP!.lists!;
  if (!readable(labelOf(listId)) || add.length + remove.length > CHATS_PER_CHANGE) return { error: 'failed' };
  const wanted = (ids: string[]) => ids.filter(id => chatOf(id));
  const added = wanted(add);
  const removed = wanted(remove);
  let interrupted = false;
  try {
    if (added.length > 0) await api.addChats(listId, added);
    if (!current()) return { unknown: true };
    if (removed.length > 0) await api.removeChats(listId, removed);
  } catch (error: any) {
    if (error?.code && error.code !== NO_ANSWER && !(added.length && removed.length)) throw error;
    interrupted = true;
  }
  const done = () => {
    if (!current()) return [];
    const label = labelOf(listId);
    if (!readable(label)) return [];
    const members = new Set(membersOf(label));
    return [...added.filter(id => members.has(id)), ...removed.filter(id => chatOf(id) && !members.has(id))];
  };
  const complete = !interrupted && await until(() => !current() || done().length === added.length + removed.length);
  return { changed: done(), ...(!complete && { unknown: true }) };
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

export const createList = (name: string, color?: string | number, expected = ownNumber()): Promise<ListAnswer> => answer(expected, async current => {
  if (window.WPP!.whatsapp!.LabelStore.getModelsArray().some((label: any) =>
    active(label) && custom(label) && label.name && sameName(label.name, name))) return { unknown: true };
  const id = await window.WPP!.lists!.create(name, [], typeof color === 'number' ? color : nearestColor(color));
  const created = () => {
    if (!current()) return true;
    const label = labelOf(String(id));
    return active(label) && label.name && sameName(label.name, name);
  };
  return id != null && await until(created) ? { id: String(id) } : { unknown: true };
});

export const renameList = (listId: string, name: string, expected = ownNumber()): Promise<ListAnswer> => answer(expected, async current => {
  if (!readable(labelOf(listId))) return { error: 'failed' };
  await window.WPP!.lists!.rename(listId, name);
  // Otherwise the old name would look like a rename by a person.
  return await until(() => !current() || sameName(labelOf(listId)?.name ?? '', name)) ? {} : { error: 'not_renamed' };
});

export const deleteList = (listId: string, expected = ownNumber(), requested?: { name: string; chats: string[] }): Promise<ListAnswer> => answer(expected, async current => {
  const label = labelOf(listId);
  if (!readable(label)) return { unknown: true };
  if (requested && (!sameName(label.name, requested.name)
    || JSON.stringify(membersOf(label, true).sort()) !== JSON.stringify(requested.chats))) return { unknown: true };
  await window.WPP!.lists!.remove(listId);
  return await until(() => !current() || !active(labelOf(listId))) ? {} : { unknown: true };
});
