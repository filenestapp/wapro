import { describe, expect, it } from 'vitest'
import { summarizeWaitingChats } from '../../content/utils/waitingChats'
import {
  DISMISSED_WAITING_STORAGE_KEY,
  dismissWaitingChat,
  filterDismissedWaiting,
  loadDismissedWaiting,
  saveDismissedWaiting,
} from '../../src/pages/Today/todayModel'

const now = 1_800_000_000
const chat = (id: string, msg: any, extra: any = {}) => ({ id: { _serialized: id }, previewMessage: msg, ...extra })

describe('waiting chats', () => {
  it('keeps one-to-one chats whose last message is from the customer, unread then longest wait first', () => {
    const rows = summarizeWaitingChats([
      chat('1@c.us', { id: { fromMe: false }, t: now - 120, type: 'chat', body: 'Perfecto.\n¿Cómo pago?' }, { formattedTitle: 'Maya', unreadCount: 2 }),
      chat('2@c.us', { id: { fromMe: true }, t: now - 60, type: 'chat', body: 'sent by me' }),
      chat('3@g.us', { id: { fromMe: false }, t: now - 60, type: 'chat', body: 'group' }, { isGroup: true }),
      chat('status@broadcast', { id: { fromMe: false }, t: now - 60, type: 'chat', body: 'status' }),
      chat('4@c.us', { id: { fromMe: false }, t: now - 8 * 86400, type: 'chat', body: 'too old' }),
      chat('5@lid', { id: { fromMe: false }, t: now - 3600, type: 'image', caption: '' }, { contact: { pushname: 'Ravi' } }),
      chat('6@c.us', { id: { fromMe: false }, t: now - 30, type: 'chat', body: 'archived' }, { archive: true }),
    ], now)
    expect(rows).toEqual([
      { chatId: '1@c.us', name: 'Maya', lastMessage: 'Perfecto. ¿Cómo pago?', kind: 'text', timestamp: now - 120, unreadCount: 2 },
      { chatId: '5@lid', name: 'Ravi', lastMessage: '', kind: 'image', timestamp: now - 3600, unreadCount: 0 },
    ])
  })

  it('skips the WhatsApp account, bot replies, system notices, ciphertext, calls, stickers, and reactions', () => {
    const models = (...msgs: any[]) => ({ msgs: { getModelsArray: () => msgs } })
    const rows = summarizeWaitingChats([
      chat('0@c.us', { id: { fromMe: false }, t: now - 60, type: 'interactive' }),
      chat('8@c.us', null, models({ id: { fromMe: false }, t: now - 60, type: 'rich_response' })),
      chat('9@c.us', null, { ...models(
        { id: { fromMe: false }, t: now - 300, type: 'chat', body: 'real question' },
        { id: { fromMe: false }, t: now - 10, type: 'e2e_notification' },
      ), formattedTitle: 'Lina' }),
      chat('10@c.us', null, models(
        { id: { fromMe: true }, t: now - 300, type: 'chat', body: 'my answer' },
        { id: { fromMe: false }, t: now - 10, type: 'notification_template' },
      )),
      chat('11@c.us', null, { ...models({ id: { fromMe: false }, t: now - 20, type: 'ciphertext' }), unreadCount: 1 }),
      chat('12@lid', null, { ...models({ id: { fromMe: false }, t: now - 15, type: 'chat', body: 'hello' }), contact: { isPSA() { return false }, isBot: () => false } }),
      chat('13@c.us', null, { ...models({ id: { fromMe: false }, t: now - 15, type: 'chat', body: 'psa' }), contact: { isPSA: () => true } }),
      chat('14@c.us', { id: { fromMe: false }, t: now - 25, type: 'call_log' }, { unreadCount: 1 }),
      chat('15@c.us', { id: { fromMe: false }, t: now - 25, type: 'sticker' }, { unreadCount: 1 }),
      chat('16@c.us', null, models(
        { id: { fromMe: true }, t: now - 100, type: 'chat', body: 'sent by me' },
        { id: { fromMe: false }, t: now - 20, type: 'reaction' },
      )),
      chat('17@c.us', { id: { fromMe: false }, t: now - 20, type: 'protocol' }),
      chat('18@c.us', { id: { fromMe: false }, t: now - 20, type: 'chat', body: '   ' }),
      chat('19@c.us', { id: { fromMe: false }, t: now - 20, type: 'unknown_placeholder' }),
    ], now)
    expect(rows.map((r) => [r.chatId, r.kind, r.lastMessage])).toEqual([
      ['9@c.us', 'text', 'real question'],
      ['12@lid', 'text', 'hello'],
    ])
  })

  it('excludes already-read short closing acknowledgements and ack emojis, but keeps questions and unread items', () => {
    const readAcks = [
      '加咯！！',
      'ok',
      'Okay.',
      'thanks~',
      'Thank you!',
      '收到。',
      '知道了',
      '不客气',
      '好的，谢谢！',
      'ok, thanks!',
      'ok 👍',
      '👍',
      '🙏',
      '👌',
      '🤝',
      '❤️',
      '👏',
      '😊',
      '👍👍',
    ]
    const excluded = readAcks.map((body, i) =>
      chat(`ack-${i}@c.us`, { id: { fromMe: false }, t: now - 100 - i, type: 'chat', body }, { unreadCount: 0 }),
    )
    expect(summarizeWaitingChats(excluded, now)).toEqual([])

    const kept = [
      chat('q1@c.us', { id: { fromMe: false }, t: now - 50, type: 'chat', body: 'ok?' }, { unreadCount: 0 }),
      chat('q2@c.us', { id: { fromMe: false }, t: now - 40, type: 'chat', body: '可以吗？' }, { unreadCount: 0 }),
      chat('q3@c.us', { id: { fromMe: false }, t: now - 30, type: 'chat', body: '收到?' }, { unreadCount: 0 }),
      chat('u1@c.us', { id: { fromMe: false }, t: now - 20, type: 'chat', body: 'ok' }, { unreadCount: 1 }),
      chat('u2@c.us', { id: { fromMe: false }, t: now - 15, type: 'chat', body: '👍' }, { unreadCount: 2 }),
      chat('r1@c.us', { id: { fromMe: false }, t: now - 10, type: 'chat', body: '好的，什么时候发货' }, { unreadCount: 0 }),
    ]
    expect(summarizeWaitingChats(kept, now).map((r) => r.chatId)).toEqual([
      'u1@c.us',
      'u2@c.us',
      'q1@c.us',
      'q2@c.us',
      'q3@c.us',
      'r1@c.us',
    ])
  })

  it('orders unread before read (longest wait first in each tier) and respects limit', () => {
    const fromList = chat('7@c.us', { id: { fromMe: false }, t: now - 10, type: 'chat', body: 'preview' }, {
      msgs: { last: () => ({ id: { fromMe: true }, t: now - 5, type: 'chat', body: 'my reply' }) },
    })
    expect(summarizeWaitingChats([fromList], now)).toEqual([])

    const mixed = [
      chat('read-oldest@c.us', { id: { fromMe: false }, t: now - 500, type: 'chat', body: 'help please' }, { unreadCount: 0 }),
      chat('unread-newer@c.us', { id: { fromMe: false }, t: now - 100, type: 'chat', body: 'need price' }, { unreadCount: 1 }),
      chat('unread-older@c.us', { id: { fromMe: false }, t: now - 200, type: 'chat', body: 'hello?' }, { unreadCount: 3 }),
      chat('read-newer@c.us', { id: { fromMe: false }, t: now - 300, type: 'chat', body: 'send invoice' }, { unreadCount: 0 }),
    ]
    expect(summarizeWaitingChats(mixed, now, 3).map((r) => r.chatId)).toEqual([
      'unread-older@c.us',
      'unread-newer@c.us',
      'read-oldest@c.us',
    ])
  })
})

describe('today waiting dismiss persistence', () => {
  it('hides dismissed chats until a newer customer message arrives and persists by chatId -> timestamp', () => {
    const store = new Map<string, string>()
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
    } as unknown as Storage

    const items = [
      { chatId: 'a@c.us', timestamp: now - 100 },
      { chatId: 'b@c.us', timestamp: now - 50 },
    ]
    let dismissed = dismissWaitingChat({ 'stale@c.us': now - 20 * 86400 }, 'a@c.us', now - 100, now)
    saveDismissedWaiting(dismissed, mockStorage)

    const loaded = loadDismissedWaiting(mockStorage)
    expect(loaded).toEqual({ 'a@c.us': now - 100 })
    expect(JSON.parse(store.get(DISMISSED_WAITING_STORAGE_KEY) || '{}')).toEqual({ 'a@c.us': now - 100 })

    expect(loadDismissedWaiting(mockStorage, 'another-database')).toEqual({})

    // Dismissed chat stays hidden for same timestamp.
    expect(filterDismissedWaiting(items, loaded).map((c) => c.chatId)).toEqual(['b@c.us'])

    // Newer message from a@c.us automatically re-appears.
    const withNewer = [
      { chatId: 'a@c.us', timestamp: now - 10 },
      { chatId: 'b@c.us', timestamp: now - 50 },
    ]
    expect(filterDismissedWaiting(withNewer, loaded).map((c) => c.chatId)).toEqual(['a@c.us', 'b@c.us'])
  })
})
