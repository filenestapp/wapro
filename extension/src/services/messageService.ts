import type { DbMessage } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import type {
  MessageTemplateCreatePayload,
  MessageTemplateUpdatePayload,
} from './dataProviders/types';

export const messageService = {
  async list(): Promise<DbMessage[]> {
    return getDataProvider().messages.list();
  },

  async create(payload: MessageTemplateCreatePayload): Promise<DbMessage> {
    return getDataProvider().messages.create(payload);
  },

  async update(id: string, payload: MessageTemplateUpdatePayload): Promise<DbMessage | null> {
    return getDataProvider().messages.update(id, payload);
  },

  async delete(id: string): Promise<void> {
    await getDataProvider().messages.delete(id);
  },

  async bulkUpsert(messages: Array<MessageTemplateCreatePayload & { id?: string }>): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    return getDataProvider().messages.bulkUpsert(messages);
  },
};

export type { MessageTemplateCreatePayload, MessageTemplateUpdatePayload };
