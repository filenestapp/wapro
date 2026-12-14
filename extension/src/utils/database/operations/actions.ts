import ActionsConfig from '../../../config/actionsConfig';
import { authService } from '../../../services/authService';
import type { DbAction } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createActionOps = ({ db, log }: Deps) => ({
  async getActions(): Promise<DbAction[]> {
    const actions = await db.actions.toArray();

    if (actions.length === 0) {
      const defaultActions = ActionsConfig.getDefaultActions();
      const actionsToAdd = defaultActions.map((action, index) => ({
        id: action.name,
        name: action.name,
        action: action.action || '',
        checked: action.checked || 0,
        icon: action.icon,
        label: action.label,
        description: action.description,
        isDefault: true,
        priority: defaultActions.length - index,
      }));

      await db.actions.bulkAdd(actionsToAdd as DbAction[]);
      return actionsToAdd.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    }

    return actions.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  },

  async getAction(id: string): Promise<DbAction | null> {
    const action = await db.actions.get(id);
    return action || null;
  },

  async addAction(payload: Omit<DbAction, 'createdAt' | 'updatedAt'>): Promise<DbAction> {
    if (!payload.id) {
      payload.id = authService.generateUniqueId('action');
    }
    const id = await db.actions.add(payload as DbAction);
    const action = await db.actions.get(id as string);
    await log('info', `Action created: ${action?.id}`, action);
    if (!action) {
      throw new Error('Failed to create action');
    }
    return action;
  },

  async updateAction(id: string, payload: Partial<DbAction>): Promise<void> {
    await db.actions.update(id, payload);
  },

  async deleteAction(id: string): Promise<void> {
    await db.actions.delete(id);
  },

  async bulkUpsertActions(
    actions: Array<Omit<DbAction, 'createdAt' | 'updatedAt'>>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];
    await db.transaction('rw', db.actions, async () => {
      for (const action of actions) {
        const existing = await db.actions.get(action.id);
        if (existing) {
          await db.actions.update(action.id, action);
          updatedIds.push(action.id);
        } else {
          await db.actions.add(action as DbAction);
          addedIds.push(action.id);
        }
      }
    });
    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type ActionOps = ReturnType<typeof createActionOps>;
