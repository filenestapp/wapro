import { describe, it, expect } from 'vitest'

const formatMessagesForAI = (messages: any[]): string => {
  if (!messages || messages.length === 0) return 'No messages found'
  return messages.map((msg, index) => {
    const timestamp = msg.timestamp ? new Date(msg.timestamp).toLocaleString() : 'Unknown time'
    const sender = msg.fromName
    const content = msg.body
    return `[${index + 1}] ${timestamp} - ${sender}: ${content}`
  }).join('\n\n')
}

const getMessageStats = (messages: any[]) => {
  if (!messages || messages.length === 0) {
    return {
      totalMessages: 0,
      dateRange: { start: null, end: null },
      senders: new Set(),
      mediaCount: 0,
    }
  }

  const timestamps = messages
    .map(msg => msg.timestamp)
    .filter(ts => ts !== undefined)
    .sort()

  const mediaMessages = messages.filter(msg => msg.hasMedia)

  return {
    totalMessages: messages.length,
    dateRange: {
      start: timestamps[0] ? new Date(timestamps[0]) : null,
      end: timestamps[timestamps.length - 1] ? new Date(timestamps[timestamps.length - 1]) : null,
    },
    senders: new Set(messages.map(msg => msg.fromName).filter(Boolean)),
    mediaCount: mediaMessages.length,
  }
}

describe('formatMessagesForAI', () => {
  it('returns placeholder for empty array', () => {
    expect(formatMessagesForAI([])).toBe('No messages found')
  })

  it('returns placeholder for null', () => {
    expect(formatMessagesForAI(null as any)).toBe('No messages found')
  })

  it('formats single message', () => {
    const messages = [{ fromName: 'Alice', body: 'Hello', timestamp: 1700000000000 }]
    const result = formatMessagesForAI(messages)
    expect(result).toContain('[1]')
    expect(result).toContain('Alice')
    expect(result).toContain('Hello')
  })

  it('formats multiple messages with indices', () => {
    const messages = [
      { fromName: 'Alice', body: 'Hi', timestamp: 1700000000000 },
      { fromName: 'Bob', body: 'Hey', timestamp: 1700000001000 },
    ]
    const result = formatMessagesForAI(messages)
    expect(result).toContain('[1]')
    expect(result).toContain('[2]')
    expect(result).toContain('Alice')
    expect(result).toContain('Bob')
  })

  it('handles Unknown time for missing timestamp', () => {
    const messages = [{ fromName: 'Alice', body: 'Hello' }]
    const result = formatMessagesForAI(messages)
    expect(result).toContain('Unknown time')
  })

  it('joins messages with double newline', () => {
    const messages = [
      { fromName: 'A', body: 'x', timestamp: 1700000000000 },
      { fromName: 'B', body: 'y', timestamp: 1700000001000 },
    ]
    const result = formatMessagesForAI(messages)
    expect(result).toContain('\n\n')
  })
})

describe('getMessageStats', () => {
  it('returns zero stats for empty array', () => {
    const stats = getMessageStats([])
    expect(stats.totalMessages).toBe(0)
    expect(stats.mediaCount).toBe(0)
    expect(stats.senders.size).toBe(0)
    expect(stats.dateRange.start).toBeNull()
    expect(stats.dateRange.end).toBeNull()
  })

  it('returns zero stats for null', () => {
    const stats = getMessageStats(null as any)
    expect(stats.totalMessages).toBe(0)
  })

  it('counts total messages', () => {
    const messages = [
      { fromName: 'A', body: 'x', timestamp: 1700000000000 },
      { fromName: 'B', body: 'y', timestamp: 1700000001000 },
      { fromName: 'C', body: 'z', timestamp: 1700000002000 },
    ]
    expect(getMessageStats(messages).totalMessages).toBe(3)
  })

  it('sets date range from sorted timestamps', () => {
    const messages = [
      { fromName: 'A', body: 'x', timestamp: 1700000002000 },
      { fromName: 'B', body: 'y', timestamp: 1700000000000 },
    ]
    const stats = getMessageStats(messages)
    expect(stats.dateRange.start).toEqual(new Date(1700000000000))
    expect(stats.dateRange.end).toEqual(new Date(1700000002000))
  })

  it('counts media messages', () => {
    const messages = [
      { fromName: 'A', body: 'x', timestamp: 1700000000000 },
      { fromName: 'B', body: 'y', timestamp: 1700000001000, hasMedia: true },
      { fromName: 'C', body: 'z', timestamp: 1700000002000, hasMedia: true },
    ]
    expect(getMessageStats(messages).mediaCount).toBe(2)
  })

  it('collects unique senders', () => {
    const messages = [
      { fromName: 'Alice', body: 'x', timestamp: 1700000000000 },
      { fromName: 'Bob', body: 'y', timestamp: 1700000001000 },
      { fromName: 'Alice', body: 'z', timestamp: 1700000002000 },
    ]
    const stats = getMessageStats(messages)
    expect(stats.senders.size).toBe(2)
    expect(stats.senders.has('Alice')).toBe(true)
    expect(stats.senders.has('Bob')).toBe(true)
  })

  it('filters out falsy senders', () => {
    const messages = [
      { fromName: 'Alice', body: 'x', timestamp: 1700000000000 },
      { fromName: '', body: 'y', timestamp: 1700000001000 },
    ]
    const stats = getMessageStats(messages)
    expect(stats.senders.size).toBe(1)
  })

  it('handles messages without timestamp', () => {
    const messages = [
      { fromName: 'A', body: 'x' },
    ]
    const stats = getMessageStats(messages)
    expect(stats.dateRange.start).toBeNull()
    expect(stats.dateRange.end).toBeNull()
  })
})
