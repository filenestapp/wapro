import { authService } from '../../../services/authService';
import type { DbTodo } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';
import { TodoUpsertInput, normalizeTodoForInsert, normalizeTodoForUpdate } from '../normalizers';
import debugLogger from '../../debug';

type Deps = { db: WAProDatabase; log: LogFn };

export const createTodoOps = ({ db, log }: Deps) => ({
  async addTodo(todo: TodoUpsertInput): Promise<string> {
    try {
      const record = normalizeTodoForInsert(todo);
      let id: string;
      if (record.id != null) {
        await db.todos.put(record as DbTodo);
        id = record.id;
      } else {
        id = authService.generateUniqueId('todo');
        await db.todos.add({ ...record, id } as DbTodo);
      }
      await log('info', `Todo added: ${record.title}`, { todoId: id });
      return id;
    } catch (error: any) {
      await log('error', 'Failed to add todo', { error: error.message });
      throw error;
    }
  },

  async updateTodo(id: string, updates: TodoUpsertInput): Promise<boolean> {
    try {
      // One transaction, so a change by the sync cannot fall between the read and the write.
      const found = await db.transaction('rw', db.todos, async () => {
        const existing = await db.todos.get(id);
        if (!existing) return false;
        const record = normalizeTodoForUpdate(existing, { ...updates, id });
        debugLogger.warn('[update todo]', updates, record);
        await db.todos.put({ ...record, id });
        return true;
      });
      if (!found) return false;
      await log('info', `Todo updated: ${id}`, { updates });
      return true;
    } catch (error: any) {
      await log('error', `Failed to update todo: ${id}`, { error: error.message });
      throw error;
    }
  },

  async deleteTodo(id: string): Promise<boolean> {
    try {
      await db.todos.delete(id);
      await log('info', `Todo deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete todo: ${id}`, { error: error.message });
      throw error;
    }
  },

  async getTodos(): Promise<DbTodo[]> {
    try {
      const todos = await db.todos.toArray();
      return todos
        .map(todo => normalizeTodoForUpdate(todo, { id: todo.id, contactIds: todo.contactIds }))
        .sort((a, b) => {
          const ad = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
          const bd = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
          if (ad !== bd) return ad - bd;
          const ac = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const bc = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return bc - ac;
        });
    } catch (error: any) {
      await log('error', 'Failed to fetch todos', { error: error.message });
      return [];
    }
  },

  async bulkUpsertTodos(todos: Array<TodoUpsertInput>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(todos) || todos.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    await db.transaction('rw', db.todos, async () => {
      for (const todo of todos) {
        const candidate = normalizeTodoForInsert(todo);
        let id = candidate.id;
        if (id != null) {
          const existing = await db.todos.get(id);
          if (existing) {
            const record = normalizeTodoForUpdate(existing, candidate);
            await db.todos.put({ ...record, id });
            updatedIds.push(id);
            continue;
          }
          await db.todos.put({ ...candidate, id } as DbTodo);
          addedIds.push(id);
          continue;
        }

        id = authService.generateUniqueId('todo');
        await db.todos.add({ ...candidate, id } as DbTodo);
        addedIds.push(id);
      }
    });

    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type TodoOps = ReturnType<typeof createTodoOps>;
