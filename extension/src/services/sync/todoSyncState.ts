import type { DbTodo } from '../../types/whatsapp';
import type { WAProDatabase } from '../../utils/database/schema';

/** The to-do as it is here was not accepted by the cloud yet. Every edit changes updatedAt and version and so ends the synced state. */
export const isUnsynced = (todo: DbTodo): boolean =>
  todo.syncedTime === undefined
  || todo.syncedTime !== (todo.updatedAt ? new Date(todo.updatedAt).getTime() : 0)
  || todo.syncedVersion !== todo.version;

/** Write a row exactly as it is. The table hooks set the times of a new row and raise a version that does not change; the first write takes that. */
async function storeExactly(database: WAProDatabase, todo: DbTodo): Promise<void> {
  await database.todos.put({ ...todo, version: -1, updatedAt: new Date(0) });
  await database.todos.put(todo);
}

/** Write a row that the cloud does not have in this form. */
export const storeUnsynced = (database: WAProDatabase, todo: DbTodo, account: string): Promise<void> =>
  storeExactly(database, { ...todo, syncedTime: undefined, syncedVersion: undefined, syncedBy: account });

/** Write a row that is the same in the cloud. */
export const storeSynced = (database: WAProDatabase, todo: DbTodo, account: string): Promise<void> =>
  storeExactly(database, { ...todo, syncedTime: new Date(todo.updatedAt!).getTime(), syncedVersion: todo.version, syncedBy: account });

// The order of requests and deletions on this device. An answer that was asked for before a deletion ended can
// still hold the to-do. Counted, because clocks change.
let step = 0;
const deletions = new Map<string, number>();

export const nextStep = (): number => ++step;

/** Call the returned function when the deletion ended. */
export function noteDeletion(id: string): () => void {
  deletions.set(id, Infinity);
  return () => { deletions.set(id, nextStep()); };
}

export const wasDeletedAfter = (id: string, asked: number): boolean => (deletions.get(id) ?? 0) > asked;

/** Requests that write the same to-do run one after the other, or a deletion could overtake its creation. */
const lanes = new Map<string, Promise<unknown>>();

export function inOrder<T>(ids: string[], work: () => Promise<T>): Promise<T> {
  const result = Promise.all(ids.map(id => lanes.get(id))).then(work);
  const settled: Promise<void> = result.then(() => undefined, () => undefined).then(() => {
    for (const id of ids) if (lanes.get(id) === settled) lanes.delete(id);
  });
  for (const id of ids) lanes.set(id, settled);
  return result;
}
