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
  /** Started by a schedule, a to-do, auto reply or the AI assistant, so nobody sees at once that it failed. */
  automatic?: boolean;
  /** A step before this one has been carried out, also one of the Flow that links to this one. */
  hasRunStep?: boolean;
  /** Shared by all steps of a run: whether a message may have arrived or an integration action was called. */
  run?: { hasSent: boolean };
}
