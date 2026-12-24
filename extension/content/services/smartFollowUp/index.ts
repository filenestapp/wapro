import { serializeMessageKey } from '../../utils/messageKey'
import { callbackHold, isOptOut, recognize, WEEK, type Candidate, type Line, type Media } from '../../utils/smartFollowUp'

export interface ChatRef { chatId: string; name: string }
export interface FollowUp extends ChatRef, Candidate { revision: string }
export type ScanResult = ({ status: 'blocked' | 'pause' | 'unavailable' | 'clear' } | { status: 'found'; item: FollowUp }) & {
  /** The readable texts and the types of media messages, only for a scan that can continue with an AI analysis. */
  lines?: Line[]
}
export type ScanRequest = {
  op: 'list' | 'read' | 'insert'
  owner: string
  chatId?: string
  texts?: boolean
  revision?: string
  draft?: string
  confirmation?: {chatId: string; messageId: string; revision: string; taskId: string; due: number}
}

function idOf(id: any): string {
  return typeof id === 'string' ? id : id?._serialized || ''
}

function flag(model: any, key: string) {
  return (typeof model?.[key] === 'function' ? model[key]() : model?.[key]) === true
}

function isBotChat(chat: any): boolean {
  // WA-JS can expose the bot flag on the WhatsApp ID rather than the contact.
  for (const model of [chat, chat.id, chat.contact, chat.contact?.id]) {
    try {
      if (flag(model, 'isBot') || flag(model, 'isMetaAI')) return true
    } catch {
      // A partially loaded ID may not support these methods. Check the other signals.
    }
  }
  const preview = chat.previewMessage
  if ((preview?.type === 'rich_response' || preview?.type === 'bot_response') &&
      !(preview.id?.fromMe ?? preview.fromMe) && !preview.isForwarded && !preview.forwarded && !preview.forwardingScore) return true

  // Meta AI can arrive as an ordinary private chat with no bot flags.
  return [chat.formattedTitle, chat.name, chat.contact?.name, chat.contact?.pushname, chat.contact?.verifiedName].some(name =>
    typeof name === 'string' && /^meta\s*ai$/i.test(name.normalize('NFKC').replace(/\p{Cf}/gu, '').trim()))
}

function eligible(chat: any, owner: string) {
  const id = idOf(chat?.id)
  return id !== owner && id !== '0@c.us' && /^\d+@(c\.us|lid)$/.test(id) &&
    !chat.isGroup && !chat.archive && !isBotChat(chat) &&
    !flag(chat.contact, 'isMe') && !flag(chat.contact, 'isPSA') && !flag(chat.id, 'isPSA')
}

const chatRef = (chat: any): ChatRef => ({
  chatId: idOf(chat.id),
  name: chat.formattedTitle || chat.contact?.name || chat.contact?.pushname || idOf(chat.id).split('@')[0],
})

const stamp = (m: any) => Number(m?.t || m?.timestamp || 0) * 1000
const weekStart = () => Date.now() - WEEK

const MEDIA = new Map<string, Media>([
  ['image', 'image'], ['audio', 'audio'], ['ptt', 'audio'], ['video', 'video'], ['gif', 'video'], ['ptv', 'video'], ['document', 'document'],
])

// The local rules and an analysis use up to 20 messages. More are read, because a series of
// pictures would otherwise push the question before it out of the analysis.
const RECENT = 20
const READ = 60

/** What an analysis may get: texts and media types. A series of the same media from one side counts once. */
function shareable(lines: Line[]): Line[] {
  return lines.filter(line => line.text || line.media).filter((line, i, all) => {
    const next = all[i + 1]
    return !line.media || next?.media !== line.media || next.mine !== line.mine
  }).slice(-RECENT)
}

// Keep raw models inside the host. The panel receives the evidence for a matched item,
// and the texts only when the scan asks for them.
export async function inspectChat(chat: any, messages: any[], texts = false): Promise<ScanResult> {
  if (!Array.isArray(messages) || !messages.length) return { status: 'unavailable' }
  const ordered = [...messages].sort((a,b) => stamp(a) - stamp(b)).slice(-READ)
  const last = ordered[ordered.length - 1]
  if (!stamp(last) || stamp(chat.previewMessage) > stamp(last)) return { status: 'unavailable' }
  const all: Line[] = []
  const lines: Line[] = []
  let usable = false
  for (const [i, msg] of ordered.entries()) {
    if (!stamp(msg)) return { status: 'unavailable' }
    if (stamp(msg) < weekStart()) continue
    const mine = msg.id?.fromMe ?? msg.fromMe
    const id = serializeMessageKey(msg.id) || ''
    const peer = idOf(msg.id?.remote)
    if (peer && peer !== idOf(chat.id)) return { status: 'unavailable' }
    if (['notification_template','e2e_notification','protocol','reaction'].includes(msg.type)) continue
    // A later attachment, ambiguous direction or forwarded message cannot prove an earlier promise is still open.
    const valid = id && typeof mine === 'boolean' && msg.type === 'chat' && !msg.isForwarded &&
      !msg.forwarded && !msg.forwardingScore && !msg.broadcast && !msg.isGroupMsg &&
      typeof msg.body === 'string' && !/^\s*(?:>|[“"]|forwarded message)/i.test(msg.body)
    const text = valid ? msg.body.trim() : ''
    if (text) usable = true
    const media = id && typeof mine === 'boolean' && !msg.broadcast && !msg.isGroupMsg
      ? MEDIA.get(msg.type) : undefined
    const line: Line = { id, mine: mine === true, at: stamp(msg), text, ...(media && { media }) }
    all.push(line)
    if (i >= ordered.length - RECENT) lines.push(line)
  }
  if (!usable) return { status: 'unavailable' }
  const candidate = recognize(lines)
  // A customer who asked for no contact is never analysed.
  const optedOut = candidate === 'blocked' || all.some(line => !line.mine && isOptOut(line.text))
  const shared = texts && !optedOut ? { lines: shareable(all) } : {}
  if (!candidate) return { status: 'clear', ...shared }
  if (typeof candidate === 'string') return { status: candidate, ...shared }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(lines)))
  const revision = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  return { status: 'found', item: { ...chatRef(chat), ...candidate, revision }, ...shared }
}

function composer() {
  return document.querySelector<HTMLElement>('#main footer [contenteditable="true"][role="textbox"]')
}

function contents(editor: HTMLElement) {
  return (editor.innerText || editor.textContent || '').replace(/[\u200b\ufeff]/g, '').trim()
}

const inserting = new Set<string>()
export async function handleFollowUp(req: ScanRequest, wpp: any = window.WPP) {
  const sameAccount = () => !!req.owner && idOf(wpp?.conn?.getMyUserId?.()) === req.owner
  if (!sameAccount()) throw new Error('account')
  if (req.op === 'list') {
    const chats = await wpp.chat.list({ onlyUsers: true })
    if (!sameAccount()) throw new Error('account')
    return chats.filter((c: any) => eligible(c, req.owner) &&
      Math.max(stamp(c), stamp(c.previewMessage)) >= weekStart()).map(chatRef)
  }
  const id = req.chatId
  if (!id || !/^\d+@(c\.us|lid)$/.test(id)) throw new Error('unavailable')
  const chat = await wpp.chat.get(id)
  if (!sameAccount()) throw new Error('account')
  if (!eligible(chat, req.owner) || idOf(chat.id) !== id) throw new Error('unavailable')
  const messages = await wpp.chat.getMessages(id, { count: READ })
  const result = await inspectChat(chat, messages, req.op === 'read' && req.texts === true)
  if (!sameAccount()) throw new Error('account')
  if (req.op === 'read') return result
  if (result.status === 'blocked' || result.status === 'pause') throw new Error(result.status)
  if (req.op !== 'insert' || !req.draft?.trim() || result.status !== 'found' ||
      req.revision !== result.item.revision) throw new Error('stale')
  // The panel verifies the linked task. Match its confirmation to the
  // re-read source before considering the time, never to a chat alone.
  const link = req.confirmation
  const confirmed = link?.taskId && link.chatId === id && link.revision === result.item.revision &&
    link.messageId === result.item.id && link.due >= result.item.at ? link.due : undefined
  const hold = callbackHold(result.item, Date.now(), confirmed)
  if (hold) throw new Error(hold)
  const active = () => idOf(wpp.chat.getActiveChat?.()?.id) === id
  const input = composer()
  if (!input || !active()) throw new Error('wrongChat')
  if (inserting.has(id) || contents(input) || input.querySelector('img') || chat.getComposeContents?.()?.text) {
    throw new Error('occupied')
  }
  inserting.add(id)
  try {
    // The bundled WA-JS targets the active composer synchronously when called without a chat id.
    // Its explicit-id overload can write a background draft after an async lookup.
    await wpp.chat.setInputText(req.draft)
    await new Promise(resolve => setTimeout(resolve, 100))
    if (!sameAccount() || !active() || composer() !== input || contents(input) !== req.draft.trim()) {
      throw new Error('notApplied')
    }
    return true
  } finally {
    inserting.delete(id)
  }
}

// The transferred port keeps evidence and edited text out of the window event log.
export function serveFollowUp(port: MessagePort) {
  port.onmessage = async ({ data }) => {
    port.onmessage = null
    try {
      port.postMessage({ payload: await handleFollowUp(data) })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      port.postMessage({ error: ['account','blocked','pause','confirmTime','upcoming','wrongChat','occupied','stale','notApplied'].includes(code) ? code : 'unavailable' })
    } finally {
      port.close()
    }
  }
}
