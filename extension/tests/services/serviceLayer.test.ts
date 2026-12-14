import { describe, it, expect } from 'vitest'

// ============================================================================
// callLogService - normalizeTimestamp and mapRawCallLog
// Pure logic replicated from src/services/callLogService.ts (private functions)
// ============================================================================

describe('callLogService - normalizeTimestamp', () => {
  const normalizeTimestamp = (value?: number | string | null): Date => {
    if (value === null || value === undefined) return new Date()
    const num = Number(value)
    if (Number.isNaN(num)) return new Date()
    const ms = num < 1e12 ? num * 1000 : num
    return new Date(ms)
  }

  it('returns current date for null', () => {
    const before = Date.now()
    const result = normalizeTimestamp(null)
    const after = Date.now()
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('returns current date for undefined', () => {
    const before = Date.now()
    const result = normalizeTimestamp(undefined)
    const after = Date.now()
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('returns current date for NaN string', () => {
    const before = Date.now()
    const result = normalizeTimestamp('not-a-number')
    const after = Date.now()
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('returns current date for NaN value', () => {
    const before = Date.now()
    const result = normalizeTimestamp(NaN)
    const after = Date.now()
    expect(result.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.getTime()).toBeLessThanOrEqual(after)
  })

  it('treats numbers below 1e12 as seconds (multiplies by 1000)', () => {
    const unixSeconds = 1_700_000_000 // ~2023-11-14
    const result = normalizeTimestamp(unixSeconds)
    expect(result.getTime()).toBe(unixSeconds * 1000)
  })

  it('treats numbers at threshold boundary (just below 1e12) as seconds', () => {
    const value = 999_999_999_999 // just below 1e12
    const result = normalizeTimestamp(value)
    expect(result.getTime()).toBe(value * 1000)
  })

  it('treats numbers at 1e12 as milliseconds (no multiplication)', () => {
    const value = 1e12
    const result = normalizeTimestamp(value)
    expect(result.getTime()).toBe(value)
  })

  it('treats numbers above 1e12 as milliseconds', () => {
    const value = 1_700_000_000_000 // milliseconds, ~2023-11-14
    const result = normalizeTimestamp(value)
    expect(result.getTime()).toBe(value)
  })

  it('handles string input that is a valid number (seconds)', () => {
    const result = normalizeTimestamp('1700000000')
    expect(result.getTime()).toBe(1_700_000_000 * 1000)
  })

  it('handles string input that is a valid number (milliseconds)', () => {
    const result = normalizeTimestamp('1700000000000')
    expect(result.getTime()).toBe(1_700_000_000_000)
  })

  it('handles zero value as seconds (treated as epoch 0)', () => {
    const result = normalizeTimestamp(0)
    expect(result.getTime()).toBe(0)
  })

  it('handles negative number (treated as seconds before epoch)', () => {
    const result = normalizeTimestamp(-1)
    expect(result.getTime()).toBe(-1000)
  })
})

describe('callLogService - mapRawCallLog', () => {
  const normalizeTimestamp = (value?: number | string | null): Date => {
    if (value === null || value === undefined) return new Date()
    const num = Number(value)
    if (Number.isNaN(num)) return new Date()
    const ms = num < 1e12 ? num * 1000 : num
    return new Date(ms)
  }

  const mapRawCallLog = (raw: any): any | null => {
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

  it('returns null for null input', () => {
    expect(mapRawCallLog(null)).toBeNull()
  })

  it('returns null for undefined input', () => {
    expect(mapRawCallLog(undefined)).toBeNull()
  })

  it('returns null for falsy value (0)', () => {
    expect(mapRawCallLog(0)).toBeNull()
  })

  it('returns null for empty object with no id', () => {
    expect(mapRawCallLog({})).toBeNull()
  })

  it('maps when raw.id is object without _serialized (id is truthy)', () => {
    const result = mapRawCallLog({ id: {} })
    expect(result).not.toBeNull()
    expect(result.id).toEqual({})
  })

  it('maps raw call log with _serialized id', () => {
    const raw = {
      id: { _serialized: 'call_123', remote: '12345@c.us', fromMe: true },
      from: '12345@c.us',
      to: '67890@c.us',
      type: 'voice',
      t: 1_700_000_000,
      isVideoCall: false,
      callDuration: 120,
    }
    const result = mapRawCallLog(raw)

    expect(result).not.toBeNull()
    expect(result.id).toBe('call_123')
    expect(result.remote).toBe('12345@c.us')
    expect(result.from).toBe('12345@c.us')
    expect(result.to).toBe('67890@c.us')
    expect(result.fromMe).toBe(true)
    expect(result.type).toBe('voice')
    expect(result.isVideoCall).toBe(false)
    expect(result.callDuration).toBe(120)
    expect(result.version).toBe(1)
  })

  it('maps raw call log with plain string id (no _serialized)', () => {
    const raw = {
      id: 'call_456',
      from: '111@c.us',
      to: '222@c.us',
      type: 'video',
      timestamp: 1_700_000_000_000,
      isVideoCall: true,
      callDuration: 300,
      callOutcome: 'completed',
      callCreator: '111@c.us',
      callParticipants: [{ participant: '222@c.us', outcome: 0 }],
      viewMode: 'visible',
      messageRangeIndex: '0',
      rowId: 1,
      isMdHistoryMsg: false,
      isCallLink: false,
      star: false,
      ephemeralDuration: 0,
      version: 2,
    }
    const result = mapRawCallLog(raw)

    expect(result).not.toBeNull()
    expect(result.id).toBe('call_456')
    expect(result.type).toBe('video')
    expect(result.isVideoCall).toBe(true)
    expect(result.callDuration).toBe(300)
    expect(result.callOutcome).toBe('completed')
    expect(result.callCreator).toBe('111@c.us')
    expect(result.callParticipants).toEqual([{ participant: '222@c.us', outcome: 0 }])
    expect(result.viewMode).toBe('visible')
    expect(result.messageRangeIndex).toBe('0')
    expect(result.rowId).toBe(1)
    expect(result.isMdHistoryMsg).toBe(false)
    expect(result.isCallLink).toBe(false)
    expect(result.star).toBe(false)
    expect(result.ephemeralDuration).toBe(0)
    expect(result.version).toBe(2)
  })

  it('prefers _serialized over plain id when both exist', () => {
    const raw = {
      id: { _serialized: 'serialized_id', remote: '999@c.us' },
    }
    const result = mapRawCallLog(raw)
    expect(result.id).toBe('serialized_id')
  })

  it('falls back to plain id when _serialized is absent', () => {
    const raw = { id: 'plain_id' }
    const result = mapRawCallLog(raw)
    expect(result.id).toBe('plain_id')
  })

  it('defaults remote to empty string when no id.remote and no raw.remote', () => {
    const raw = { id: 'call_1' }
    const result = mapRawCallLog(raw)
    expect(result.remote).toBe('')
  })

  it('uses raw.remote when id.remote is absent', () => {
    const raw = { id: 'call_1', remote: '555@c.us' }
    const result = mapRawCallLog(raw)
    expect(result.remote).toBe('555@c.us')
  })

  it('prefers id.remote over raw.remote', () => {
    const raw = { id: { _serialized: 'call_1', remote: 'id_remote@c.us' }, remote: 'raw_remote@c.us' }
    const result = mapRawCallLog(raw)
    expect(result.remote).toBe('id_remote@c.us')
  })

  it('coerces fromMe from id.fromMe', () => {
    const raw = { id: { _serialized: 'c1', fromMe: 1 } }
    const result = mapRawCallLog(raw)
    expect(result.fromMe).toBe(true)
  })

  it('coerces fromMe from raw.fromMe when id.fromMe is absent', () => {
    const raw = { id: 'c1', fromMe: 'yes' }
    const result = mapRawCallLog(raw)
    expect(result.fromMe).toBe(true)
  })

  it('defaults fromMe to false when neither id.fromMe nor raw.fromMe exist', () => {
    const raw = { id: 'c1' }
    const result = mapRawCallLog(raw)
    expect(result.fromMe).toBe(false)
  })

  it('prefers raw.t over raw.timestamp for timestamp', () => {
    const raw = { id: 'c1', t: 1_700_000_000, timestamp: 1_800_000_000 }
    const result = mapRawCallLog(raw)
    expect(result.timestamp.getTime()).toBe(1_700_000_000 * 1000)
  })

  it('uses raw.timestamp when raw.t is absent', () => {
    const raw = { id: 'c1', timestamp: 1_700_000_000 }
    const result = mapRawCallLog(raw)
    expect(result.timestamp.getTime()).toBe(1_700_000_000 * 1000)
  })

  it('defaults version to 1 when raw.version is absent', () => {
    const raw = { id: 'c1' }
    const result = mapRawCallLog(raw)
    expect(result.version).toBe(1)
  })

  it('defaults version to 1 when raw.version is 0', () => {
    const raw = { id: 'c1', version: 0 }
    const result = mapRawCallLog(raw)
    expect(result.version).toBe(1)
  })

  it('preserves explicit version when greater than 0', () => {
    const raw = { id: 'c1', version: 5 }
    const result = mapRawCallLog(raw)
    expect(result.version).toBe(5)
  })

  it('preserves undefined optional fields', () => {
    const raw = { id: 'c1' }
    const result = mapRawCallLog(raw)
    expect(result.callOutcome).toBeUndefined()
    expect(result.isVideoCall).toBeUndefined()
    expect(result.callDuration).toBeUndefined()
    expect(result.callCreator).toBeUndefined()
    expect(result.callParticipants).toBeUndefined()
  })
})

// ============================================================================
// languageConfig - getLanguageName
// Pure logic replicated from src/config/languageConfig.js
// ============================================================================

describe('languageConfig - getLanguageName', () => {
  const LANGUAGES = [
    { code: 'en', name: 'English', nativeName: 'English' },
    { code: 'zh', name: 'Chinese', nativeName: '中文' },
    { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu' },
    { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
    { code: 'es', name: 'Spanish', nativeName: 'Español' },
    { code: 'fr', name: 'French', nativeName: 'Français' },
    { code: 'de', name: 'German', nativeName: 'Deutsch' },
    { code: 'ja', name: 'Japanese', nativeName: '日本語' },
    { code: 'ko', name: 'Korean', nativeName: '한국어' },
    { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
    { code: 'ru', name: 'Russian', nativeName: 'Русский' },
    { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
    { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
    { code: 'th', name: 'Thai', nativeName: 'ไทย' },
    { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
    { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
    { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
    { code: 'it', name: 'Italian', nativeName: 'Italiano' },
    { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
    { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  ]

  const getLanguageName = (code: string): string => {
    const language = LANGUAGES.find(lang => lang.code === code)
    return language ? language.nativeName : code
  }

  it('returns "English" for code "en"', () => {
    expect(getLanguageName('en')).toBe('English')
  })

  it('returns native name for code "zh"', () => {
    expect(getLanguageName('zh')).toBe('中文')
  })

  it('returns native name for code "ja"', () => {
    expect(getLanguageName('ja')).toBe('日本語')
  })

  it('returns native name for code "ko"', () => {
    expect(getLanguageName('ko')).toBe('한국어')
  })

  it('returns native name for code "es"', () => {
    expect(getLanguageName('es')).toBe('Español')
  })

  it('returns native name for code "fr"', () => {
    expect(getLanguageName('fr')).toBe('Français')
  })

  it('returns native name for code "de"', () => {
    expect(getLanguageName('de')).toBe('Deutsch')
  })

  it('returns native name for code "pt"', () => {
    expect(getLanguageName('pt')).toBe('Português')
  })

  it('returns native name for code "ru"', () => {
    expect(getLanguageName('ru')).toBe('Русский')
  })

  it('returns native name for code "ar"', () => {
    expect(getLanguageName('ar')).toBe('العربية')
  })

  it('returns native name for code "hi"', () => {
    expect(getLanguageName('hi')).toBe('हिन्दी')
  })

  it('returns code as-is for unknown code "xx"', () => {
    expect(getLanguageName('xx')).toBe('xx')
  })

  it('returns code as-is for unknown code "unknown"', () => {
    expect(getLanguageName('unknown')).toBe('unknown')
  })

  it('returns code as-is for empty string', () => {
    expect(getLanguageName('')).toBe('')
  })

  it('returns code as-is for code that looks like a locale tag', () => {
    expect(getLanguageName('zh-CN')).toBe('zh-CN')
  })

  it('handles multi-character codes from the list', () => {
    expect(getLanguageName('id')).toBe('Bahasa Indonesia')
    expect(getLanguageName('tr')).toBe('Türkçe')
    expect(getLanguageName('vi')).toBe('Tiếng Việt')
  })
})

// ============================================================================
// workflowHelpers - parseActionData
// Pure logic replicated from src/pages/Workflows/utils/workflowHelpers.js
// ============================================================================

describe('workflowHelpers - parseActionData', () => {
  const parseActionData = (action: any): Record<string, any> => {
    if (!action) return {}
    if (typeof action === 'string') {
      try {
        return JSON.parse(action)
      } catch {
        return {}
      }
    }
    if (typeof action === 'object' && action !== null) {
      return action
    }
    return {}
  }

  it('returns empty object for null', () => {
    expect(parseActionData(null)).toEqual({})
  })

  it('returns empty object for undefined', () => {
    expect(parseActionData(undefined)).toEqual({})
  })

  it('returns empty object for false', () => {
    expect(parseActionData(false)).toEqual({})
  })

  it('returns empty object for 0', () => {
    expect(parseActionData(0)).toEqual({})
  })

  it('returns empty object for empty string', () => {
    expect(parseActionData('')).toEqual({})
  })

  it('parses valid JSON string', () => {
    const result = parseActionData('{"webhookUrl":"https://example.com","method":"POST"}')
    expect(result).toEqual({ webhookUrl: 'https://example.com', method: 'POST' })
  })

  it('returns empty object for invalid JSON string', () => {
    expect(parseActionData('not-json')).toEqual({})
  })

  it('returns empty object for malformed JSON string', () => {
    expect(parseActionData('{broken json}')).toEqual({})
  })

  it('parses JSON array string into an array object', () => {
    const result = parseActionData('[1, 2, 3]')
    expect(result).toEqual([1, 2, 3])
  })

  it('parses JSON string with nested object', () => {
    const input = '{"schedule":{"enabled":true,"intervalMinutes":30}}'
    const result = parseActionData(input)
    expect(result).toEqual({ schedule: { enabled: true, intervalMinutes: 30 } })
  })

  it('returns object as-is for plain object input', () => {
    const obj = { webhookUrl: 'https://example.com', method: 'POST' }
    expect(parseActionData(obj)).toBe(obj)
  })

  it('returns array as-is for array input (arrays are objects)', () => {
    const arr = [1, 2, 3]
    expect(parseActionData(arr)).toBe(arr)
  })

  it('returns empty object for number input', () => {
    expect(parseActionData(42)).toEqual({})
  })

  it('returns empty object for boolean true input', () => {
    expect(parseActionData(true)).toEqual({})
  })

  it('returns empty object for NaN input', () => {
    expect(parseActionData(NaN)).toEqual({})
  })

  it('preserves null values inside parsed JSON object', () => {
    const result = parseActionData('{"key":null}')
    expect(result).toEqual({ key: null })
  })
})

// ============================================================================
// messageStatsService - formatDateKey and groupMessagesByDate
// Pure logic replicated from src/services/messageStatsService.ts
// ============================================================================

describe('messageStatsService - formatDateKey', () => {
  const formatDateKey = (date: Date): string => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  it('formats a normal date correctly', () => {
    const date = new Date(2025, 5, 15) // June 15, 2025
    expect(formatDateKey(date)).toBe('2025-06-15')
  })

  it('formats January 1 correctly', () => {
    const date = new Date(2025, 0, 1) // January 1, 2025
    expect(formatDateKey(date)).toBe('2025-01-01')
  })

  it('formats December 31 correctly', () => {
    const date = new Date(2025, 11, 31) // December 31, 2025
    expect(formatDateKey(date)).toBe('2025-12-31')
  })

  it('formats a leap year date (Feb 29, 2024) correctly', () => {
    const date = new Date(2024, 1, 29) // February 29, 2024
    expect(formatDateKey(date)).toBe('2024-02-29')
  })

  it('formats a non-leap year February 28 correctly', () => {
    const date = new Date(2025, 1, 28) // February 28, 2025
    expect(formatDateKey(date)).toBe('2025-02-28')
  })

  it('pads single-digit month', () => {
    const date = new Date(2025, 2, 5) // March 5, 2025
    expect(formatDateKey(date)).toBe('2025-03-05')
  })

  it('pads single-digit day', () => {
    const date = new Date(2025, 9, 1) // October 1, 2025
    expect(formatDateKey(date)).toBe('2025-10-01')
  })

  it('handles year boundary - New Year', () => {
    const date = new Date(2026, 0, 1) // January 1, 2026
    expect(formatDateKey(date)).toBe('2026-01-01')
  })

  it('handles epoch date', () => {
    const date = new Date(0) // January 1, 1970 UTC
    // Use UTC methods to avoid timezone issues
    const year = date.getUTCFullYear()
    const month = String(date.getUTCMonth() + 1).padStart(2, '0')
    const day = String(date.getUTCDate()).padStart(2, '0')
    const utcKey = `${year}-${month}-${day}`
    // Just verify the function runs without error on epoch
    expect(typeof formatDateKey(date)).toBe('string')
    expect(formatDateKey(date)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('always produces YYYY-MM-DD format', () => {
    const date = new Date(2025, 6, 9) // July 9, 2025
    const key = formatDateKey(date)
    expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(key).toBe('2025-07-09')
  })

  it('handles far future date', () => {
    const date = new Date(2099, 11, 31)
    expect(formatDateKey(date)).toBe('2099-12-31')
  })

  it('handles date at midnight boundary', () => {
    // Constructing a date at exactly midnight to ensure no off-by-one
    const date = new Date(2025, 3, 10, 0, 0, 0, 0) // April 10, 2025 at midnight
    expect(formatDateKey(date)).toBe('2025-04-10')
  })

  it('handles date at end of day', () => {
    const date = new Date(2025, 3, 10, 23, 59, 59, 999) // April 10, 2025 at end of day
    expect(formatDateKey(date)).toBe('2025-04-10')
  })
})

describe('messageStatsService - groupMessagesByDate', () => {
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

      const date = new Date(message.timestamp * 1000) // Convert to date
      const dateKey = formatDateKey(date)

      if (!grouped[dateKey]) {
        grouped[dateKey] = []
      }

      grouped[dateKey].push(message)
    }

    return grouped
  }

  it('returns empty object for empty array', () => {
    expect(groupMessagesByDate([])).toEqual({})
  })

  it('groups messages by date', () => {
    // 2025-01-15 at 10:00 UTC = 1736935200
    // 2025-01-15 at 14:00 UTC = 1736949600
    // 2025-01-16 at 09:00 UTC = 1737018000
    const messages = [
      { id: '1', timestamp: 1736935200 },
      { id: '2', timestamp: 1736949600 },
      { id: '3', timestamp: 1737018000 },
    ]
    const grouped = groupMessagesByDate(messages)

    const keys = Object.keys(grouped)
    expect(keys).toHaveLength(2)
    // The actual date keys depend on timezone, just verify grouping occurred
    expect(keys[0]).not.toBe(keys[1])
    // Both messages from the same day should be grouped together
    const firstGroupKey = keys.find(k => grouped[k].length === 2)!
    expect(grouped[firstGroupKey]).toHaveLength(2)
  })

  it('skips messages without timestamp', () => {
    const messages = [
      { id: '1', timestamp: 1736935200 },
      { id: '2' }, // no timestamp
      { id: '3', timestamp: undefined },
      { id: '4', timestamp: null },
      { id: '5', timestamp: 0 }, // falsy, skipped
    ]
    const grouped = groupMessagesByDate(messages)

    const allMessages = Object.values(grouped).flat()
    expect(allMessages).toHaveLength(1)
    expect(allMessages[0].id).toBe('1')
  })

  it('puts all messages from same day into one group', () => {
    // All messages on the same day (2025-03-15) at different hours
    const baseTimestamp = new Date(2025, 2, 15, 0, 0, 0).getTime() / 1000
    const messages = [
      { id: '1', timestamp: baseTimestamp },          // midnight
      { id: '2', timestamp: baseTimestamp + 3600 },    // 1:00
      { id: '3', timestamp: baseTimestamp + 7200 },    // 2:00
      { id: '4', timestamp: baseTimestamp + 82800 },   // 23:00
    ]
    const grouped = groupMessagesByDate(messages)

    const keys = Object.keys(grouped)
    expect(keys).toHaveLength(1)
    expect(grouped[keys[0]]).toHaveLength(4)
  })

  it('separates messages across different days', () => {
    // Day 1: 2025-03-15, Day 2: 2025-03-16
    const day1 = new Date(2025, 2, 15, 12, 0, 0).getTime() / 1000
    const day2 = new Date(2025, 2, 16, 12, 0, 0).getTime() / 1000
    const day3 = new Date(2025, 2, 17, 12, 0, 0).getTime() / 1000
    const messages = [
      { id: '1', timestamp: day1 },
      { id: '2', timestamp: day1 + 3600 },
      { id: '3', timestamp: day2 },
      { id: '4', timestamp: day2 + 3600 },
      { id: '5', timestamp: day3 },
    ]
    const grouped = groupMessagesByDate(messages)

    expect(Object.keys(grouped)).toHaveLength(3)
    const groupSizes = Object.values(grouped).map(g => g.length)
    expect(groupSizes).toContain(2)
    expect(groupSizes).toContain(2)
    expect(groupSizes).toContain(1)
  })

  it('handles single message', () => {
    const messages = [
      { id: '1', timestamp: new Date(2025, 5, 15).getTime() / 1000 },
    ]
    const grouped = groupMessagesByDate(messages)

    expect(Object.keys(grouped)).toHaveLength(1)
    const key = Object.keys(grouped)[0]
    expect(grouped[key]).toHaveLength(1)
    expect(grouped[key][0].id).toBe('1')
  })

  it('handles messages spanning month boundary', () => {
    const jan31 = new Date(2025, 0, 31, 22, 0, 0).getTime() / 1000
    const feb1 = new Date(2025, 1, 1, 2, 0, 0).getTime() / 1000
    const messages = [
      { id: '1', timestamp: jan31 },
      { id: '2', timestamp: feb1 },
    ]
    const grouped = groupMessagesByDate(messages)

    expect(Object.keys(grouped)).toHaveLength(2)
  })

  it('handles messages spanning year boundary', () => {
    const dec31 = new Date(2025, 11, 31, 22, 0, 0).getTime() / 1000
    const jan1 = new Date(2026, 0, 1, 2, 0, 0).getTime() / 1000
    const messages = [
      { id: '1', timestamp: dec31 },
      { id: '2', timestamp: jan1 },
    ]
    const grouped = groupMessagesByDate(messages)

    expect(Object.keys(grouped)).toHaveLength(2)
  })

  it('produces correctly formatted date keys', () => {
    const ts = new Date(2025, 5, 15, 12, 0, 0).getTime() / 1000
    const messages = [{ id: '1', timestamp: ts }]
    const grouped = groupMessagesByDate(messages)

    const key = Object.keys(grouped)[0]
    expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(key).toBe('2025-06-15')
  })

  it('preserves message objects with all their properties', () => {
    const messages = [
      {
        id: 'msg_1',
        timestamp: 1736935200,
        body: 'Hello',
        fromMe: true,
        type: 'chat',
        from: '12345@c.us',
      },
    ]
    const grouped = groupMessagesByDate(messages)

    const key = Object.keys(grouped)[0]
    expect(grouped[key][0]).toEqual(messages[0])
  })
})
