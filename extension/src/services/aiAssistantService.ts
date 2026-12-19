/**
 * AI Assistant Service
 * Handles multi-round AI conversation logic with workflow execution support
 */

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

export class NoAssistantReply extends Error {}

class AIAssistantServiceClass {
	async analyzeAndDecide(context: AIAssistantAnalyzeRequest, draft = false): Promise<AIAssistantResult> {
		const { signal, ...body } = context;
		if (signal?.aborted) throw new Error('Request cancelled');

		// A metered request must not be replayed over HTTP after a socket timeout.
		const response = await apiClient.request<AIAssistantResult>('/user/ai/assistant/analyze', {
			method: 'POST',
			body,
			skipWebSocket: true,
			timeout: 120_000,
			suppressErrorToast: draft,
		});
		if (signal?.aborted) throw new Error('Request cancelled');
		if (response.code !== 0) throw response;

		const result = response.data;
		if (!result || typeof result !== 'object' ||
			('reasoning' in result && typeof result.reasoning !== 'string')) throw new NoAssistantReply();
		if (result.type === 'reply' && typeof result.replyContent === 'string' &&
			result.replyContent.trim() && !/^(?:OFFLINE$|[{\[]|```)/i.test(result.replyContent.trim()) &&
			Object.keys(result).every(key => ['type', 'replyContent', 'reasoning'].includes(key))) return result;
		if (!draft && !body.forceReply && result.type === 'workflow' &&
			typeof result.workflowId === 'string' && result.workflowId.trim() &&
			Object.keys(result).every(key => ['type', 'workflowId', 'reasoning'].includes(key))) return result;
		throw new NoAssistantReply();
	}
}

export const aiAssistantService = new AIAssistantServiceClass();
