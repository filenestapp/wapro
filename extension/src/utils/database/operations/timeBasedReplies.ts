import { authService } from '../../../services/authService';
import type { DbTimeBasedReply } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createTimeBasedReplyOps = ({ db, log }: Deps) => ({
  async addTimeBasedReply(reply: Omit<DbTimeBasedReply, 'createdAt' | 'updatedAt'>): Promise<string> {
    try {
      if (!reply.id) {
        reply.id = authService.generateUniqueId('reply');
      }
      await db.timeBasedReplies.add({ ...reply } as DbTimeBasedReply);
      await log('info', `Time-based reply added: ${reply.name}`);
      return reply.id;
    } catch (error: any) {
      await log('error', 'Failed to add time-based reply', { error: error.message });
      throw error;
    }
  },

  async updateTimeBasedReply(id: string, reply: Partial<DbTimeBasedReply>): Promise<void> {
    try {
      await db.timeBasedReplies.update(id, reply);
      await log('info', `Time-based reply updated: ID ${id}`);
    } catch (error: any) {
      await log('error', 'Failed to update time-based reply', { error: error.message });
      throw error;
    }
  },

  async deleteTimeBasedReply(id: string): Promise<void> {
    try {
      await db.timeBasedReplies.delete(id);
      await log('info', `Time-based reply deleted: ID ${id}`);
    } catch (error: any) {
      await log('error', 'Failed to delete time-based reply', { error: error.message });
      throw error;
    }
  },

  async getAllTimeBasedReplies(): Promise<DbTimeBasedReply[]> {
    try {
      return await db.timeBasedReplies.toArray();
    } catch (error: any) {
      await log('error', 'Failed to get time-based replies', { error: error.message });
      throw error;
    }
  },

  async getActiveTimeBasedReplies(): Promise<DbTimeBasedReply[]> {
    try {
      const all = await db.timeBasedReplies.toArray();
      return all.filter(r => r.enabled !== false);
    } catch (error: any) {
      await log('error', 'Failed to get active time-based replies', { error: error.message });
      throw error;
    }
  },

  async bulkUpsertTimeBasedReplies(
    replies: Array<any>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    try {
      await db.transaction('rw', db.timeBasedReplies, async () => {
        for (const reply of replies) {
          if (reply.id) {
            const existing = await db.timeBasedReplies.get(reply.id);
            if (existing) {
              await db.timeBasedReplies.update(reply.id, {
                ...reply,
                updatedAt: new Date(),
              });
              updatedIds.push(reply.id);
            } else {
              await db.timeBasedReplies.add({
                ...reply,
                createdAt: new Date(),
                updatedAt: new Date(),
              });
              addedIds.push(reply.id);
            }
          } else {
            const id = authService.generateUniqueId('reply');
            await db.timeBasedReplies.add({
              ...reply,
              id,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            addedIds.push(id);
          }
        }
      });

      await log('info', `Bulk upsert time-based replies completed`, { addedIds, updatedIds });
      return { addedIds, updatedIds };
    } catch (error: any) {
      await log('error', 'Failed to bulk upsert time-based replies', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },
});

// Export type for IDE support
export type TimeBasedReplyOps = ReturnType<typeof createTimeBasedReplyOps>;
