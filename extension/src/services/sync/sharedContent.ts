import type { Table } from 'dexie';
import { getCurrentDatabase } from '../../utils/database';
import { currentAccount, watchAccount } from '../currentAccount';
import { localDataProvider } from '../dataProviders/localProvider';
import { isCloudSyncRefusal } from '../billingService';
import { isCloudSyncEnabled } from '../syncTimeManager';
import workflowSchedulerService from '../workflowSchedulerService';
import { mergeKnowledgeConfigByTitle } from './knowledgeConfigMerge';
import { syncUserSettings } from './settingsSyncManager';
import { flowState, type Given, hash, idKey, parseAction, pluginState, readChoice, readGiven, rowKey, type SharedState, templateState, titleKey, writeGiven } from './sharedNotes';

/** Applying waits this long for a sync. */
const SYNC_WAIT_MS = 15_000;

/** Without the order of the fields, which can differ after a sync. A missing value counts as an empty one. */
function sameData(a: unknown, b: unknown): boolean {
  const plain = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(plain);
    if (value instanceof Date || typeof value !== 'object' || value === null) return value ?? '';
    return Object.entries(value).filter(([, field]) => field !== undefined && field !== null && field !== '')
      .sort(([x], [y]) => (x < y ? -1 : 1)).map(([key, field]) => [key, plain(field)]);
  };
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b));
}

const pick = (item: any, keys: string[]) => Object.fromEntries(keys.filter(key => item[key] !== undefined).map(key => [key, item[key]]));

interface SharedKind extends SharedState {
  /** The fields of the shared configuration, turned on or off as `state` says. `restore`: another account changed the row. */
  fields: (item: any, row: any, state: string, restore: boolean) => Record<string, any>;
}

export const sharedTemplates: SharedKind = {
  ...templateState,
  fields: (item, _row, state) => ({ ...pick(item, ['template', 'subject', 'content', 'workflowId']), isActive: state === 'on' }),
};

export const sharedPlugins: SharedKind = {
  ...pluginState,
  fields: (item, _row, state) => ({ ...pick(item, ['name', 'icon', 'actionId', 'syncActionId', 'scope', 'position']), enabled: state === 'on' }),
};

// The scheduler of this device writes these.
const RUN_FIELDS = ['lastRunAt', 'runCount', 'failureCount', 'lastError', 'lastClaimId'];
const interval = (schedule: any): number => workflowSchedulerService.getIntervalMilliseconds(schedule ?? {});
/** When a schedule runs. The Flows page stores more fields than the shared configuration needs. */
const timing = (schedule: any) => (schedule?.enabled ? `${interval(schedule)} ${schedule.startTime || ''}` : 'off');
function nextRun(schedule: any): string | undefined {
  try {
    return workflowSchedulerService.calculateNextRun(schedule)?.toISOString();
  } catch {
    // The start time in the shared configuration is not a time. The other shared content must still arrive.
    return undefined;
  }
}
// A late run of the schedule as it was before does not count for the new times.
const startAgain = ({ lateRunAt: _late, skippedRunAt: _skipped, ...schedule }: any) => ({ ...schedule, enabled: true, nextRunAt: nextRun({ ...schedule, enabled: true }) });
/** A schedule that is on without the time of its next run never runs. */
const running = (schedule: any) => (schedule?.enabled && !schedule.nextRunAt ? startAgain(schedule) : schedule);

function flowStart(item: any, row: any, state: string, restore: boolean): { label: string; schedule: any } {
  const shared = parseAction(item.action).schedule;
  const here = parseAction(row.action).schedule;
  if (state === 'schedule') {
    if (flowState.state(item) !== state) {
      // The schedule that the user chose on another device comes with the sync of the Flows.
      return { label: row.label, schedule: restore && !here?.enabled && interval(here) > 0 ? startAgain(here) : running(here) };
    }
    if (timing(shared) === timing(here)) return { label: item.label, schedule: running(here) };
    return { label: item.label, schedule: startAgain({ ...pick(here ?? {}, RUN_FIELDS), ...shared }) };
  }
  const label = state === flowState.state(item) ? item.label : state === 'backend' ? 'backend' : 'frontend';
  // It keeps its times, for when it is turned on again.
  return { label, schedule: here?.enabled ? { ...here, enabled: false } : here };
}

export const sharedFlows: SharedKind = {
  ...flowState,
  fields: (item, row, state, restore) => {
    const { schedule: _shared, ...action } = parseAction(item.action);
    const { label, schedule } = flowStart(item, row, state, restore);
    return {
      ...pick(item, ['name', 'checked', 'icon', 'description', 'isDefault', 'priority']),
      label,
      action: schedule ? { ...action, schedule } : action,
    };
  },
};

/** Whether this device knows now what the user chose on other devices. */
async function syncChoices(): Promise<boolean> {
  if (!(await isCloudSyncEnabled())) return true;
  try {
    await syncUserSettings();
    return true;
  } catch (error) {
    return isCloudSyncRefusal(error);
  }
}

/** Take over what the user did on other devices. An answer that takes too long is not waited for, and gives undefined. */
async function syncFirst<T>(sync: () => Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), SYNC_WAIT_MS); });
  const result = await Promise.race([sync().catch(() => undefined), late]);
  clearTimeout(timer);
  return result;
}

/**
 * Bring the content of the shared configuration to this device. What the user deleted stays deleted, and what the user
 * turned on or off stays so. Content that is the same is not written, because every write is sent to the cloud.
 */
export async function applyShared(
  { kind, state, fields }: SharedKind,
  items: any[],
  create: (item: any) => Promise<{ id?: string }>,
  sync: () => Promise<unknown>,
): Promise<void> {
  const database = getCurrentDatabase();
  const account = currentAccount();
  const isCurrent = watchAccount();
  const table = database[kind] as Table<any, string>;
  const { given, otherAccount } = await readGiven(kind);

  const changesOf = async (item: any, row: any, choicesKnown: boolean) => {
    const choice = await readChoice(database, account, kind, String(item.id));
    const shared = state(item);
    // Without a choice of the user only a change by an administrator turns it on or off, or it is as another account left it.
    const before = otherAccount ? '' : given[item.id] ?? shared;
    const decided = shared === before || choicesKnown;
    const next = fields(item, row, choice ?? (shared !== before && decided ? shared : state(row)), otherAccount);
    const changed = Object.keys(next).filter(key => !sameData(
      key === 'action' ? parseAction(next[key]) : next[key], key === 'action' ? parseAction(row[key]) : row[key]));
    return { changes: pick(next, changed), given: decided ? shared : before };
  };

  const isNew = async (item: any) => {
    const row = item.id ? await table.get(String(item.id)) : undefined;
    return row ? Object.keys((await changesOf(item, row, true)).changes).length > 0 : !(item.id in given);
  };
  const news = await Promise.all(items.map(isNew));
  let choicesKnown = true;
  if (news.some(Boolean)) {
    const [known] = await Promise.all([syncFirst(syncChoices), syncFirst(sync)]);
    choicesKnown = known === true;
  }

  const next: Given = {};
  for (const item of items) {
    if (!isCurrent()) throw new Error('The workspace or account changed while the shared content was applied');
    const id = item.id ? String(item.id) : undefined;
    const update = () => database.transaction('rw', table, database.settings, async () => {
      const row = id ? await table.get(id) : undefined;
      if (!row) return false;
      const { changes, given: decided } = await changesOf(item, row, choicesKnown);
      if (Object.keys(changes).length > 0) await table.update(id!, { ...changes, updatedAt: new Date() });
      next[id!] = decided;
      return true;
    });
    if (await update()) continue;
    if (id && id in given) {
      next[id] = given[id];
      continue;
    }
    await create(item);
    // The user can have turned it on or off on another device.
    await update();
  }
  // An item that left the shared configuration is forgotten, so it comes back when it is shared again.
  await writeGiven(database, account, kind, next);
}

/**
 * As applyShared, for knowledge entries. They are merged by title, so an entry here can have another ID than the shared
 * one. The notes hold the ID here for each shared ID, and the shared ID for each title, or nothing and the ID here.
 */
export async function applySharedKnowledge(shared: any[], sync: () => Promise<unknown>) {
  const database = getCurrentDatabase();
  const account = currentAccount();
  const isCurrent = watchAccount();
  const { given } = await readGiven('knowledge');
  // Of items with the same ID or title the first one counts.
  const items = shared.filter((item, index) => !shared.slice(0, index)
    .some(({ id, title }) => (id && String(id) === String(item.id)) || titleKey(title) === titleKey(item.title)));
  const sharedIds = new Set(items.filter(item => item.id).map(item => String(item.id)));

  const plan = async () => {
    const rows = await localDataProvider.knowledge.list();
    const byId = new Map(rows.map(row => [String(row.id), row]));

    const isDeleted = (item: any): boolean => {
      const hereId = item.id ? given[idKey(item.id)] : undefined;
      // Also when the user has an entry with this title: it is their own.
      if (hereId !== undefined) return !byId.has(hereId);
      const sharedId = given[titleKey(item.title)];
      // Not given before, or it was another entry, which has a new title now.
      if (sharedId === undefined || (sharedId !== '' && sharedIds.has(sharedId))) return false;
      return !byId.has(given[sharedId ? idKey(sharedId) : rowKey(item.title)]);
    };

    const deleted = items.filter(isDeleted);
    const wanted = items.filter(item => !deleted.includes(item)).map(item => {
      const hereId = item.id && (given[idKey(item.id)] ?? String(item.id));
      return { ...item, id: byId.has(hereId) ? hereId : item.id, sharedId: item.id };
    });
    // An entry that gets a new title is not there any more for another item with its old title.
    const renamed = new Set(wanted.filter(({ id, title }) => id && byId.has(id) && titleKey(byId.get(id)!.title) !== titleKey(title)).map(({ id }) => id));
    const merged = mergeKnowledgeConfigByTitle(wanted, rows.filter(row => !renamed.has(String(row.id))));
    const entries = merged.entries.map(({ sharedId, ...entry }) => {
      const row = entry.id ? byId.get(String(entry.id)) : undefined;
      const fields = pick(entry, ['title', 'answer', 'answerType', 'workflowId', 'tags']);
      return { sharedId, entry, row, changed: !row || Object.keys(fields).some(key => !sameData(fields[key], row[key as keyof typeof row])) };
    });
    return { ...merged, entries, deleted };
  };

  let { entries, duplicateLocalIds, deleted } = await plan();
  if (duplicateLocalIds.length > 0 || entries.some(entry => entry.changed)) {
    await syncFirst(sync);
    if (!isCurrent()) throw new Error('The workspace or account changed while the shared content was applied');
    ({ entries, duplicateLocalIds, deleted } = await plan());
  }

  const next: Given = {};
  const note = (sharedId: unknown, title: unknown, hereId: string) => {
    if (sharedId) next[idKey(sharedId)] = hereId;
    else next[rowKey(title)] = hereId;
    next[titleKey(title)] = sharedId ? String(sharedId) : '';
  };
  // An ID that no entry has. It stays deleted, also under a new title or a new ID.
  for (const item of deleted) note(item.id, item.title, (item.id && given[idKey(item.id)]) || 'deleted');
  for (const { sharedId, entry, row, changed } of entries) {
    if (!isCurrent()) throw new Error('The workspace or account changed while the shared content was applied');
    const { version: _version, ...content } = entry as any;
    if (row && changed) await localDataProvider.knowledge.update(String(row.id), content);
    const id = row ? row.id : (await localDataProvider.knowledge.create(content)).id;
    note(sharedId, entry.title, String(id));
  }
  for (const id of duplicateLocalIds) await localDataProvider.knowledge.delete(id);
  await writeGiven(database, account, 'knowledge', next);

  return { updatedOrAdded: entries.filter(entry => entry.changed).length, removedDuplicateLocalEntries: duplicateLocalIds.length, skippedDuplicatePublicEntries: shared.length - items.length };
}

/**
 * Give each item one ID of its own. Without an ID in the shared configuration it comes from the name, so the item is
 * the same one at the next start. Of items with the same ID the first one counts, as for knowledge titles.
 */
export function withOwnIds(items: any[], nameOf: (item: any) => string): any[] {
  const names = new Map<string, number>();
  const byId = new Map<string, any>();
  for (const item of items) {
    let id = String(item.id ?? '').trim();
    if (!id) {
      const name = nameOf(item).trim();
      const count = (names.get(name) ?? 0) + 1;
      names.set(name, count);
      id = `shared_${hash(`${currentAccount()}\n${count}\n${name}`)}`;
    }
    if (!byId.has(id)) byId.set(id, { ...item, id });
  }
  return [...byId.values()];
}
