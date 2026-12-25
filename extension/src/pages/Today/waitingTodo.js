import { isDatabaseOf } from '../../services/accountDatabase';
import { account } from '../../services/smartFollowUp';
import { authService } from '../../services/authService';
import { todoService } from '../../services/todoService';
import { getCurrentDatabase } from '../../utils/database';

const KEEP_MS = 14 * 86400000;
const storageKey = (scope) => `wapro.waitingTodo.v1.${scope.key}`;

/** Which to-do was added for which customer message: `{ [chatId]: { todo, at } }`, `at` in Unix seconds. */
export function readWaitingLinks(scope) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(scope)) || '{}') || {};
  } catch {
    return {};
  }
}

function remember(scope, chat, todo) {
  const recent = Object.entries(readWaitingLinks(scope)).filter(([, link]) => link.at * 1000 > Date.now() - KEEP_MS);
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify({ ...Object.fromEntries(recent), [chat.chatId]: { todo, at: chat.timestamp } }));
  } catch {
    // The to-do is saved. Only the mark on the row is missing.
  }
}

/**
 * The open to-do that was added here for the customer's last message. A newer
 * message can get its own to-do. Creation times are not compared, because the
 * device clock can be off and cloud sync rewrites them.
 */
export function waitingTodo(todos, chat, links) {
  const link = links[chat.chatId];
  if (!link || link.at < chat.timestamp) return undefined;
  return todos.find((todo) => todo.id === link.todo && !todo.completed);
}

/** Save a normal to-do for a waiting chat, unless the account, the permission or the list has changed. */
export async function saveWaitingTodo(scope, chat, title, dueDate) {
  const write = async () => {
    const db = getCurrentDatabase();
    const ensure = () => {
      if (account().session !== scope.session || getCurrentDatabase() !== db ||
          !isDatabaseOf(scope.owner)) throw new Error('account');
    };
    ensure();
    const todos = await todoService.list();
    ensure();
    if (authService.getState().lastPermissions?.operations['todolist:create'] !== true) throw new Error('denied');
    if (waitingTodo(todos, chat, readWaitingLinks(scope))) throw new Error('duplicate');
    const todo = await todoService.create({
      title: title.trim(), dueDate, contactIds: [chat.chatId], completed: false, autoExecute: false,
    });
    if (!todo?.id) throw new Error('saveFailed');
    remember(scope, chat, todo.id);
  };
  // One writer per chat, so two open panels cannot both add the same to-do.
  return navigator.locks ? navigator.locks.request(`waiting-todo:${scope.key}:${chat.chatId}`, write) : write();
}
