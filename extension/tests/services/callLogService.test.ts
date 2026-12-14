import { describe, it, expect } from 'vitest'

function normalizeTimestamp(value?: number | string | null): Date {
  if (value === null || value === undefined) return new Date()
  const num = Number(value)
  if (Number.isNaN(num)) return new Date()
  const ms = num < 1e12 ? num * 1000 : num
  return new Date(ms)
}

function mapRawCallLog(raw: any) {
  if (!raw) return null
  const id = raw?.id?._serialized || raw.id
  if (!id) return null

  return {
    id,
    remote: raw?.id?.remote || raw.remote || '',
    from: raw.from,
    to: raw.to,
    fromMe: !!(raw?.id?.fromMe ?? raw.fromMe),
    type: raw.type,
    timestamp: normalizeTimestamp(raw.t || raw.timestamp),
    callOutcome: raw.callOutcome,
    isVideoCall: raw.isVideoCall,
    callDuration: raw.callDuration,
    callCreator: raw.callCreator,
    callParticipants: raw.callParticipants,
    viewMode: raw.viewMode,
    messageRangeIndex: raw.messageRangeIndex,
    rowId: raw.rowId,
    isMdHistoryMsg: raw.isMdHistoryMsg,
    isCallLink: raw.isCallLink,
    star: raw.star,
    ephemeralDuration: raw.ephemeralDuration,
    version: raw.version || 1,
  }
}

describe('normalizeTimestamp', () => {
  it('returns current date for null', () => {
    const result = normalizeTimestamp(null)
    expect(result).toBeInstanceOf(Date)
  })

  it('returns current date for undefined', () => {
    const result = normalizeTimestamp(undefined)
    expect(result).toBeInstanceOf(Date)
  })

  it('converts seconds timestamp to Date', () => {
    const result = normalizeTimestamp(1700000000)
    expect(result.getTime()).toBe(1700000000 * 1000)
  })

  it('converts milliseconds timestamp directly', () => {
    const ms = 1700000000000
    const result = normalizeTimestamp(ms)
    expect(result.getTime()).toBe(ms)
  })

  it('converts string number', () => {
    const result = normalizeTimestamp('1700000000')
    expect(result.getTime()).toBe(1700000000 * 1000)
  })

  it('returns current date for NaN string', () => {
    const result = normalizeTimestamp('not-a-number')
    expect(result).toBeInstanceOf(Date)
  })

  it('handles zero', () => {
    const result = normalizeTimestamp(0)
    expect(result.getTime()).toBe(0)
  })

  it('treats values below 1e12 as seconds', () => {
    const result = normalizeTimestamp(999999999999)
    expect(result.getTime()).toBe(999999999999 * 1000)
  })

  it('treats values at 1e12 as milliseconds', () => {
    const result = normalizeTimestamp(1000000000000)
    expect(result.getTime()).toBe(1000000000000)
  })
})

describe('mapRawCallLog', () => {
  it('returns null for null input', () => {
    expect(mapRawCallLog(null)).toBeNull()
  })

  it('returns null for undefined input', () => {
    expect(mapRawCallLog(undefined)).toBeNull()
  })

  it('returns null for empty object with no id', () => {
    expect(mapRawCallLog({})).toBeNull()
  })

  it('maps raw call log with serialized id', () => {
    const raw = {
      id: { _serialized: 'call_123@c.us', remote: '123@c.us', fromMe: false },
      from: 'me',
      to: '123@c.us',
      type: 'audio',
      t: 1700000000,
      callDuration: 120,
      isVideoCall: false,
    }
    const result = mapRawCallLog(raw)!
    expect(result.id).toBe('call_123@c.us')
    expect(result.remote).toBe('123@c.us')
    expect(result.fromMe).toBe(false)
    expect(result.type).toBe('audio')
    expect(result.callDuration).toBe(120)
    expect(result.isVideoCall).toBe(false)
  })

  it('maps raw call log with string id', () => {
    const raw = {
      id: 'call_456@c.us',
      from: 'me',
      to: '456@c.us',
      type: 'video',
      timestamp: 1700000000000,
    }
    const result = mapRawCallLog(raw)!
    expect(result.id).toBe('call_456@c.us')
    expect(result.type).toBe('video')
  })

  it('defaults version to 1', () => {
    const raw = { id: 'call_1', type: 'audio' }
    expect(mapRawCallLog(raw)!.version).toBe(1)
  })

  it('preserves explicit version', () => {
    const raw = { id: 'call_1', type: 'audio', version: 3 }
    expect(mapRawCallLog(raw)!.version).toBe(3)
  })

  it('extracts fromMe from top-level', () => {
    const raw = { id: 'call_1', fromMe: true }
    expect(mapRawCallLog(raw)!.fromMe).toBe(true)
  })

  it('defaults fromMe to false', () => {
    const raw = { id: 'call_1' }
    expect(mapRawCallLog(raw)!.fromMe).toBe(false)
  })

  it('maps all optional fields', () => {
    const raw = {
      id: 'call_1',
      callOutcome: 'connected',
      callCreator: '123@c.us',
      callParticipants: ['a', 'b'],
      viewMode: 'group',
      messageRangeIndex: 0,
      rowId: 'row1',
      isMdHistoryMsg: true,
      isCallLink: false,
      star: false,
      ephemeralDuration: 86400,
    }
    const result = mapRawCallLog(raw)!
    expect(result.callOutcome).toBe('connected')
    expect(result.callCreator).toBe('123@c.us')
    expect(result.callParticipants).toEqual(['a', 'b'])
    expect(result.viewMode).toBe('group')
    expect(result.isMdHistoryMsg).toBe(true)
    expect(result.ephemeralDuration).toBe(86400)
  })
})
