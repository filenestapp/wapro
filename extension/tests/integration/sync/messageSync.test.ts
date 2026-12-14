import { describe, it, expect } from 'vitest'

// ---- Message sync logic extracted from services ----

const normalizeMessageId = (value: any): string => {
  const rawValue = typeof value === 'string'
    ? value
    : value?._serialized || value?.id?._serialized || value?.id || ''
  const raw = String(rawValue || '').trim()
  if (!raw) return ''
  const withoutTrailing = raw.replace(/_+$/, '')
  const parts = withoutTrailing.split('_')
  if ((parts[0] === 'true' || parts[0] === 'false') && parts.length >= 3) {
    return parts[2]
  }
  return withoutTrailing
}

const normalizeTimestamp = (value?: number | string | null): Date => {
  if (value === null || value === undefined) return new Date()
  const num = Number(value)
  if (Number.isNaN(num)) return new Date()
  const ms = num < 1e12 ? num * 1000 : num
  return new Date(ms)
}

const groupMessagesByDate = (messages: any[]): Record<string, any[]> => {
  const grouped: Record<string, any[]> = {}
  for (const msg of messages) {
    if (!msg.timestamp) continue
    const date = new Date(normalizeTimestamp(msg.timestamp).getTime())
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    if (!grouped[key]) grouped[key] = []
    grouped[key].push(msg)
  }
  return grouped
}

const getIncrementalMessages = (
  allMessages: any[],
  lastSyncedId: string | null
): any[] => {
  if (!lastSyncedId) return allMessages
  const idx = allMessages.findIndex(m => normalizeMessageId(m.id) === normalizeMessageId(lastSyncedId))
  if (idx === -1) return allMessages
  return allMessages.slice(idx + 1)
}

const detectMessageConflicts = (
  localMessages: any[],
  remoteMessages: any[]
): Array<{ id: string; type: 'version' | 'content' }> => {
  const remoteMap = new Map(remoteMessages.map(m => [normalizeMessageId(m.id), m]))
  const conflicts: Array<{ id: string; type: 'version' | 'content' }> = []

  for (const local of localMessages) {
    const localId = normalizeMessageId(local.id)
    const remote = remoteMap.get(localId)
    if (!remote) continue

    if (local.version && remote.version && local.version !== remote.version) {
      conflicts.push({ id: localId, type: 'version' })
    } else if (local.body !== remote.body) {
      conflicts.push({ id: localId, type: 'content' })
    }
  }
  return conflicts
}

// ---- Tests ----

describe('normalizeMessageId (sync context)', () => {
  it('extracts from WPP serialized format', () => {
    expect(normalizeMessageId('true_12345_67890@c.us')).toBe('67890@c.us')
    expect(normalizeMessageId('false_12345_67890@c.us')).toBe('67890@c.us')
  })

  it('extracts from object with _serialized', () => {
    expect(normalizeMessageId({ _serialized: 'true_99_abc123' })).toBe('abc123')
  })

  it('handles nested id._serialized', () => {
    expect(normalizeMessageId({ id: { _serialized: 'msg_456' } })).toBe('msg_456')
  })

  it('preserves simple message IDs', () => {
    expect(normalizeMessageId('3EB0xxxx')).toBe('3EB0xxxx')
  })
})

describe('groupMessagesByDate (sync context)', () => {
  it('groups messages into date buckets', () => {
    const messages = [
      { id: 'm1', timestamp: 1700000000 },
      { id: 'm2', timestamp: 1700000100 },
      { id: 'm3', timestamp: 1700086400 },
    ]
    const grouped = groupMessagesByDate(messages)
    const keys = Object.keys(grouped)
    expect(keys.length).toBe(2)
  })

  it('skips messages without timestamp', () => {
    const messages = [
      { id: 'm1', timestamp: 1700000000 },
      { id: 'm2', body: 'no timestamp' },
    ]
    const grouped = groupMessagesByDate(messages)
    const total = Object.values(grouped).flat().length
    expect(total).toBe(1)
  })

  it('handles empty input', () => {
    expect(Object.keys(groupMessagesByDate([]))).toHaveLength(0)
  })
})

describe('getIncrementalMessages', () => {
  const messages = [
    { id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm4' },
  ]

  it('returns all messages when no last synced ID', () => {
    expect(getIncrementalMessages(messages, null)).toHaveLength(4)
  })

  it('returns messages after last synced ID', () => {
    const result = getIncrementalMessages(messages, 'm2')
    expect(result).toHaveLength(2)
    expect(result[0].id).toBe('m3')
    expect(result[1].id).toBe('m4')
  })

  it('returns empty when last synced is the last message', () => {
    const result = getIncrementalMessages(messages, 'm4')
    expect(result).toHaveLength(0)
  })

  it('returns all when last synced ID not found', () => {
    const result = getIncrementalMessages(messages, 'm99')
    expect(result).toHaveLength(4)
  })

  it('handles messages with object IDs', () => {
    const objMessages = [
      { id: { _serialized: 'm1' } },
      { id: { _serialized: 'm2' } },
      { id: { _serialized: 'm3' } },
    ]
    const result = getIncrementalMessages(objMessages, 'm1')
    expect(result).toHaveLength(2)
  })
})

describe('detectMessageConflicts', () => {
  it('detects version conflicts', () => {
    const local = [{ id: 'm1', body: 'hello', version: 1 }]
    const remote = [{ id: 'm1', body: 'hello', version: 2 }]
    const conflicts = detectMessageConflicts(local, remote)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].type).toBe('version')
  })

  it('detects content conflicts', () => {
    const local = [{ id: 'm1', body: 'hello' }]
    const remote = [{ id: 'm1', body: 'world' }]
    const conflicts = detectMessageConflicts(local, remote)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].type).toBe('content')
  })

  it('returns empty for no conflicts', () => {
    const local = [{ id: 'm1', body: 'hello', version: 1 }]
    const remote = [{ id: 'm1', body: 'hello', version: 1 }]
    expect(detectMessageConflicts(local, remote)).toHaveLength(0)
  })

  it('ignores messages not in remote', () => {
    const local = [{ id: 'm1', body: 'hello' }, { id: 'm2', body: 'world' }]
    const remote = [{ id: 'm1', body: 'hello' }]
    expect(detectMessageConflicts(local, remote)).toHaveLength(0)
  })

  it('handles version conflict taking priority over content', () => {
    const local = [{ id: 'm1', body: 'hello', version: 1 }]
    const remote = [{ id: 'm1', body: 'world', version: 2 }]
    const conflicts = detectMessageConflicts(local, remote)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].type).toBe('version')
  })

  it('handles multiple conflicts', () => {
    const local = [
      { id: 'm1', body: 'a', version: 1 },
      { id: 'm2', body: 'b' },
      { id: 'm3', body: 'c', version: 1 },
    ]
    const remote = [
      { id: 'm1', body: 'a', version: 2 },
      { id: 'm2', body: 'changed' },
      { id: 'm3', body: 'c', version: 1 },
    ]
    const conflicts = detectMessageConflicts(local, remote)
    expect(conflicts).toHaveLength(2)
  })
})
