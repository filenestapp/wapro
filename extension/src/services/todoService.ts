import type { DbTodo } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import { plannedHere } from './todoDevice';
import { db } from '../utils/database';
import type { TodoCreatePayload, TodoUpdatePayload } from './dataProviders/types';

export const todoService = {
  async list(): Promise<DbTodo[]> {
    return getDataProvider().todos.list();
  },

  async create(payload: TodoCreatePayload): Promise<DbTodo> {
    const { autoExecute, executionConfig } = payload;
    return getDataProvider().todos.create(autoExecute && executionConfig
      ? { ...payload, executionConfig: plannedHere(executionConfig) } : payload);
  },

  async update(id: string, payload: TodoUpdatePayload): Promise<DbTodo | null> {
    const { autoExecute, executionConfig } = payload;
    return getDataProvider().todos.update(id, autoExecute && executionConfig
      ? { ...payload, executionConfig: plannedHere(executionConfig, await db.todos.get(id)) } : payload);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().todos.delete(id);
  },

  async bulkUpsert(todos: Array<TodoCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().todos.bulkUpsert(todos);
  },
};

export type { TodoCreatePayload, TodoUpdatePayload };
