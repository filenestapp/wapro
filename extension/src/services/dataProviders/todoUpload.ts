import { getCurrentDatabase } from '../../utils/database';
import type { DbTodo } from '../../types/whatsapp';
import { authService } from '../authService';
import { storeSynced } from '../sync/todoSyncState';
import { remoteDataProvider } from './remoteProvider';

const known = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

/**
 * Create or update a to-do in the cloud. A queued change runs later, also after a restart. It sends the to-do
 * as it is then, so it cannot undo a newer change, and nothing when the to-do was deleted.
 */
export async function uploadTodo(operation: 'create' | 'update', id: string): Promise<void> {
  const database = getCurrentDatabase();
  const user = String(authService.getState().userId ?? '');
  const todo: DbTodo | undefined = await database.todos.get(id);
  if (!todo) return;
  const fields: any = known({
    title: todo.title,
    completed: todo.completed,
    dueDate: todo.dueDate,
    contactIds: todo.contactIds,
    autoExecute: todo.autoExecute,
    executionConfig: todo.executionConfig && known(todo.executionConfig),
    messageId: todo.messageId,
    executed: todo.executed,
    executedAt: todo.executedAt,
    executionError: todo.executionError,
    version: todo.version,
  });
  const saved: (DbTodo & { deleted?: boolean }) | null = operation === 'create'
    ? await remoteDataProvider.todos.create({ ...fields, id })
    : await remoteDataProvider.todos.update(id, fields);

  // Remember that the cloud has this version. It stays unsynced, and the next sync decides, when the to-do was
  // deleted or executed elsewhere.
  if (!saved?.version || !saved.updatedAt || saved.deleted) return;
  if (!!saved.executed !== !!todo.executed || !!saved.completed !== !!todo.completed) return;
  if (getCurrentDatabase() !== database) return;
  await database.transaction('rw', database.todos, async () => {
    const now = await database.todos.get(id);
    // An edit made during the request is not in the cloud yet.
    if (now?.updatedAt?.getTime() !== todo.updatedAt?.getTime() || now?.version !== todo.version) return;
    await storeSynced(database, { ...now!, version: saved.version, updatedAt: saved.updatedAt }, user);
  });
}
