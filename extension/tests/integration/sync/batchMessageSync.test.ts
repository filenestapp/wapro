import { describe, it, expect } from 'vitest'

// ---- Batch message sync logic extracted from WAProService.ts + chatListSyncManager.ts ----

const DEFAULT_CHAT_SYNC_MESSAGE_LIMIT = 50
const MAX_CHAT_SYNC_MESSAGE_LIMIT = 200
const CHAT_MESSAGE_SYNC_BATCH_SIZE = 200

const normalizeChatSyncLimit = (limit?: number): number => {
  const parsed = Number(limit)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CHAT_SYNC_MESSAGE_LIMIT
  }
  return Math.min(Math.floor(parsed), MAX_CHAT_SYNC_MESSAGE_LIMIT)
}

const resolveBatchSize = (count: number): number => {
  return count > 0 ? count : CHAT_MESSAGE_SYNC_BATCH_SIZE
}

const buildWPPChatOptions = (
  maxMessagesPerChat: number,
  lastMessageId?: string
): { count: number; direction?: string; id?: string } => {
  if (lastMessageId) {
    return {
      count: maxMessagesPerChat,
      direction: 'after',
      id: lastMessageId,
    }
  }
  return {
    count: maxMessagesPerChat,
  }
}

const shouldSkipChat = (
  chatTimestamp: number,
  syncTimestamp?: number
): boolean => {
  if (!syncTimestamp) return false
  return chatTimestamp < syncTimestamp
}

const resolveSyncMode = (
  contact: { lastSyncedMessageTimestamp?: number; lastSyncedCloudMessageTimestamp?: number },
  cloud: boolean
): 'full' | 'incremental' => {
  const timestamp = cloud
    ? contact.lastSyncedCloudMessageTimestamp
    : contact.lastSyncedMessageTimestamp
  return timestamp ? 'incremental' : 'full'
}

// ---- Tests ----

describe('normalizeChatSyncLimit', () => {
  it('returns default 50 for undefined', () => {
    expect(normalizeChatSyncLimit(undefined)).toBe(50)
  })

  it('returns default 50 for NaN', () => {
    expect(normalizeChatSyncLimit(NaN)).toBe(50)
  })

  it('returns default 50 for zero', () => {
    expect(normalizeChatSyncLimit(0)).toBe(50)
  })

  it('returns default 50 for negative', () => {
    expect(normalizeChatSyncLimit(-1)).toBe(50)
    expect(normalizeChatSyncLimit(-100)).toBe(50)
  })

  it('returns default 50 for Infinity', () => {
    expect(normalizeChatSyncLimit(Infinity)).toBe(50)
    expect(normalizeChatSyncLimit(-Infinity)).toBe(50)
  })

  it('returns exact value within bounds', () => {
    expect(normalizeChatSyncLimit(50)).toBe(50)
    expect(normalizeChatSyncLimit(100)).toBe(100)
    expect(normalizeChatSyncLimit(1)).toBe(1)
  })

  it('clamps to max 200', () => {
    expect(normalizeChatSyncLimit(200)).toBe(200)
    expect(normalizeChatSyncLimit(300)).toBe(200)
    expect(normalizeChatSyncLimit(9999)).toBe(200)
  })

  it('floors decimal values', () => {
    expect(normalizeChatSyncLimit(50.9)).toBe(50)
    expect(normalizeChatSyncLimit(199.9)).toBe(199)
  })

  it('handles string number input', () => {
    expect(normalizeChatSyncLimit(Number('100'))).toBe(100)
    expect(normalizeChatSyncLimit(Number('abc'))).toBe(50)
  })
})

describe('resolveBatchSize', () => {
  it('returns CHAT_MESSAGE_SYNC_BATCH_SIZE for -1 (default param)', () => {
    expect(resolveBatchSize(-1)).toBe(200)
  })

  it('returns CHAT_MESSAGE_SYNC_BATCH_SIZE for 0', () => {
    expect(resolveBatchSize(0)).toBe(200)
  })

  it('returns CHAT_MESSAGE_SYNC_BATCH_SIZE for negative', () => {
    expect(resolveBatchSize(-100)).toBe(200)
  })

  it('returns explicit count when positive', () => {
    expect(resolveBatchSize(50)).toBe(50)
    expect(resolveBatchSize(100)).toBe(100)
    expect(resolveBatchSize(1)).toBe(1)
  })

  it('count=-1 NEVER passed to WPP API directly', () => {
    const batchSize = resolveBatchSize(-1)
    expect(batchSize).toBeGreaterThan(0)
    expect(batchSize).toBe(200)
  })
})

describe('buildWPPChatOptions', () => {
  it('builds count-only options without lastMessageId', () => {
    const opts = buildWPPChatOptions(50)
    expect(opts).toEqual({ count: 50 })
    expect(opts).not.toHaveProperty('direction')
    expect(opts).not.toHaveProperty('id')
  })

  it('builds incremental options with lastMessageId', () => {
    const opts = buildWPPChatOptions(50, 'msg_abc123')
    expect(opts).toEqual({
      count: 50,
      direction: 'after',
      id: 'msg_abc123',
    })
  })

  it('uses normalized limit as count', () => {
    const limit = normalizeChatSyncLimit(undefined) // 50
    const opts = buildWPPChatOptions(limit)
    expect(opts.count).toBe(50)
  })

  it('uses batch size for first sync', () => {
    const batchSize = resolveBatchSize(-1) // 200
    const limit = normalizeChatSyncLimit(batchSize) // 200
    const opts = buildWPPChatOptions(limit)
    expect(opts.count).toBe(200)
  })
})

describe('shouldSkipChat', () => {
  it('does not skip when no sync timestamp', () => {
    expect(shouldSkipChat(1000)).toBe(false)
  })

  it('does not skip when chat is newer than sync time', () => {
    expect(shouldSkipChat(2000, 1000)).toBe(false)
  })

  it('skips when chat is older than sync time', () => {
    expect(shouldSkipChat(500, 1000)).toBe(true)
  })

  it('does not skip when timestamps are equal', () => {
    expect(shouldSkipChat(1000, 1000)).toBe(false)
  })
})

describe('resolveSyncMode', () => {
  it('returns full for contact without sync timestamp', () => {
    expect(resolveSyncMode({}, false)).toBe('full')
  })

  it('returns full for contact with zero timestamp', () => {
    expect(resolveSyncMode({ lastSyncedMessageTimestamp: 0 }, false)).toBe('full')
  })

  it('returns incremental for contact with sync timestamp', () => {
    expect(resolveSyncMode({ lastSyncedMessageTimestamp: 1700000000 }, false)).toBe('incremental')
  })

  it('returns full for cloud mode without cloud timestamp', () => {
    expect(resolveSyncMode({ lastSyncedMessageTimestamp: 1700000000 }, true)).toBe('full')
  })

  it('returns incremental for cloud mode with cloud timestamp', () => {
    expect(resolveSyncMode({ lastSyncedCloudMessageTimestamp: 1700000000 }, true)).toBe('incremental')
  })
})

describe('batch sync flow integration', () => {
  it('count=-1 default param never reaches WPP API', () => {
    // Simulate the full flow: syncContactMessages(count=-1) → resolveBatchSize → normalizeChatSyncLimit → buildWPPChatOptions
    const countParam = -1 // default parameter
    const batchSize = resolveBatchSize(countParam)
    expect(batchSize).toBe(200)

    const normalizedLimit = normalizeChatSyncLimit(batchSize)
    expect(normalizedLimit).toBe(200)

    const opts = buildWPPChatOptions(normalizedLimit)
    expect(opts.count).toBe(200)
    expect(opts.count).toBeGreaterThan(0)
  })

  it('first sync uses full mode with batch size', () => {
    const contact = { lastSyncedMessageTimestamp: 0 }
    const mode = resolveSyncMode(contact, false)
    expect(mode).toBe('full')

    const batchSize = resolveBatchSize(-1)
    expect(batchSize).toBe(CHAT_MESSAGE_SYNC_BATCH_SIZE)
  })

  it('incremental sync uses batch size and after direction', () => {
    const contact = { lastSyncedMessageTimestamp: 1700000000 }
    const mode = resolveSyncMode(contact, false)
    expect(mode).toBe('incremental')

    const batchSize = resolveBatchSize(-1)
    const limit = normalizeChatSyncLimit(batchSize)
    const opts = buildWPPChatOptions(limit, 'last_msg_id_123')
    expect(opts.direction).toBe('after')
    expect(opts.id).toBe('last_msg_id_123')
    expect(opts.count).toBe(200)
  })

  it('maxMessagesPerChat=50 from getAllChatHistoryMessages is normalized', () => {
    const limit = normalizeChatSyncLimit(50)
    expect(limit).toBe(50)

    // Without lastMessageId → count only
    const opts1 = buildWPPChatOptions(limit)
    expect(opts1).toEqual({ count: 50 })

    // With lastMessageId → incremental
    const opts2 = buildWPPChatOptions(limit, 'existing_msg_id')
    expect(opts2).toEqual({ count: 50, direction: 'after', id: 'existing_msg_id' })
  })

  it('explicit count=100 overrides default batch', () => {
    const countParam = 100
    const batchSize = resolveBatchSize(countParam)
    expect(batchSize).toBe(100)

    const limit = normalizeChatSyncLimit(batchSize)
    expect(limit).toBe(100)
  })
})
