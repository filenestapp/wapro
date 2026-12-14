import { authService } from '../../../services/authService';
import { debugLogger } from '../../../utils/debug';
import type { DbMessage } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';
import {
  MessageUpsertInput,
  normalizeMessageForInsert,
  normalizeMessageForUpdate,
} from '../normalizers';

type Deps = { db: WAProDatabase; log: LogFn };

export const createMessageOps = ({ db, log }: Deps) => ({
  async addMessage(message: MessageUpsertInput): Promise<string> {
    try {
      const record = normalizeMessageForInsert(message);
      let id: string;
      if (record.id != null) {
        await db.messages.put(record as DbMessage);
        id = record.id;
      } else {
        id = authService.generateUniqueId('msg');
        await db.messages.add({ ...record, id } as DbMessage);
      }
      await log('info', `Message template added: ${record.template}`, { messageId: id });
      return id;
    } catch (error: any) {
      await log('error', `Failed to add message template: ${message.template}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async updateMessage(id: string, updates: MessageUpsertInput): Promise<boolean> {
    try {
      const existing = await db.messages.get(id);
      if (!existing) {
        return false;
      }
      const record = normalizeMessageForUpdate(existing, { ...updates, id });
      await db.messages.put({ ...record, id });
      await log('info', `Message template updated: ${id}`, { updates });
      return true;
    } catch (error: any) {
      await log('error', `Failed to update message template: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async deleteMessage(id: string): Promise<void> {
    try {
      await db.messages.delete(id);
      await log('info', `Message template deleted: ${id}`);
    } catch (error: any) {
      await log('error', `Failed to delete message template: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getMessage(id: string): Promise<DbMessage | null> {
    try {
      const message = await db.messages.get(id);
      return message ?? null;
    } catch (error: any) {
      await log('error', `Failed to fetch message template: ${id}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  },

  async getMessages() {
    try {
      const allMessages = await db.messages.toArray();
      return allMessages
        .map(message => normalizeMessageForUpdate(message, { id: message.id }))
        .filter(message => message.isActive !== false);
    } catch (error: any) {
      debugLogger.error('Failed to fetch message templates:', error);
      await log('error', 'Failed to fetch message templates', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return [];
    }
  },

  async bulkUpsertMessages(
    messages: Array<MessageUpsertInput>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(messages) || messages.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    await db.transaction('rw', db.messages, async () => {
      for (const message of messages) {
        const candidate = normalizeMessageForInsert(message);
        let id = candidate.id;
        if (id != null) {
          const existing = await db.messages.get(id);
          if (existing) {
            const record = normalizeMessageForUpdate(existing, candidate);
            await db.messages.put({ ...record, id });
            updatedIds.push(id);
            continue;
          }
          await db.messages.put({ ...candidate, id } as DbMessage);
          addedIds.push(id);
          continue;
        }

        id = authService.generateUniqueId('msg');
        await db.messages.add({ ...candidate, id } as DbMessage);
        addedIds.push(id);
      }
    });

    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type MessageOps = ReturnType<typeof createMessageOps>;
