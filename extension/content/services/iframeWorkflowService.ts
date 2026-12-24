import { debugLogger } from '../utils/debug';
import { ApiProxyService } from './ApiProxyService';
import type { WorkflowContext, ChatMessage, ApiResponse } from '../../src/types/whatsapp';
import { WAProService } from './WAProService';
import { hydrateWorkflowIncomingQuotedMessage } from './workflow/quotedMessageHydration.mjs';

/**
 * Workflow execution result
 */
export interface WorkflowExecutionResult {
  success: boolean;
  data?: any;
  error?: string;
  code?: number;
  message?: string;
}

/**
 * Iframe Workflow Service - Executes workflows via panel iframe
 * This service handles EXECUTE_WORKFLOW communication with the iframe
 */
class IframeWorkflowService {
  private apiProxyService: ApiProxyService;

  constructor() {
    this.apiProxyService = ApiProxyService.getInstance();
  }

  /**
   * Execute workflow via panel iframe
   * This method sends EXECUTE_WORKFLOW message to the iframe for execution
   * Based on executeAIAssistantWorkflow implementation pattern
   *
   * @param workflowId - The ID of the workflow to execute
   * @param context - The workflow execution context
   * @returns Promise<WorkflowExecutionResult>
   */
  async executeWorkflowViaIframe(
    workflowId: string,
    context: WorkflowContext
  ): Promise<ApiResponse<any>> {
      const hydratedContext = await hydrateWorkflowIncomingQuotedMessage(
        context,
        (quotedMsgId: string) => WAProService.getInstance().getMessageById(quotedMsgId, false),
        debugLogger
      );
      debugLogger.log('IframeWorkflowService: Executing workflow via iframe', { workflowId, context: hydratedContext });

      const response = await this.apiProxyService.sendToIframe({
        type: 'EXECUTE_WORKFLOW',
        payload: {
          workflowId,
          context: hydratedContext
        }
      });

      debugLogger.log('IframeWorkflowService: Workflow execution response', response?.payload?.code);

      return response.payload as ApiResponse<any>; 
  }

  /**
   * Execute workflow via panel iframe with extended parameters
   * Convenience method for executing workflows with ChatMessage and contact data
   *
   * @param workflowId - The ID of the workflow to execute
   * @param incomingMessage - The ChatMessage object
   * @param chatId - The chat ID
   * @param contactData - Additional contact data to merge into chatInfo
   * @param contextMessages - Optional context messages array
   * @returns Promise<any> - Returns null on failure, data on success
   */
  async executeWorkflowViaIframeWithMessage(
    workflowId: string,
    incomingMessage: ChatMessage,
    chatId: string,
    contextMessages?: ChatMessage[]
  ): Promise<any> {
    const result = await this.executeWorkflowViaIframe(workflowId, {
      incomingMessage,
      chatId,
      contextMessages
    });

    return result.code === 0 ? result.data : null;
  }
}

// Export singleton instance
export const iframeWorkflowService = new IframeWorkflowService();

// Export class for testing or custom instances
export default IframeWorkflowService;
