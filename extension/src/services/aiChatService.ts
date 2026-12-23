import whatsappService from './whatsapp';
import { debugLogger } from '../utils/debug';
import { APIError, apiClient, isPaywallErrorCode, type SSESessionIdentity } from './apiClient';
import { authService } from './authService';
import type { ChatMessage } from '../types/whatsapp';

function readAISessionIdentity(): SSESessionIdentity | null {
  const signedIn = authService.isAuthenticated();
  const state = authService.getState();
  const userId = state.userId || state.userAuth?.user?.id || 0;
  if (!signedIn || !userId) return null;
  const externalId = state.userAuth?.user?.externalId?.trim() || undefined;
  return {
    signedIn,
    userId,
    tenantId: state.userAuth?.tenant?.id ?? null,
    ...(externalId ? { externalId } : {}),
  };
}

export interface ChatMessagesOptions {
  messageId?: string;
  count?: number;
}

export interface AnalysisRequest {
  contacts: Array<{ id: string; name: string; phone: string }>;
  messageCount: number;
  promptId: string;
  promptName: string;
  promptContent: string;
  messages: Array<ChatMessage>;
}

export interface AnalysisCallbacks {
  onStart?: () => void;
  onChunk?: (chunk: string) => void;
  onEnd?: () => void;
  onError?: (error: string) => void;
}

export const aiChatService = {
  /**
   * Get chat messages for a specific contact
   * @param contactId - The contact ID (chat ID)
   * @param options - Optional parameters
   * @returns Promise<ChatMessage[]>
   */
  async getChatMessages(contactId: string, options: ChatMessagesOptions = {}): Promise<ChatMessage[]> {
    try {
      const response = await whatsappService.request('GET_CHAT_MESSAGES', {
        chatId: contactId,
        messageId: options.messageId || '',
        count: options.count || 50
      });

      if (response.error) {
        throw new Error(response.error);
      }

      return response || [];
    } catch (error) {
      debugLogger.error('Failed to get chat messages:', error);
      throw error;
    }
  },

  /**
   * Get messages for multiple contacts
   * @param contactIds - Array of contact IDs
   * @param options - Optional parameters
   * @returns Promise<Array<{contactId: string, messages: ChatMessage[]}>>
   */
  async getMessagesForContacts(
    contactIds: string[],
    options: ChatMessagesOptions = {}
  ): Promise<Array<{contactId: string, messages: ChatMessage[], error?: string}>> {
    const results = await Promise.allSettled(
      contactIds.map(async (contactId) => {
        try {
          const messages = await this.getChatMessages(contactId, options);
          debugLogger.log('Messages for contact', contactId, messages);
          return { contactId, messages };
        } catch (error) {
          debugLogger.error(`Failed to get messages for contact ${contactId}:`, error);
          return {
            contactId,
            messages: [],
            error: error instanceof Error ? error.message : 'Unknown error'
          };
        }
      })
    );

    return results.map(result =>
      result.status === 'fulfilled' ? result.value : { contactId: '', messages: [], error: 'Request failed' }
    );
  },

  /**
   * Format messages for AI analysis
   * @param messages - Array of ChatMessage objects
   * @returns Formatted string with message content and metadata
   */
  formatMessagesForAI(messages: ChatMessage[]): string {
    if (!messages || messages.length === 0) {
      return 'No messages found';
    }

    return messages.map((msg, index) => {
      const timestamp = msg.timestamp ? new Date(msg.timestamp).toLocaleString() : 'Unknown time';
      const sender = msg.fromName;
      const content = msg.body;

      return `[${index + 1}] ${timestamp} - ${sender}: ${content}`;
    }).join('\n\n');
  },

  /**
   * Get message summary statistics
   * @param messages - Array of ChatMessage objects
   * @returns Message statistics
   */
  getMessageStats(messages: ChatMessage[]) {
    if (!messages || messages.length === 0) {
      return {
        totalMessages: 0,
        dateRange: { start: null, end: null },
        senders: new Set(),
        mediaCount: 0
      };
    }

    const timestamps = messages
      .map(msg => msg.timestamp)
      .filter(ts => ts !== undefined)
      .sort();

    const mediaMessages = messages.filter(msg => msg.hasMedia);

    return {
      totalMessages: messages.length,
      dateRange: {
        start: timestamps[0] ? new Date(timestamps[0]) : null,
        end: timestamps[timestamps.length - 1] ? new Date(timestamps[timestamps.length - 1]) : null
      },
      senders: new Set(messages.map(msg => msg.fromName).filter(Boolean)),
      mediaCount: mediaMessages.length
    };
  },

  /**
   * Analyze conversations using Server-Sent Events
   * @param request - Analysis request with contacts and messages
   * @param callbacks - Callbacks for streaming events
   */
  async analyzeConversations(request: AnalysisRequest, callbacks: AnalysisCallbacks = {}): Promise<void> {
    try {
      await apiClient.createSSERequest(
        '/user/ai/analyze-conversations',
        request,
        callbacks,
        {
          timeout: 10 * 60 * 1000, // 10 minutes timeout
          getSessionIdentity: readAISessionIdentity,
        }
      );
    } catch (error) {
      // Opens the upgrade dialog when the plan or the AI credits do not allow the analysis.
      if (error instanceof APIError && isPaywallErrorCode(error.code)) error.dispatchErrorEvent();
      throw error;
    }
  },
};
