import { getCurrentDatabase } from '../../utils/database';
import type { DbTodo } from '../../types/whatsapp';
import { localDataProvider } from '../dataProviders/localProvider';
import { isUnsynced, storeExactly } from './todoSyncState';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown) => JSON.stringify(value ?? '');
/** A date that cannot be read counts as no date. */
const toDate = (value: unknown): Date | undefined => {
  const date = value ? new Date(value as string) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

/** The device is not part of the shared settings. The order of the fields can differ after a sync. */
function samePlan(shared: unknown, here: unknown): boolean {
  if (!isObject(shared) || !isObject(here)) return text(shared) === text(here);
  return [...new Set([...Object.keys(shared), ...Object.keys(here)])]
    .every(key => key === 'deviceId' || text(shared[key]) === text(here[key]));
}

/**
 * What the shared settings change in a to-do that is on this device already, or null for nothing. An update counts as
 * an edit and is sent to the cloud, so one without a change must not be written.
 */
export function newContent(item: any, existing: DbTodo): Partial<DbTodo> | null {
  // Whether it is completed or was executed belongs to the user, not to the shared settings.
  const { id: _id, version: _version, completed: _completed, executed: _executed, executedAt: _executedAt, executionError: _executionError, ...content } = item;
  const same: Record<string, (shared: any, here: any) => boolean> = {
    dueDate: (shared, here) => toDate(shared)?.getTime() === toDate(here)?.getTime(),
    autoExecute: (shared, here) => !!shared === !!here,
    executionConfig: samePlan,
  };
  const changed = Object.keys(content).filter(key => content[key] !== undefined
    && !(same[key] ?? ((shared, here) => text(shared) === text(here)))(content[key], existing[key as keyof DbTodo]));
  if (changed.length === 0) return null;

  const changes: Record<string, any> = Object.fromEntries(changed.map(key => [key, content[key]]));
  if ('dueDate' in changes) changes.dueDate = toDate(changes.dueDate);
  // Without its device every device of the user would run it.
  const deviceId = existing.executionConfig?.deviceId;
  if (deviceId && isObject(changes.executionConfig)) changes.executionConfig = { ...changes.executionConfig, deviceId };
  return changes;
}

const stateOf = (todo: DbTodo) => `${todo.version ?? 0}:${todo.updatedAt ? new Date(todo.updatedAt).getTime() : 0}`;

/**
 * Note that only the shared settings changed this row since the last sync. Every edit of the user ends that.
 * Such a row never wins over a change by the user, also not over one that another device sends later. So its time is
 * not the current one, but directly after the one that the cloud knows.
 */
export const asSharedEdit = (todo: DbTodo): DbTodo => ({ ...todo, sharedEdit: stateOf(todo) });

export const isSharedEdit = (todo: DbTodo): boolean => todo.sharedEdit === stateOf(todo);

/** Before every change by a user. */
const FIRST_TIME = new Date('2000-01-01T00:00:00Z');
/** The time of a to-do that only the shared settings wrote so far tells nothing about its creation. */
export const createdAtOf = (updatedAt: Date): Date => (updatedAt.getUTCFullYear() === FIRST_TIME.getUTCFullYear() ? new Date() : updatedAt);

/**
 * Write a to-do of the shared settings. `sharedAgainAt` is set for one that was removed from the settings and is back
 * since then, in the time of the server: an older deletion in the cloud does not remove it.
 */
export async function applyPublicTodo(item: any, sharedAgainAt?: number): Promise<void> {
  const database = getCurrentDatabase();
  const existing: DbTodo | undefined = item.id ? await database.todos.get(String(item.id)) : undefined;
  if (!existing) {
    const { id } = await localDataProvider.todos.create({ ...item, dueDate: toDate(item.dueDate) });
    await database.transaction('rw', database.todos, async () => {
      const created = await database.todos.get(id!);
      if (created) await storeExactly(database, asSharedEdit({ ...created, version: 1, updatedAt: FIRST_TIME, sharedAgainAt }));
    });
    return;
  }
  // One transaction, so an edit of the user cannot fall between the read and the write.
  await database.transaction('rw', database.todos, async () => {
    const todo = await database.todos.get(existing.id!);
    const content = todo && newContent(item, todo);
    if (!content) return;
    const version = (todo.version ?? 0) + 1;
    if (isUnsynced(todo) && !isSharedEdit(todo)) {
      // An edit of the user waits for the cloud. It keeps its time, or it would win over a later one of another device.
      await storeExactly(database, { ...todo, ...content, version });
      return;
    }
    await storeExactly(database, asSharedEdit({
      ...todo, ...content, updatedAt: new Date(new Date(todo.updatedAt ?? FIRST_TIME).getTime() + 1),
      // One step from the cloud at most, so the cloud refuses it when another device changed the to-do.
      version: isUnsynced(todo) ? todo.version : version,
    }));
  });
}
