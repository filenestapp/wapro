import { confirmedTime } from '../../services/smartFollowUpTime'
import { callbackBoundary, callbackHold, recognize } from '../../../content/utils/smartFollowUp'
import { pickTodayTodos } from './todayModel'

// A preview is already visible in Today. Never request history or persist a stop
// from a truncated preview. An explicit scan provides the full, durable decision.
function previewSignal(chat, now, priorCallbackAt) {
  if (!chat.lastMessage || (chat.kind && chat.kind !== 'text') || /^\s*(?:>|[“"]|forwarded message)/i.test(chat.lastMessage)) return null
  return recognize([{
    id: 'preview:' + chat.chatId, at: chat.timestamp * 1000, text: chat.lastMessage, mine: false,
  }], +now, priorCallbackAt)
}

const byTime = (a, b) => (a.due ?? a.at) - (b.due ?? b.at)

export function todayQueues({ now, waiting, items, flags, invalid, todos }) {
  const linked = new Map(todos.filter(t => t.messageId).map(t => [t.messageId, t]))
  // A short correction is meaningful only in a chat with a known callback.
  // Reuse the already visible preview, without fetching chat history.
  const known = new Map()
  function remember(chatId, at) {
    if (at > (known.get(chatId) ?? 0)) known.set(chatId, at)
  }
  for (const item of items) {
    if (item.kind === 'callback' && !flags[item.id]?.status && !linked.get(item.id)?.completed) {
      remember(item.chatId, item.at)
    }
  }
  for (const task of linked.values()) {
    const flag = flags[task.messageId]
    if (flag?.kind === 'callback' && flag.task === task.id && !task.completed && !task.autoExecute &&
        task.contactIds?.includes(flag.chatId)) remember(flag.chatId, flag.at)
  }
  const previews = new Map(waiting.map(chat => [chat.chatId, previewSignal(chat, now, known.get(chat.chatId))]))
  const isStopped = id => previews.get(id) === 'blocked' || !!flags['stop:' + id]?.stopped || invalid[id] === 'blocked'
  const superseded = item => {
    if (item.kind !== 'callback') return false
    const link = flags[item.id]
    const preview = previews.get(item.chatId)
    return (link?.supersededAt && link.chatId === item.chatId && link.task === linked.get(item.id)?.id) ||
      (preview?.kind === 'callback' && preview.at > item.at)
  }

  function taskFor(item) {
    const task = linked.get(item.id)
    if (task?.contactIds?.includes(item.chatId)) return task
    if (item.kind !== 'callback') return null
    // A changed appointment replaces the previous time only after confirmation.
    const previous = todos.filter(t => t.id && !t.completed && t.contactIds?.includes(item.chatId) &&
      flags[t.messageId]?.task === t.id && flags[t.messageId]?.kind === 'callback')
    return previous.length === 1 ? previous[0] : null
  }

  function confirmation(item) {
    return confirmedTime(item, linked.get(item.id), flags[item.id])
  }

  const holdFor = item => superseded(item) ? 'confirmTime' : callbackHold(item, +now, confirmation(item)?.due)

  function isVisible(item) {
    const task = taskFor(item)
    return !superseded(item) && !isStopped(item.chatId) && !flags[item.id]?.status && !invalid[item.chatId] &&
      (task?.messageId !== item.id || holdFor(item) === 'confirmTime') && !task?.autoExecute && !task?.completed
  }

  const active = [], upcoming = [], pendingTime = [], stopped = [], remaining = []
  const held = { upcoming, confirmTime: pendingTime }
  const replaced = new Set()
  const covered = new Set()
  const cover = (chatId, at) => covered.add(chatId + ':' + at)

  for (const [messageId, flag] of Object.entries(flags)) {
    if (flag.status && flag.chatId) cover(flag.chatId, flag.at)
    const task = linked.get(messageId)
    if (flag.task && task?.id === flag.task) {
      for (const chatId of task.contactIds || []) cover(chatId, flag.at)
    }
  }

  for (const item of items) {
    cover(item.chatId, item.at)
    const task = taskFor(item)
    // New evidence retires the previous reminder even if this suggestion
    // later becomes stale. Never mutate the task before confirmation.
    const visible = isVisible(item)
    const suspended = item.kind === 'callback' &&
      (task?.messageId !== item.id || invalid[item.chatId] === 'stale')
    if (task && (visible || suspended)) replaced.add(task.id)
    if (!visible) continue
    const hold = holdFor(item)
    if (hold) held[hold].push(item)
    else active.push(item)
  }

  for (const chat of waiting) {
    if (isStopped(chat.chatId)) {
      stopped.push(chat)
      continue
    }
    const previewAt = chat.timestamp * 1000
    if (covered.has(chat.chatId + ':' + previewAt) || previewAt < (known.get(chat.chatId) ?? 0)) continue
    const signal = previews.get(chat.chatId)
    if (signal?.kind === 'callback') {
      const preview = { ...chat, ...signal, preview: true }
      const task = taskFor(preview)
      if (task) replaced.add(task.id)
      const hold = callbackHold(signal, +now)
      if (hold) {
        held[hold].push(preview)
        continue
      }
    }
    remaining.push(chat)
  }

  // Only tasks created by this feature get the callback time gate. Ordinary
  // to-dos keep the existing end-of-day semantics, including service work.
  const deferred = new Set()
  for (const task of todos) {
    const flag = flags[task.messageId]
    if (!flag?.task || flag.task !== task.id || task.completed || replaced.has(task.id)) continue
    if (task.contactIds?.some(isStopped)) {
      deferred.add(task.id)
    } else if (flag.kind === 'callback' && flag.supersededAt && !task.autoExecute &&
        task.contactIds?.includes(flag.chatId)) {
      // The replacement may no longer be in memory or in the waiting preview.
      // Offer a fresh review without reconstructing a time from the old task.
      deferred.add(task.id)
      pendingTime.push({
        id: task.messageId, chatId: flag.chatId, at: flag.supersededAt,
        name: task.title, preview: true, needsScan: true,
      })
    } else if (flag.kind === 'callback' && task.dueDate && new Date(task.dueDate) > now) {
      deferred.add(task.id)
      upcoming.push({ id: task.messageId, name: task.title, due: +new Date(task.dueDate), saved: true })
    }
  }

  const todayTodos = pickTodayTodos(todos, now).filter(({todo}) => !deferred.has(todo.id) && !replaced.has(todo.id))
  return {
    active: active.sort(byTime), upcoming: upcoming.sort(byTime), waiting: remaining, stopped,
    nextCallback: upcoming.reduce((first, item) => Math.min(first, item.saved ? item.due : callbackBoundary(item)), Infinity),
    todayTodos, count: active.length + remaining.length + todayTodos.length,
    pendingTime: pendingTime.sort(byTime), holdFor, confirmation, taskFor, isVisible, isStopped,
  }
}
