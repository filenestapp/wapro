import type { DbTodo } from '../../types/whatsapp';
import type { WAProDatabase } from '../../utils/database/schema';

/** The to-do as it is here was not accepted by the cloud yet. Every edit changes updatedAt and so ends the synced state. */
export const isUnsynced = (todo: DbTodo): boolean =>
  todo.syncedTime === undefined || todo.syncedTime !== (todo.updatedAt ? new Date(todo.updatedAt).getTime() : 0);

/** Write a row exactly as it is. The table hooks set the times of a new row and raise a version that does not change; the first write takes that. */
export async function storeExactly(database: WAProDatabase, todo: DbTodo): Promise<void> {
  await database.todos.put({ ...todo, version: -1, updatedAt: new Date(0) });
  await database.todos.put(todo);
}

/** Write a row that is the same in the cloud. */
export const storeSynced = (database: WAProDatabase, todo: DbTodo, user: string): Promise<void> =>
  storeExactly(database, { ...todo, syncedTime: new Date(todo.updatedAt!).getTime(), syncedBy: user });

// To-dos deleted here since the start, with the time. An answer of the cloud can be older than the deletion.
const deletions = new Map<string, number>();

export const noteDeletion = (id: string): void => { deletions.set(id, Date.now()); };

export const deletionTime = (id: string): number | undefined => deletions.get(id);
