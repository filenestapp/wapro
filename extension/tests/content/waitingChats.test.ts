import { describe, expect, it } from 'vitest'
import { summarizeWaitingChats } from '../../content/utils/waitingChats'

const now = 1_800_000_000
const chat = (id: string, msg: any, extra: any = {}) => ({ id: { _serialized: id }, previewMessage: msg, ...extra })

describe('waiting chats', () => {
  it('keeps one-to-one chats whose last message is from the customer, longest wait first', () => {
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
      { chatId: '5@lid', name: 'Ravi', lastMessage: '', kind: 'image', timestamp: now - 3600, unreadCount: 0 },
      { chatId: '1@c.us', name: 'Maya', lastMessage: 'Perfecto. ¿Cómo pago?', kind: 'text', timestamp: now - 120, unreadCount: 2 },
    ])
  })

  it('skips the WhatsApp account, bot replies and system notices', () => {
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
      chat('11@c.us', null, models({ id: { fromMe: false }, t: now - 20, type: 'ciphertext' })),
      // WhatsApp exposes isPSA as a method; only its result counts.
      chat('12@lid', null, { ...models({ id: { fromMe: false }, t: now - 15, type: 'chat', body: 'hello' }), contact: { isPSA() { return false }, isBot: () => false } }),
      chat('13@c.us', null, { ...models({ id: { fromMe: false }, t: now - 15, type: 'chat', body: 'psa' }), contact: { isPSA: () => true } }),
    ], now)
    expect(rows.map((r) => [r.chatId, r.kind, r.lastMessage])).toEqual([
      ['9@c.us', 'text', 'real question'],
      ['11@c.us', 'pending', ''],
      ['12@lid', 'text', 'hello'],
    ])
  })

  it('prefers the loaded message list over the preview and respects the limit', () => {
    const fromList = chat('7@c.us', { id: { fromMe: false }, t: now - 10, type: 'chat', body: 'preview' }, {
      msgs: { last: () => ({ id: { fromMe: true }, t: now - 5, type: 'chat', body: 'my reply' }) },
    })
    expect(summarizeWaitingChats([fromList], now)).toEqual([])
    const many = Array.from({ length: 5 }, (_, i) => chat(`${i}@c.us`, { id: { fromMe: false }, t: now - i, type: 'chat', body: 'hi' }))
    expect(summarizeWaitingChats(many, now, 3).map((r) => r.chatId)).toEqual(['4@c.us', '3@c.us', '2@c.us'])
  })
})
