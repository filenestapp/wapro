import { itemId, itemKinds, titleKey, toItems, type ConfigItem, type ItemKind } from './publicConfigItems.ts';

export interface Access { enabled: boolean; allowedContactIds: string[]; allowedIps: string[] }
export type Config = Access & Record<ItemKind, ConfigItem[]>;
export type Change = (latest: Config) => Partial<Config>;

export const readConfig = (raw: Record<string, unknown>): Config => {
  const items = Object.fromEntries(itemKinds.map(kind => {
    const list = toItems(raw[kind]);
    // Saving would drop what cannot be shown.
    if (!list) throw new Error(`The shared ${kind} are not a list of entries`);
    return [kind, list];
  })) as Record<ItemKind, ConfigItem[]>;
  return {
    enabled: raw.enabled === true,
    allowedContactIds: (raw.allowedContactIds as string[] | null) || [],
    allowedIps: (raw.allowedIps as string[] | null) || [],
    ...items,
  };
};

const sorted = (_: string, value: unknown) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value);

/** The database gives the keys of an object back in another order. */
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a, sorted) === JSON.stringify(b, sorted);

export const accessOf = ({ enabled, allowedContactIds, allowedIps }: Access): Access => ({ enabled, allowedContactIds, allowedIps });

/** Someone else saved the same part of the settings in the meantime. */
export class ChangedMeanwhile extends Error {
  latest?: Config;
}

/** The server refuses all settings for one flow or plugin that cannot be shared. */
export class ItemRefused extends Error {
  kind: ItemKind;
  item: ConfigItem;
  reason: unknown;

  constructor(kind: ItemKind, item: ConfigItem, reason: unknown) {
    super('The server refused an entry');
    this.kind = kind;
    this.item = item;
    this.reason = reason;
  }
}

/** Another knowledge entry has the same title, so clients would not use this one. */
export class TitleTaken extends Error {
  latest?: Config;
}

const checkTitle = (kind: ItemKind, item: ConfigItem, others: ConfigItem[]) => {
  if (kind === 'knowledgeBase' && others.some(other => titleKey(other) === titleKey(item))) throw new TitleTaken();
};

/** Null deletes the entry. */
export const replaceItem = (kind: ItemKind, item: ConfigItem, next: ConfigItem | null): Change => latest => {
  const index = latest[kind].findIndex(entry => sameValue(entry, item));
  if (index < 0) {
    // Saved before, but the answer did not arrive.
    if (next && latest[kind].some(entry => sameValue(entry, next))) return {};
    throw new ChangedMeanwhile();
  }
  if (next) checkTitle(kind, next, latest[kind].filter((_, other) => other !== index));
  const list = [...latest[kind]];
  list.splice(index, 1, ...(next ? [next] : []));
  return { [kind]: list };
};

/** An entry with this ID is there already when it was saved before, but the answer did not arrive. */
export const addItem = (kind: ItemKind, item: ConfigItem): Change => latest => {
  const list = [...latest[kind]];
  const index = list.findIndex(entry => itemId(kind, entry) === itemId(kind, item));
  checkTitle(kind, item, list.filter((_, other) => other !== index));
  list.splice(index < 0 ? list.length : index, 1, item);
  return { [kind]: list };
};

export const replaceList = (kind: ItemKind, before: ConfigItem[], next: ConfigItem[]): Change => latest => {
  if (!sameValue(latest[kind], before) && !sameValue(latest[kind], next)) throw new ChangedMeanwhile();
  return { [kind]: next };
};

/** An empty list lets everyone in, so an outdated one must not replace what others saved. */
export const replaceAccess = (before: Access, next: Access): Change => latest => {
  if (!sameValue(accessOf(latest), accessOf(before))) throw new ChangedMeanwhile();
  return accessOf(next);
};

// The server names them "Flow 2 (Birthday)", counted from 1.
const refusedItem = (error: unknown, config: Config): ItemRefused | null => {
  const [, kind, number] = (error instanceof Error && /^(Flow|Plugin) (\d+)\b/.exec(error.message)) || [];
  const list: ItemKind = kind === 'Flow' ? 'flows' : 'plugins';
  const item = kind && config[list][Number(number) - 1];
  return item ? new ItemRefused(list, item, error) : null;
};

interface ConfigStore {
  getTenantPublicConfig: (tenantId: number) => Promise<Record<string, unknown>>;
  updateTenantPublicConfig: (tenantId: number, config: Config) => Promise<unknown>;
}

/** Applies one change to the newest settings, so that it does not undo what others saved. */
export const saveChange = async (store: ConfigStore, tenantId: number, change: Change): Promise<Config> => {
  const latest = readConfig(await store.getTenantPublicConfig(tenantId));
  let next: Config;
  try {
    next = { ...latest, ...change(latest) };
  } catch (error) {
    if (error instanceof ChangedMeanwhile || error instanceof TitleTaken) error.latest = latest;
    throw error;
  }
  try {
    await store.updateTenantPublicConfig(tenantId, next);
  } catch (error) {
    throw refusedItem(error, next) || error;
  }
  return next;
};
