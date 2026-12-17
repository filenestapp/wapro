import { describe, it, expect } from 'vitest'

const formatDateKey = (date: Date): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const groupMessagesByDate = (messages: any[]): Record<string, any[]> => {
  const grouped: Record<string, any[]> = {}
  for (const message of messages) {
    if (!message.timestamp) continue
    const date = new Date(message.timestamp * 1000)
    const dateKey = formatDateKey(date)
    if (!grouped[dateKey]) {
      grouped[dateKey] = []
    }
    grouped[dateKey].push(message)
  }
  return grouped
}

const calculateResponseTimes = (messages: any[]): { avgResponseTime: number; slowResponseCount: number } => {
  const responseTimes: number[] = []
  let slowResponseCount = 0
  const ONE_HOUR = 60 * 60 * 1000
  const ONE_DAY = 24 * ONE_HOUR

  let lookingForIn = true
  let currentInMessage: any = null

  for (const message of messages) {
    if (lookingForIn) {
      if (!message.fromMe && message.type === 'chat') {
        currentInMessage = message
        lookingForIn = false
      }
    } else {
      if (message.fromMe && message.type === 'chat') {
        if (currentInMessage) {
          const responseTime = ((message.timestamp || 0) - (currentInMessage.timestamp || 0)) * 1000
          if (responseTime > 0 && responseTime <= ONE_DAY) {
            responseTimes.push(responseTime)
            if (responseTime > ONE_HOUR) {
              slowResponseCount++
            }
          }
        }
        currentInMessage = null
        lookingForIn = true
      }
    }
  }

  const avgResponseTime = responseTimes.length > 0
    ? Math.round(responseTimes.reduce((sum, t) => sum + t, 0) / responseTimes.length)
    : 0

  return { avgResponseTime, slowResponseCount }
}

const countMessageTypes = (messages: any[]): { receivedCount: number; repliedCount: number; replyRate: number } => {
  const receivedCount = messages.filter(msg => !msg.fromMe && msg.type === 'chat').length
  const repliedCount = messages.filter(msg => msg.fromMe && msg.type === 'chat').length
  const replyRate = receivedCount > 0 ? (repliedCount / receivedCount) * 100 : 0
  return { receivedCount, repliedCount, replyRate }
}

describe('formatDateKey', () => {
  it('formats date as YYYY-MM-DD', () => {
    const date = new Date(2025, 0, 15)
    expect(formatDateKey(date)).toBe('2025-01-15')
  })

  it('pads single digit month and day', () => {
    const date = new Date(2024, 2, 5)
    expect(formatDateKey(date)).toBe('2024-03-05')
  })

  it('handles December 31', () => {
    const date = new Date(2024, 11, 31)
    expect(formatDateKey(date)).toBe('2024-12-31')
  })

  it('handles January 1', () => {
    const date = new Date(2025, 0, 1)
    expect(formatDateKey(date)).toBe('2025-01-01')
  })
})

describe('groupMessagesByDate', () => {
  it('groups messages by date', () => {
    const day1 = Math.floor(new Date(2025, 0, 15, 12, 0, 0).getTime() / 1000)
    const day2 = Math.floor(new Date(2025, 0, 16, 12, 0, 0).getTime() / 1000)
    const messages = [
      { timestamp: day1 },
      { timestamp: day1 },
      { timestamp: day2 },
    ]
    const grouped = groupMessagesByDate(messages)
    const keys = Object.keys(grouped)
    expect(keys.length).toBe(2)
  })

  it('skips messages without timestamp', () => {
    const messages = [
      { timestamp: 1700000000 },
      { body: 'no timestamp' },
    ]
    const grouped = groupMessagesByDate(messages)
    const totalMessages = Object.values(grouped).flat().length
    expect(totalMessages).toBe(1)
  })

  it('returns empty object for empty array', () => {
    expect(Object.keys(groupMessagesByDate([]))).toHaveLength(0)
  })

  it('puts all same-day messages in same group', () => {
    const base = Math.floor(new Date(2025, 0, 15, 9, 0, 0).getTime() / 1000)
    const messages = [
      { timestamp: base },
      { timestamp: base + 3600 },
      { timestamp: base + 7200 },
    ]
    const grouped = groupMessagesByDate(messages)
    const keys = Object.keys(grouped)
    expect(keys.length).toBe(1)
    expect(grouped[keys[0]].length).toBe(3)
  })
})

describe('calculateResponseTimes', () => {
  it('returns zero for empty messages', () => {
    const result = calculateResponseTimes([])
    expect(result.avgResponseTime).toBe(0)
    expect(result.slowResponseCount).toBe(0)
  })

  it('calculates response time for single IN-OUT pair', () => {
    const messages = [
      { fromMe: false, type: 'chat', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1700000060 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.avgResponseTime).toBe(60000)
    expect(result.slowResponseCount).toBe(0)
  })

  it('counts slow responses over 1 hour', () => {
    const messages = [
      { fromMe: false, type: 'chat', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1700007200 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.slowResponseCount).toBe(1)
  })

  it('ignores non-chat type messages', () => {
    const messages = [
      { fromMe: false, type: 'image', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1700000060 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.avgResponseTime).toBe(0)
  })

  it('handles multiple IN-OUT pairs', () => {
    const messages = [
      { fromMe: false, type: 'chat', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1700000030 },
      { fromMe: false, type: 'chat', timestamp: 1700000100 },
      { fromMe: true, type: 'chat', timestamp: 1700000130 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.avgResponseTime).toBe(30000)
    expect(result.slowResponseCount).toBe(0)
  })

  it('ignores response times over 24 hours', () => {
    const messages = [
      { fromMe: false, type: 'chat', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1701000000 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.avgResponseTime).toBe(0)
  })

  it('resets after OUT to find next IN', () => {
    const messages = [
      { fromMe: false, type: 'chat', timestamp: 1700000000 },
      { fromMe: true, type: 'chat', timestamp: 1700000030 },
      { fromMe: true, type: 'chat', timestamp: 1700000060 },
      { fromMe: false, type: 'chat', timestamp: 1700000100 },
      { fromMe: true, type: 'chat', timestamp: 1700000130 },
    ]
    const result = calculateResponseTimes(messages)
    expect(result.avgResponseTime).toBe(30000)
  })
})

describe('countMessageTypes', () => {
  it('counts received and replied messages', () => {
    const messages = [
      { fromMe: false, type: 'chat' },
      { fromMe: true, type: 'chat' },
      { fromMe: false, type: 'chat' },
    ]
    const result = countMessageTypes(messages)
    expect(result.receivedCount).toBe(2)
    expect(result.repliedCount).toBe(1)
  })

  it('calculates reply rate', () => {
    const messages = [
      { fromMe: false, type: 'chat' },
      { fromMe: true, type: 'chat' },
    ]
    const result = countMessageTypes(messages)
    expect(result.replyRate).toBe(100)
  })

  it('returns zero rate for no received', () => {
    const messages = [
      { fromMe: true, type: 'chat' },
    ]
    const result = countMessageTypes(messages)
    expect(result.replyRate).toBe(0)
  })

  it('only counts chat type messages', () => {
    const messages = [
      { fromMe: false, type: 'image' },
      { fromMe: true, type: 'chat' },
    ]
    const result = countMessageTypes(messages)
    expect(result.receivedCount).toBe(0)
    expect(result.repliedCount).toBe(1)
  })

  it('handles empty array', () => {
    const result = countMessageTypes([])
    expect(result.receivedCount).toBe(0)
    expect(result.repliedCount).toBe(0)
    expect(result.replyRate).toBe(0)
  })
})
