import type { DbTodo } from '../types/whatsapp'
import type { FollowUp } from '../../content/services/smartFollowUp'
import { validTime } from '../../content/utils/smartFollowUp'

export function flagsKey(scope: {key: string}) {
  return 'wapro.followUp.v1.' + scope.key
}

// A stale task, an unrelated reminder or a different version of the same
// conversation must not unlock an unresolved callback.
export function confirmedTime(
  item: FollowUp,
  task?: DbTodo | null,
  link?: { task?: string; kind?: string; chatId?: string; revision?: string },
) {
  if (item.kind !== 'callback' || !task?.id || task.completed || task.autoExecute ||
      !task.dueDate || task.messageId !== item.id || !task.contactIds?.includes(item.chatId) ||
      link?.kind !== 'callback' || link.task !== task.id || link.chatId !== item.chatId ||
      !item.revision || link.revision !== item.revision) return undefined
  const due = +new Date(task.dueDate)
  if (!validTime(due) || due < item.at) return undefined
  return { chatId: item.chatId, messageId: item.id, revision: item.revision, taskId: task.id, due }
}
