import { ChatMessage } from "./messages";

/**
 * Workflow execution context
 */
export interface WorkflowContext {
  incomingMessage: ChatMessage|any
  chatId:string,
  messageId?: string;
  contextMessages?: ChatMessage[];
  aiAgent?:number;
  timestamp?:number;
  originalMessage?: ChatMessage|any
  previousNodeResult?:any;
  workflowGraph?:any;
  /** When true, CONFIRM nodes are auto-accepted instead of opening a confirmation UI. */
  autoConfirm?: boolean;
}
