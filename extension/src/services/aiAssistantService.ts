/**
 * AI Assistant Service
 * Handles multi-round AI conversation logic with workflow execution support
 */

import { debugLogger } from '../utils/debug';
import { apiClient } from './apiClient';

export interface AIAssistantAnalyzeRequest {
	chatId: string;
	messageText: string;
	contextMessages: any[];
	knowledgeBase: any[];
	round: number;
	maxRounds: number;
	lastWorkflowResult?: any;
	forceReply: boolean;
	botInfo?: {
		role?: string;
		workContent?: string;
		additionalInfo?: string;
	};
	autoReplyFallback?: {
		source?: 'timeBased' | 'autoReply';
		message?: string;
	} | null;
	signal?: {
		aborted: boolean;
	};
}

export interface AIAssistantResult {
	type: 'reply' | 'workflow';
	replyContent?: string;
	workflowId?: string;
	reasoning?: string;
}

class AIAssistantServiceClass {
	/**
	 * Analyze message and decide whether to reply directly or execute workflow
	 */
	async analyzeAndDecide(context: AIAssistantAnalyzeRequest): Promise<AIAssistantResult> {
		try {
			const {
				chatId,
				messageText,
				contextMessages,
				knowledgeBase,
				round,
				maxRounds,
				lastWorkflowResult,
				forceReply,
				botInfo,
				autoReplyFallback,
				signal
			} = context;

			// Check if request was cancelled
			if (signal?.aborted) {
				debugLogger.log('[AI Assistant] Request cancelled');
				throw new Error('Request cancelled');
			}

			debugLogger.log('[AI Assistant] Sending analysis request to backend', {
				chatId,
				messageText,
				round,
				maxRounds,
				forceReply,
				hasContext: contextMessages?.length > 0,
				hasKnowledgeBase: knowledgeBase?.length > 0,
				hasBotInfo: !!botInfo,
				hasAutoReplyFallback: !!autoReplyFallback?.message
			});

			// Call backend API using apiClient with extended timeout for AI processing
			// AI requests can take longer than the default 30s timeout, especially with large knowledge bases
			// Set cancellableOnReconnect to allow this request to be cancelled on WebSocket reconnection and fallback to HTTP
			const response = await apiClient.request<AIAssistantResult>('/user/ai/assistant/analyze', {
				method: 'POST',
				body: {
					chatId,
					messageText,
					contextMessages,
					knowledgeBase,
					round,
					maxRounds,
					lastWorkflowResult,
					forceReply,
					botInfo,
					autoReplyFallback
				},
				cancellableOnReconnect: true
			});

			debugLogger.log('[AI Assistant] Backend response received:', response.data);

			return response.data!;

		} catch (error) {
			// Check if it's a cancellation
			if (error instanceof Error && error.message === 'Request cancelled') {
				debugLogger.log('[AI Assistant] Request was cancelled by user');
				throw error; // Re-throw to let caller handle cancellation
			}

			debugLogger.error('[AI Assistant] Analysis failed:', error);

			// Fallback to direct reply
			return {
				type: 'reply',
				replyContent: context.autoReplyFallback?.message?.trim()
					|| this.getFallbackReply(context.round, context.maxRounds),
				reasoning: 'Fallback due to error'
			};
		}
	}

	/**
	 * Get fallback reply message
	 */
	private getFallbackReply(round: number, maxRounds: number): string {
		const fallbackReplies = [
			'I understand your message. How can I assist you?',
			'Thanks for reaching out. What would you like to know?',
			'I\'m here to help. Please let me know what you need.',
			'Thank you for your message. How may I assist you today?',
			'I appreciate your patience. Let me help you with that.'
		];

		return fallbackReplies[Math.min(round - 1, fallbackReplies.length - 1)];
	}
}

// Export singleton instance
const aiAssistantService = new AIAssistantServiceClass();
export { aiAssistantService };
