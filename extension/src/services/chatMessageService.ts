import { ChatMessage } from '../types/whatsapp';
import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';

export interface ChatMessageSyncPayload {
  messages?: ChatMessage[];
}

export const chatMessageService = {
  /**
   * Sync chat messages to cloud server
   * @param messages - Single message or array of messages
   */
  async syncToCloud(messages: ChatMessage | ChatMessage[]): Promise<any> {
    try {
      const payload: ChatMessageSyncPayload = {
        messages: Array.isArray(messages) ? messages : [messages]
      };

      const response = await apiClient.request('/user/sync/chat-messages', {
        method: 'POST',
        body: payload
      });
      return response.data;
    } catch (error) {
      debugLogger.error('Failed to sync chat messages to cloud:', error);
      throw error;
    }
  },

  /**
   * Pull chat messages from cloud server
   * @param since - ISO 8601 timestamp string
   */
  async pullFromCloud(since?: string): Promise<any> {
    try {
      const params = new URLSearchParams();
      if (since) params.append('since', since);
      const queryString = params.toString() ? `?${params.toString()}` : '';

      const response = await apiClient.request(`/user/sync/chat-messages${queryString}`);
      return response.data;
    } catch (error) {
      debugLogger.error('Failed to pull chat messages from cloud:', error);
      throw error;
    }
  },

  /**
   * Transform WhatsApp message object to ChatMessage format
   */
  // transformMessage(msg: any): ChatMessage {
  //   return {
  //     id: msg.id?._serialized || msg.id || '',
  //     chatId: msg.id?.remote?._serialized || msg.from || msg.to || '',
  //     from: msg.from?._serialized || msg.from || '',
  //     to: msg.to?._serialized || msg.to || '',
  //     body: msg.body || '',
  //     type: msg.type || 'chat',
  //     timestamp: msg.t || msg.timestamp || Date.now(),
  //     isFromMe: msg.id.fromMe || false,
  //     isMedia: msg.mediaKey !== undefined,
  //     ack: msg.ack || 0,
  //     hasReaction: msg.hasReaction || false,
  //     isForwarded: msg.isForwarded || false,
  //     extra: msg.extra || null,
  //     updatedAt: new Date().toISOString(),
  //     version: 1,
  //     deleted: false,
  //     source: 'whatsapp'
  //   };
  // }
};
