import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext'
import whatsapp from '../../services/whatsapp'
import { flagsKey } from '../../services/smartFollowUpTime'
import { todayQueues } from './todayQueues'
import { account, draftReply, insertDraft, listChats, readChat, recheck, saveReminder } from '../../services/smartFollowUp'

function subscribe(fn) {
  whatsapp.on('status-changed', fn)
  window.addEventListener('auth:session-changed', fn)
  return () => {
    whatsapp.off('status-changed', fn)
    window.removeEventListener('auth:session-changed', fn)
  }
}

export function useTodaySession() {
  return useSyncExternalStore(subscribe, () => account().session)
}

const empty = () => ({ items: [], drafts: {}, invalid: {} })
// Keep excerpts in memory only, including when navigating to All tasks and back.
let cache = { session: '', ...empty() }

function readFlags(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    return Object.fromEntries(Object.entries(saved).filter(([, v]) => v.stopped || v.supersededAt || Math.max(v.at, v.until || 0) >= Date.now() - 7 * 86400000))
  } catch {
    return {}
  }
}

function failure(error) {
  if (error?.status === 401 || error?.code === 'SIGN_IN_REQUIRED') return 'signIn'
  if (error?.status === 402 || error?.status === 403) return 'denied'
  if (error?.status === 429) return 'quota'
  return ['blocked', 'pause', 'unavailable', 'stale', 'confirmTime', 'upcoming', 'occupied', 'wrongChat', 'notApplied', 'account',
    'draftFailed', 'duplicate', 'denied', 'saveFailed'].includes(error?.message) ? error.message : 'error'
}

export function useSmartFollowUp(todos, refreshTodos, waiting, now) {
  const [scope] = useState(account)
  const { hasOperation, hasPage } = useExtensionPermissions()
  const key = flagsKey(scope)
  const [flags, setFlags] = useState(() => readFlags(key))
  const [data, setData] = useState(() => cache.session === scope.session ? cache : empty())
  const [panel, setPanel] = useState(null)
  const [progress, setProgress] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const generation = useRef(0)
  const working = useRef(false)
  const alive = useRef(false)

  useEffect(() => {
    if (account().session === scope.session) cache = { ...data, session: scope.session }
  }, [data, scope])

  const invalidate = useCallback((chatId, reason) => {
    setData(prev => {
      if (!prev.items.some(item => item.chatId === chatId)) return prev
      return { ...prev, invalid: { ...prev.invalid, [chatId]: reason } }
    })
  }, [])

  useEffect(() => {
    alive.current = true
    const onMessage = event => {
      if (event.source !== window.parent || event.data?.type !== 'NEW_MESSAGE_EVENT') return
      const id = event.data.payload?.message?.chatId
      if (typeof id === 'string') invalidate(id.replace(/:\d+@/, '@'), 'stale')
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      alive.current = false
      generation.current++
    }
  }, [invalidate])

  function writeFlags(saved) {
    setFlags(saved)
    try { localStorage.setItem(key, JSON.stringify(saved)) } catch { setNote('storage') }
  }

  function recordScan(found, stops) {
    const saved = { ...flags }
    let changed = false
    for (const id of stops) {
      saved['stop:' + id] = { stopped: true }
      changed = true
    }
    // Only a completed, user-selected scan can durably retire a reminder.
    // Keep the original task untouched and store no new message text.
    for (const item of found) {
      if (item.kind !== 'callback') continue
      const task = taskFor(item)
      if (!task?.messageId || task.messageId === item.id || task.completed || task.autoExecute) continue
      const link = saved[task.messageId]
      if (link?.kind !== 'callback' || link.task !== task.id || link.chatId !== item.chatId ||
          item.at < link.at || item.at <= (link.supersededAt || 0)) continue
      saved[task.messageId] = { ...link, supersededAt: item.at }
      changed = true
    }
    if (changed) writeFlags(saved)
  }

  function flag(item, value) {
    const saved = { ...flags }
    if (value.task) {
      // A successful reschedule moves the link to the new source message.
      for (const [id, link] of Object.entries(flags)) {
        if (link.task === value.task && link.chatId === item.chatId) delete saved[id]
      }
    }
    saved[item.id] = { at: item.at, chatId: item.chatId, ...value }
    writeFlags(saved)
  }

  function close() {
    generation.current++
    setPanel(null)
    setProgress(null)
    working.current = false
    setBusy(false)
  }

  async function run(work, item) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setNote('')
    const token = ++generation.current
    const current = () => alive.current && token === generation.current && account().session === scope.session
    try {
      await work(current)
    } catch (err) {
      if (!current()) return
      const code = failure(err)
      if (item && code === 'blocked') recordScan([], [item.chatId])
      if (item && ['stale', 'blocked', 'pause', 'unavailable'].includes(code)) invalidate(item.chatId, code)
      if (['signIn','denied','quota','account'].includes(code)) setPanel(null)
      setNote(code)
    } finally {
      if (current()) {
        setProgress(null)
        working.current = false
        setBusy(false)
      }
    }
  }

  function choose(preselectId) {
    run(async current => {
      const chats = (await listChats(scope)).filter(c => !flags['stop:' + c.chatId])
      const initialSelection = chats.some(c => c.chatId === preselectId) ? [preselectId] : []
      if (current()) setPanel({ mode: 'choose', chats, initialSelection })
    })
  }

  function scan(selection) {
    run(async current => {
      const found = []
      const errors = []
      const invalid = {}
      for (const [i, chat] of selection.entries()) {
        if (!current()) return
        setProgress({ count: i + 1, total: selection.length })
        let result
        try {
          result = await readChat(scope, chat.chatId)
        } catch (e) {
          if (e.message === 'account') throw e
          result = { status: 'unavailable' }
        }
        if (result.status === 'found') found.push(result.item)
        else {
          invalid[chat.chatId] = result.status === 'clear' ? 'stale' : result.status
          if (result.status === 'unavailable') errors.push(chat.name)
        }
      }
      if (!current()) return
      recordScan(found, Object.keys(invalid).filter(id => invalid[id] === 'blocked'))
      const scanned = new Set(selection.map(x => x.chatId))
      setData(prev => ({
        ...prev,
        items: [...prev.items.filter(x => !scanned.has(x.chatId)), ...found],
        invalid: { ...Object.fromEntries(Object.entries(prev.invalid).filter(([id]) => !scanned.has(id))), ...invalid }
      }))
      setPanel({ mode: 'results', total: selection.length, found, errors })
    })
  }

  const queues = todayQueues({ now, waiting, items: data.items, flags, invalid: data.invalid, todos })
  const { taskFor, isStopped } = queues
  const canContact = item => !isStopped(item.chatId) && !queues.holdFor(item) && !data.invalid[item.chatId]
  const ignored = data.items.filter(item => flags[item.id]?.status === 'ignored' && !isStopped(item.chatId))
  const draftKey = item => item.chatId + '/' + item.id
  function setDraft(item, text) {
    setData(prev => ({ ...prev, drafts: { ...prev.drafts, [draftKey(item)]: { text, revision: item.revision, name: item.name, chatId: item.chatId } } }))
  }

  function edit(item) {
    setNote('')
    setPanel({ mode: 'edit', item, task: taskFor(item) })
  }

  function save(item, title, dueDate, task) {
    run(async current => {
      const id = await saveReminder(scope, item, title, dueDate, task?.id)
      if (!current()) return
      flag(item, { task: id, kind: item.kind, revision: item.revision, until: +dueDate })
      setPanel(null)
      setNote('saved')
      await refreshTodos()
    }, item)
  }

  function ai(item) {
    if (!canContact(item)) return
    setNote('')
    setPanel({ mode: 'ai', item })
  }

  function generate(item) {
    if (!canContact(item)) return
    run(async current => {
      const text = await draftReply(scope, item)
      if (current()) setDraft(item, text)
    }, item)
  }

  function insert(item) {
    const draft = data.drafts[draftKey(item)]
    if (!draft?.text.trim() || draft.revision !== item.revision || !canContact(item)) return
    run(async current => {
      await insertDraft(scope, item, draft.text)
      if (!current()) return
      setPanel(null)
      setNote('inserted')
      whatsapp.sendToContent('CLOSE_DRAWER')
    }, item)
  }

  function open(item) {
    if (!canContact(item)) return
    run(async current => {
      await recheck(scope, item)
      if (!current()) return
      await whatsapp.request('OPEN_CHAT', { chatId: item.chatId, messageId: item.id })
      if (current()) setPanel(null)
    }, item)
  }

  return {
    oldDrafts: Object.values(data.drafts).filter(d => d.text && (data.invalid[d.chatId] ||
      !data.items.some(item => item.revision === d.revision && item.chatId === d.chatId))),
    showOldDrafts() { setNote(''); setPanel({mode:'oldDrafts'}) },
    ...queues, canContact,
    ignored, busy, progress, panel, note, close, choose, scan, edit, save,
    open, ai, generate, insert, setDraft,
    itemFor: todo => data.items.find(item => item.kind === 'callback' && item.id === todo.messageId &&
      queues.confirmation(item)?.taskId === todo.id && canContact(item)),
    invalid: data.invalid,
    draft: item => data.drafts[draftKey(item)],
    canAI: hasOperation('smartReply'),
    canSave: item => !isStopped(item.chatId) && hasPage('todolist') && hasOperation(taskFor(item) ? 'todolist:update' : 'todolist:create'),
    dismiss(item, status) {
      flag(item, { status })
      setNote('')
      if (panel?.mode !== 'results') setPanel(null)
    },
    restore(item) { flag(item, {}); setNote(''); setPanel(null) },
    showIgnored() { setNote(''); setPanel({ mode: 'ignored' }) },
    show(item) { setNote(''); setPanel({ mode: 'detail', item }) },
  }
}
