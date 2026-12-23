import { account } from '../../services/smartFollowUp';
import { authService } from '../../services/authService';
import { todoService } from '../../services/todoService';
import { getCurrentDatabase, getDatabaseForUser } from '../../utils/database';

/**
 * The open to-do that already covers what this customer is waiting for: it is
 * linked to this chat only and was added after the customer's last message.
 * A newer message can therefore get its own to-do.
 */
export function waitingTodo(todos, chat) {
  return todos.find((todo) => !todo.completed && todo.contactIds?.length === 1 && todo.contactIds[0] === chat.chatId &&
    !(new Date(todo.createdAt) < chat.timestamp * 1000));
}

/** Save a normal to-do for a waiting chat, unless the account, the permission or the list has changed. */
export async function saveWaitingTodo(scope, chat, title, dueDate) {
  const write = async () => {
    const db = getCurrentDatabase();
    const ensure = () => {
      if (account().session !== scope.session || getCurrentDatabase() !== db ||
          db !== getDatabaseForUser(scope.owner)) throw new Error('account');
    };
    ensure();
    const todos = await todoService.list();
    ensure();
    if (authService.getState().lastPermissions?.operations['todolist:create'] !== true) throw new Error('denied');
    if (waitingTodo(todos, chat)) throw new Error('duplicate');
    const todo = await todoService.create({
      title: title.trim(), dueDate, contactIds: [chat.chatId], completed: false, autoExecute: false,
    });
    if (!todo?.id) throw new Error('saveFailed');
  };
  // One writer per chat, so two open panels cannot both add the same to-do.
  return navigator.locks ? navigator.locks.request(`waiting-todo:${scope.key}:${chat.chatId}`, write) : write();
}
