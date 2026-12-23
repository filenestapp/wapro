import { db } from '../../utils/database';
import type { DbTodo } from '../../types/whatsapp';
import { remoteDataProvider } from './remoteProvider';

const known = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

/**
 * Create or update a to-do in the cloud. A queued change runs later, also after a restart. It sends the to-do
 * as it is then, so it cannot undo a newer change, and nothing when the to-do was deleted.
 */
export async function uploadTodo(operation: 'create' | 'update', id: string): Promise<void> {
  const todo: DbTodo | undefined = await db.todos.get(id);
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
  if (operation === 'create') await remoteDataProvider.todos.create({ ...fields, id });
  else await remoteDataProvider.todos.update(id, fields);
}
