import type { DbTodo } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type { TodoCreatePayload, TodoUpdatePayload } from './dataProviders/types';

export const todoService = {
  async list(): Promise<DbTodo[]> {
    return getDataProvider().todos.list();
  },

  async create(payload: TodoCreatePayload): Promise<DbTodo> {
    return getDataProvider().todos.create(payload);
  },

  async update(id: string, payload: TodoUpdatePayload): Promise<DbTodo | null> {
    return getDataProvider().todos.update(id, payload);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().todos.delete(id);
  },

  async bulkUpsert(todos: Array<TodoCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().todos.bulkUpsert(todos);
  },
};

export type { TodoCreatePayload, TodoUpdatePayload };
