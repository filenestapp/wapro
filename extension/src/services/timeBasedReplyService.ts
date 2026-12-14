import type { DbTimeBasedReply } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type {
  TimeBasedReplyCreatePayload,
  TimeBasedReplyUpdatePayload,
} from './dataProviders/types';

export const timeBasedReplyService = {
  async list(): Promise<DbTimeBasedReply[]> {
    return getDataProvider().timeBasedReplies.list();
  },

  async get(id: string): Promise<DbTimeBasedReply | null> {
    return getDataProvider().timeBasedReplies.get(id);
  },

  async create(payload: TimeBasedReplyCreatePayload): Promise<DbTimeBasedReply> {
    return getDataProvider().timeBasedReplies.create(payload);
  },

  async update(id: string, payload: TimeBasedReplyUpdatePayload): Promise<DbTimeBasedReply | null> {
    return getDataProvider().timeBasedReplies.update(id, payload);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().timeBasedReplies.delete(id);
  },

  async getActive(): Promise<DbTimeBasedReply[]> {
    return getDataProvider().timeBasedReplies.getActive();
  },

  async bulkUpsert(replies: Array<TimeBasedReplyCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().timeBasedReplies.bulkUpsert(replies);
  },

  // Alias methods for backward compatibility with dbUtils
  async getAllTimeBasedReplies(): Promise<DbTimeBasedReply[]> {
    return this.list();
  },

  async addTimeBasedReply(payload: TimeBasedReplyCreatePayload): Promise<DbTimeBasedReply> {
    return this.create(payload);
  },

  async updateTimeBasedReply(id: string, payload: TimeBasedReplyUpdatePayload): Promise<DbTimeBasedReply | null> {
    return this.update(id, payload);
  },

  async deleteTimeBasedReply(id: string): Promise<void> {
    return this.delete(id);
  },

  async getActiveTimeBasedReplies(): Promise<DbTimeBasedReply[]> {
    return this.getActive();
  },
};

export type { TimeBasedReplyCreatePayload, TimeBasedReplyUpdatePayload };