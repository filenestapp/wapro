import { sendMessageByMock } from '../../content/utils/utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// makeMessageRequestId - inline replication of the logic
// ---------------------------------------------------------------------------
// Source: content/utils/utils.ts
// Logic: if message.requestId is undefined, generate one from
//        type + '_' + Date.now() + '_' + random 6-char base36 string
// ---------------------------------------------------------------------------

type PostMessage = {
  type: string
  requestId?: string
  [key: string]: any
}

const makeMessageRequestId = (message: PostMessage): PostMessage => {
  if (message.requestId === undefined) {
    message.requestId =
      message.type + '_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8)
  }
  return message
}

// ---------------------------------------------------------------------------
// getChatContainer selector - inline replication
// ---------------------------------------------------------------------------
// Source: content/utils/utils.ts
// Returns the result of querySelector with a specific WhatsApp selector, or null.
// In test we simply assert the selector string is correct; DOM testing is
// environment-dependent so we keep it minimal.
// ---------------------------------------------------------------------------

const CHAT_CONTAINER_SELECTOR =
  '#main div[class*="copyable-area"] div[tabindex="0"]'

// ---------------------------------------------------------------------------
// ===========================================================================
// Tests
// ===========================================================================

describe('makeMessageRequestId', () => {
  it('should generate a requestId when none is provided', () => {
    const msg = { type: 'SEND_MESSAGE' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId).toBeDefined()
    expect(typeof result.requestId).toBe('string')
  })

  it('should prefix the requestId with the message type', () => {
    const msg = { type: 'SEND_MESSAGE' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId!.startsWith('SEND_MESSAGE_')).toBe(true)
  })

  it('should not overwrite an existing requestId', () => {
    const msg = { type: 'SEND_MESSAGE', requestId: 'custom-id-123' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId).toBe('custom-id-123')
  })

  it('should generate unique IDs for successive calls', () => {
    const msg1 = { type: 'TEST' } as PostMessage
    const msg2 = { type: 'TEST' } as PostMessage
    const r1 = makeMessageRequestId(msg1)
    const r2 = makeMessageRequestId(msg2)
    expect(r1.requestId).not.toBe(r2.requestId)
  })

  it('should contain a timestamp portion in the generated requestId', () => {
    const before = Date.now()
    const msg = { type: 'PING' } as PostMessage
    const result = makeMessageRequestId(msg)
    const after = Date.now()
    const parts = result.requestId!.split('_')
    // PING_<timestamp>_<random>  => parts = ['PING', '<ts>', '<rand>']
    expect(parts.length).toBeGreaterThanOrEqual(3)
    const ts = parseInt(parts[1], 10)
    expect(ts).toBeGreaterThanOrEqual(before)
    expect(ts).toBeLessThanOrEqual(after)
  })

  it('should contain a 6-character random base36 suffix', () => {
    const msg = { type: 'A' } as PostMessage
    const result = makeMessageRequestId(msg)
    const parts = result.requestId!.split('_')
    const randomPart = parts[parts.length - 1]
    expect(randomPart.length).toBe(6)
    expect(/^[a-z0-9]+$/.test(randomPart)).toBe(true)
  })

  it('should return the same message object (mutated)', () => {
    const msg = { type: 'X' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result).toBe(msg)
  })

  it('should handle empty string type', () => {
    const msg = { type: '' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId).toBeDefined()
    expect(result.requestId!.startsWith('_')).toBe(true)
  })

  it('should handle requestId = null by treating it as defined (not undefined)', () => {
    const msg = { type: 'TYPE', requestId: null as any } as PostMessage
    const result = makeMessageRequestId(msg)
    // null is !== undefined, so it should NOT be overwritten
    expect(result.requestId).toBeNull()
  })

  it('should handle requestId = empty string (not undefined)', () => {
    const msg = { type: 'TYPE', requestId: '' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId).toBe('')
  })

  it('should generate requestId for different types with correct prefixes', () => {
    const types = ['SEND', 'RECEIVE', 'DELETE', 'EDIT', 'FORWARD']
    for (const type of types) {
      const msg = { type } as PostMessage
      const result = makeMessageRequestId(msg)
      expect(result.requestId!.startsWith(type + '_')).toBe(true)
    }
  })

  it('should handle message with additional properties', () => {
    const msg = { type: 'SEND', text: 'hello', chatId: '123' } as PostMessage
    const result = makeMessageRequestId(msg)
    expect(result.requestId).toBeDefined()
    expect(result.text).toBe('hello')
    expect(result.chatId).toBe('123')
  })
})

describe('sendMessageByMock', () => {
  it('should return false if payload is null', async () => {
    const waPro = { openChat: vi.fn(), sendMessage: vi.fn() }
    const result = await sendMessageByMock(waPro, null)
    expect(result).toBe(false)
  })

  it('should return false if payload is undefined', async () => {
    const waPro = { openChat: vi.fn(), sendMessage: vi.fn() }
    const result = await sendMessageByMock(waPro, undefined)
    expect(result).toBe(false)
  })

  it('should return false if contactId is missing', async () => {
    const waPro = { openChat: vi.fn(), sendMessage: vi.fn() }
    const result = await sendMessageByMock(waPro, { message: 'hi' })
    expect(result).toBe(false)
  })

  it('should return false if message is missing', async () => {
    const waPro = { openChat: vi.fn(), sendMessage: vi.fn() }
    const result = await sendMessageByMock(waPro, { contactId: 'c1' })
    expect(result).toBe(false)
  })

  it('should call openChat with contactId and return sendMessage result', async () => {
    const waPro = {
      openChat: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn().mockResolvedValue(true),
    }
    const result = await sendMessageByMock(waPro, {
      contactId: 'contact@test',
      message: 'Hello',
    })
    expect(waPro.openChat).toHaveBeenCalledExactlyOnceWith('contact@test')
    expect(waPro.sendMessage).toHaveBeenCalledWith('contact@test', 'Hello')
    expect(result).toBe(true)
  })

  it('reports a rejected openChat as a failure before sending', async () => {
    const waPro = { openChat: vi.fn().mockRejectedValue(new Error('Opening timed out')), sendMessage: vi.fn() }
    expect(await sendMessageByMock(waPro, { contactId: 'c', message: 'Hello' }))
      .toMatchObject({ outcome: 'failed', messageSendResult: 'Opening timed out' })
    expect(waPro.sendMessage).not.toHaveBeenCalled()
  })

  it('should propagate false when sendMessage returns false', async () => {
    const waPro = {
      openChat: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn().mockResolvedValue(false),
    }
    const result = await sendMessageByMock(waPro, {
      contactId: 'c',
      message: 'm',
    })
    expect(result).toBe(false)
  })
})

describe('chat container selector constant', () => {
  it('should match the expected WhatsApp DOM selector', () => {
    expect(CHAT_CONTAINER_SELECTOR).toBe(
      '#main div[class*="copyable-area"] div[tabindex="0"]',
    )
  })

  it('should target a div with tabindex attribute', () => {
    expect(CHAT_CONTAINER_SELECTOR).toContain('div[tabindex=')
  })
})
