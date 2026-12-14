/**
 * Todo-related type definitions
 */

export type PendingTodoData = {
  title: string;
  messageId: string;
  messageText: string;
  contactIds: string[];
};

export type TodoListProps = {
  pendingTodoData?: PendingTodoData | null;
  onClearPendingData?: () => void;
};
