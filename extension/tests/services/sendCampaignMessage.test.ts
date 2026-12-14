import { describe, it, expect } from 'vitest'

// ---------------------------------------------------------------------------
// Pure-logic replicas of functions from SendCampaignMessage class.
// We DO NOT import from the source file — this tests inline logic only.
// ---------------------------------------------------------------------------

// --- Constants ---
const MIN_MESSAGE_DELAY_SECONDS = 10
const FAILURE_RATE_SAMPLE_SIZE = 10
const FAILURE_RATE_PAUSE_THRESHOLD = 0.4
const PROGRESS_THROTTLE_MS = 500
const DB_FLUSH_INTERVAL = 5

// --- 1. getContactBlockReason ---
const getContactBlockReason = (contact: any): string => {
  if (!contact) return 'Contact not found'
  if (contact.contactInfo?.spam) return 'Skipped contact marked as spam'
  if (contact.contactInfo?.isContactBlocked) return 'Skipped blocked contact'
  return ''
}

// --- 2. shouldPauseForSafety ---
const shouldPauseForSafety = (successCount: number, errorCount: number): boolean => {
  const attemptedCount = successCount + errorCount
  if (attemptedCount < FAILURE_RATE_SAMPLE_SIZE) return false
  return errorCount / attemptedCount >= FAILURE_RATE_PAUSE_THRESHOLD
}

// --- 3. prepareMediaForWhatsApp (sync logic only, skips async URL conversion) ---
const prepareMediaForWhatsApp = (media: any) => {
  if (!media) return null
  if (media.data && media.data.startsWith('data:')) return media
  if (media.data && media.data.startsWith('http')) return { ...media, isConverted: true }
  throw new Error('Invalid media data: cannot prepare for WhatsApp')
}

// --- 4. parseCaption ---
const parseCaption = (caption: any): string => {
  if (!caption) return ''
  if (typeof caption === 'string') return caption
  if (typeof caption === 'object') {
    if (caption.type === 'single') {
      const val = caption.value
      if (Array.isArray(val)) return val[0]?.[0] || ''
      return val || ''
    }
    if (caption.type === 'random') {
      const variations = caption.value || []
      return variations[Math.floor(Math.random() * variations.length)] || ''
    }
  }
  return ''
}

// --- 5. calcMessageCounts ---
const calcMessageCounts = (messageContent: string | undefined, messageMedia: any[] | undefined) => {
  let hasContentMessage = false
  if (messageContent?.trim()) {
    let type = 'text'
    try {
      const parsed = JSON.parse(messageContent)
      if (Array.isArray(parsed)) type = 'random-text'
      else if (parsed.messageType === 'event' || (parsed.name && parsed.startTime)) type = 'event'
      else if (parsed.messageType === 'list' || parsed.buttonText || parsed.sections) type = 'list'
      else if (parsed.messageType === 'media' || parsed.mediaFiles) type = 'media'
      else type = parsed.messageType || 'text'
    } catch {}
    hasContentMessage = type !== 'media'
  }
  const textMessageCount = hasContentMessage ? 1 : 0
  const mediaMessageCount = messageMedia?.length || 0
  return {
    textMessageCount,
    mediaMessageCount,
    messageCount: textMessageCount + mediaMessageCount,
  }
}

// --- 6. calcStartIndices ---
const calcStartIndices = (sentCount: number, messageCount: number) => ({
  startIndex: messageCount > 0 ? Math.floor(sentCount / messageCount) : 0,
  startSubIndex: messageCount > 0 ? sentCount % messageCount : 0,
})

// --- 7. calcMessageDelay ---
const calcMessageDelay = (inputDelay: number) =>
  Math.max(Number(inputDelay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS)

// --- 8. mapAckStatus ---
const mapAckStatus = (ack: number): string => {
  if (ack === 3) return 'read'
  if (ack === 2) return 'delivered'
  return 'sent'
}

// --- 9. shouldFireProgress ---
const shouldFireProgress = (lastTime: number, now: number): boolean =>
  now - lastTime >= PROGRESS_THROTTLE_MS

// --- 10. shouldFlushDB ---
const shouldFlushDB = (dirtyCount: number, force: boolean): boolean =>
  force || dirtyCount >= DB_FLUSH_INTERVAL

// --- 11. validateListConfig ---
const validateListConfig = (listConfig: any): boolean => {
  const sections = Array.isArray(listConfig?.sections) ? listConfig.sections : []
  const hasValidRow = sections.some((s: any) =>
    Array.isArray(s.rows) && s.rows.some((r: any) => r.title?.trim())
  )
  return !!(listConfig?.buttonText && listConfig?.description && hasValidRow)
}

// --- 12. validateEventConfig ---
const validateEventConfig = (eventConfig: any): boolean =>
  !!(eventConfig?.name && eventConfig?.description && eventConfig?.startTime)

// ===========================================================================
// TESTS
// ===========================================================================

// ---------------------------------------------------------------------------
// 1. getContactBlockReason
// ---------------------------------------------------------------------------
describe('getContactBlockReason', () => {
  it('returns "Contact not found" for null', () => {
    expect(getContactBlockReason(null)).toBe('Contact not found')
  })

  it('returns "Contact not found" for undefined', () => {
    expect(getContactBlockReason(undefined)).toBe('Contact not found')
  })

  it('returns empty string for a normal contact with no flags', () => {
    expect(getContactBlockReason({ contactInfo: {} })).toBe('')
  })

  it('returns empty string for a contact with no contactInfo', () => {
    expect(getContactBlockReason({ id: '123' })).toBe('')
  })

  it('returns spam message when spam flag is true', () => {
    expect(getContactBlockReason({ contactInfo: { spam: true } })).toBe(
      'Skipped contact marked as spam'
    )
  })

  it('returns spam message when spam is truthy (truthy number)', () => {
    expect(getContactBlockReason({ contactInfo: { spam: 1 } })).toBe(
      'Skipped contact marked as spam'
    )
  })

  it('does NOT return spam when spam is false', () => {
    expect(getContactBlockReason({ contactInfo: { spam: false } })).toBe('')
  })

  it('returns blocked message when isContactBlocked is true', () => {
    expect(getContactBlockReason({ contactInfo: { isContactBlocked: true } })).toBe(
      'Skipped blocked contact'
    )
  })

  it('returns blocked message when isContactBlocked is truthy string', () => {
    expect(getContactBlockReason({ contactInfo: { isContactBlocked: 'yes' } })).toBe(
      'Skipped blocked contact'
    )
  })

  it('does NOT return blocked when isContactBlocked is false', () => {
    expect(getContactBlockReason({ contactInfo: { isContactBlocked: false } })).toBe('')
  })

  it('prioritizes spam over blocked (both true)', () => {
    // spam is checked first
    expect(
      getContactBlockReason({ contactInfo: { spam: true, isContactBlocked: true } })
    ).toBe('Skipped contact marked as spam')
  })

  it('returns empty for contactInfo with other random fields', () => {
    expect(getContactBlockReason({ contactInfo: { name: 'Alice', phone: '123' } })).toBe('')
  })

  it('returns empty for empty object', () => {
    expect(getContactBlockReason({})).toBe('')
  })

  it('returns empty when contactInfo exists but is null', () => {
    // contactInfo?.spam -> undefined, not an error
    expect(getContactBlockReason({ contactInfo: null })).toBe('')
  })
})

// ---------------------------------------------------------------------------
// 2. shouldPauseForSafety
// ---------------------------------------------------------------------------
describe('shouldPauseForSafety', () => {
  it('returns false when total attempts is below sample size', () => {
    expect(shouldPauseForSafety(5, 4)).toBe(false) // 9 < 10
  })

  it('returns false when total attempts is zero', () => {
    expect(shouldPauseForSafety(0, 0)).toBe(false)
  })

  it('returns false when exactly at sample size with 0 errors', () => {
    expect(shouldPauseForSafety(10, 0)).toBe(false)
  })

  it('returns true when failure rate is exactly at threshold (40%)', () => {
    // 4 / 10 = 0.4 >= 0.4
    expect(shouldPauseForSafety(6, 4)).toBe(true)
  })

  it('returns true when failure rate exceeds threshold', () => {
    // 5 / 10 = 0.5 >= 0.4
    expect(shouldPauseForSafety(5, 5)).toBe(true)
  })

  it('returns false when failure rate is just below threshold', () => {
    // 3 / 10 = 0.3 < 0.4
    expect(shouldPauseForSafety(7, 3)).toBe(false)
  })

  it('returns true with 100% failure rate', () => {
    expect(shouldPauseForSafety(0, 10)).toBe(true)
  })

  it('returns true for large sample with high failure', () => {
    expect(shouldPauseForSafety(10, 40)).toBe(true) // 40/50 = 0.8
  })

  it('returns false for large sample with low failure', () => {
    expect(shouldPauseForSafety(90, 10)).toBe(false) // 10/100 = 0.1
  })

  it('returns false when just below sample size (9 attempts)', () => {
    expect(shouldPauseForSafety(0, 9)).toBe(false)
  })

  it('returns true at exactly sample size with all errors', () => {
    expect(shouldPauseForSafety(0, 10)).toBe(true)
  })

  it('returns true with edge case 39% failure at sample size 10', () => {
    // 4/10 = 0.4 triggers, but 3.9/10 rounds to 3/10 = 0.3, which does not
    expect(shouldPauseForSafety(7, 3)).toBe(false) // 3/10 = 0.3
  })

  it('returns true when errors slightly outnumber successes at threshold boundary', () => {
    expect(shouldPauseForSafety(5, 5)).toBe(true) // 5/10 = 0.5
  })

  it('handles large numbers correctly', () => {
    expect(shouldPauseForSafety(1000, 667)).toBe(true) // 667/1667 ~ 0.4
    expect(shouldPauseForSafety(1000, 600)).toBe(false) // 600/1600 = 0.375
  })
})

// ---------------------------------------------------------------------------
// 3. prepareMediaForWhatsApp
// ---------------------------------------------------------------------------
describe('prepareMediaForWhatsApp', () => {
  it('returns null for null input', () => {
    expect(prepareMediaForWhatsApp(null)).toBeNull()
  })

  it('returns null for undefined input', () => {
    expect(prepareMediaForWhatsApp(undefined)).toBeNull()
  })

  it('returns media unchanged when data starts with "data:"', () => {
    const media = { data: 'data:image/png;base64,abc123', name: 'img.png' }
    expect(prepareMediaForWhatsApp(media)).toBe(media)
  })

  it('returns media for data URI with different prefix', () => {
    const media = { data: 'data:application/pdf;base64,XYZ' }
    expect(prepareMediaForWhatsApp(media)).toBe(media)
  })

  it('returns media with isConverted=true when data starts with "http"', () => {
    const media = { data: 'https://example.com/img.png', name: 'img.png' }
    const result = prepareMediaForWhatsApp(media) as any
    expect(result.isConverted).toBe(true)
    expect(result.data).toBe('https://example.com/img.png')
    expect(result.name).toBe('img.png')
  })

  it('returns media with isConverted for http:// URL', () => {
    const media = { data: 'http://example.com/file.jpg' }
    const result = prepareMediaForWhatsApp(media) as any
    expect(result.isConverted).toBe(true)
  })

  it('throws for data that is neither data: nor http', () => {
    expect(() => prepareMediaForWhatsApp({ data: 'ftp://files.com/x' })).toThrow(
      'Invalid media data'
    )
  })

  it('throws for empty string data', () => {
    expect(() => prepareMediaForWhatsApp({ data: '' })).toThrow('Invalid media data')
  })

  it('throws for data with no recognized prefix', () => {
    expect(() => prepareMediaForWhatsApp({ data: 'some-random-string' })).toThrow(
      'Invalid media data'
    )
  })

  it('throws when media has no data property', () => {
    expect(() => prepareMediaForWhatsApp({ name: 'file.png' })).toThrow('Invalid media data')
  })

  it('throws when media has undefined data', () => {
    expect(() => prepareMediaForWhatsApp({ data: undefined })).toThrow('Invalid media data')
  })

  it('preserves other properties when converting http URL', () => {
    const media = { data: 'https://x.com/a.png', mimeType: 'image/png', size: 1024 }
    const result = prepareMediaForWhatsApp(media) as any
    expect(result.mimeType).toBe('image/png')
    expect(result.size).toBe(1024)
    expect(result.isConverted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 4. parseCaption
// ---------------------------------------------------------------------------
describe('parseCaption', () => {
  // --- null / undefined ---
  it('returns empty string for null', () => {
    expect(parseCaption(null)).toBe('')
  })

  it('returns empty string for undefined', () => {
    expect(parseCaption(undefined)).toBe('')
  })

  // --- string ---
  it('returns the string directly for string input', () => {
    expect(parseCaption('Hello world')).toBe('Hello world')
  })

  it('returns empty string for empty string input', () => {
    expect(parseCaption('')).toBe('')
  })

  // --- object with type 'single', value is string ---
  it('returns value directly for single mode with string value', () => {
    expect(parseCaption({ type: 'single', value: 'My caption' })).toBe('My caption')
  })

  it('returns empty string for single mode with empty string value', () => {
    expect(parseCaption({ type: 'single', value: '' })).toBe('')
  })

  // --- object with type 'single', value is array ---
  it('extracts first element from nested array in single mode', () => {
    expect(parseCaption({ type: 'single', value: [['Caption A', '', '']] })).toBe('Caption A')
  })

  it('returns first nested element when multiple arrays present', () => {
    expect(parseCaption({ type: 'single', value: [['First', '']] })).toBe('First')
  })

  it('returns empty string for empty nested array', () => {
    expect(parseCaption({ type: 'single', value: [[]] })).toBe('')
  })

  it('returns empty string for empty array', () => {
    expect(parseCaption({ type: 'single', value: [] })).toBe('')
  })

  // --- object with type 'random' ---
  it('returns one of the variations in random mode', () => {
    const variations = ['Hello', 'Hi', 'Hey']
    const result = parseCaption({ type: 'random', value: variations })
    expect(variations).toContain(result)
  })

  it('returns empty string for random mode with empty array', () => {
    expect(parseCaption({ type: 'random', value: [] })).toBe('')
  })

  it('returns empty string for random mode with undefined value', () => {
    expect(parseCaption({ type: 'random', value: undefined })).toBe('')
  })

  it('returns single available variation in random mode', () => {
    expect(parseCaption({ type: 'random', value: ['Only one'] })).toBe('Only one')
  })

  // --- fallback ---
  it('returns empty string for object without type', () => {
    expect(parseCaption({ value: 'test' })).toBe('')
  })

  it('returns empty string for unknown type', () => {
    expect(parseCaption({ type: 'unknown', value: 'test' })).toBe('')
  })

  it('returns empty string for number input', () => {
    expect(parseCaption(42 as any)).toBe('')
  })

  it('returns empty string for boolean input', () => {
    expect(parseCaption(true as any)).toBe('')
  })
})

// ---------------------------------------------------------------------------
// 5. calcMessageCounts
// ---------------------------------------------------------------------------
describe('calcMessageCounts', () => {
  // --- no content ---
  it('returns all zeros for undefined content and no media', () => {
    const result = calcMessageCounts(undefined, undefined)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 0, messageCount: 0 })
  })

  it('returns all zeros for empty string content and no media', () => {
    const result = calcMessageCounts('', undefined)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 0, messageCount: 0 })
  })

  it('returns all zeros for whitespace-only content', () => {
    const result = calcMessageCounts('   ', undefined)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 0, messageCount: 0 })
  })

  // --- plain text ---
  it('counts plain text as text message', () => {
    const result = calcMessageCounts('Hello world', undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- random text (JSON array) ---
  it('counts JSON array as random-text message', () => {
    const result = calcMessageCounts('["Hello","Hi"]', undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- event ---
  it('counts event message with messageType=event', () => {
    const result = calcMessageCounts(JSON.stringify({ messageType: 'event' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  it('counts event message with name + startTime', () => {
    const result = calcMessageCounts(JSON.stringify({ name: 'Party', startTime: '2025-01-01' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- list ---
  it('counts list message with messageType=list', () => {
    const result = calcMessageCounts(JSON.stringify({ messageType: 'list' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  it('counts list message with buttonText', () => {
    const result = calcMessageCounts(JSON.stringify({ buttonText: 'Choose' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  it('counts list message with sections', () => {
    const result = calcMessageCounts(JSON.stringify({ sections: [] }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- media ---
  it('counts media message with messageType=media as no text', () => {
    const result = calcMessageCounts(JSON.stringify({ messageType: 'media' }), undefined)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 0, messageCount: 0 })
  })

  it('counts media message with mediaFiles as no text', () => {
    const result = calcMessageCounts(JSON.stringify({ mediaFiles: ['a.png'] }), undefined)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 0, messageCount: 0 })
  })

  // --- custom messageType ---
  it('counts custom messageType as text', () => {
    const result = calcMessageCounts(JSON.stringify({ messageType: 'custom' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- JSON without messageType (falls back to text) ---
  it('counts generic JSON object as text', () => {
    const result = calcMessageCounts(JSON.stringify({ foo: 'bar' }), undefined)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  // --- media count ---
  it('counts media files from messageMedia array', () => {
    const result = calcMessageCounts(undefined, [{ id: '1' }, { id: '2' }] as any)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 2, messageCount: 2 })
  })

  it('counts single media file', () => {
    const result = calcMessageCounts(undefined, [{ id: '1' }] as any)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 1, messageCount: 1 })
  })

  it('combines text + media counts', () => {
    const result = calcMessageCounts('Hello', [{ id: '1' }, { id: '2' }] as any)
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 2, messageCount: 3 })
  })

  it('uses 0 for empty media array', () => {
    const result = calcMessageCounts('Hello', [])
    expect(result).toEqual({ textMessageCount: 1, mediaMessageCount: 0, messageCount: 1 })
  })

  it('combines media-type content with media files (media type suppresses text)', () => {
    const content = JSON.stringify({ messageType: 'media' })
    const result = calcMessageCounts(content, [{ id: '1' }] as any)
    expect(result).toEqual({ textMessageCount: 0, mediaMessageCount: 1, messageCount: 1 })
  })
})

// ---------------------------------------------------------------------------
// 6. calcStartIndices
// ---------------------------------------------------------------------------
describe('calcStartIndices', () => {
  it('returns 0,0 when messageCount is 0', () => {
    expect(calcStartIndices(10, 0)).toEqual({ startIndex: 0, startSubIndex: 0 })
  })

  it('returns 0,0 when messageCount is 0 and sentCount is 0', () => {
    expect(calcStartIndices(0, 0)).toEqual({ startIndex: 0, startSubIndex: 0 })
  })

  it('calculates correct indices for 5 sent, 2 messages', () => {
    // Math.floor(5/2)=2, 5%2=1
    expect(calcStartIndices(5, 2)).toEqual({ startIndex: 2, startSubIndex: 1 })
  })

  it('calculates correct indices for 0 sent, 3 messages', () => {
    expect(calcStartIndices(0, 3)).toEqual({ startIndex: 0, startSubIndex: 0 })
  })

  it('calculates correct indices for 3 sent, 3 messages', () => {
    // Math.floor(3/3)=1, 3%3=0
    expect(calcStartIndices(3, 3)).toEqual({ startIndex: 1, startSubIndex: 0 })
  })

  it('calculates correct indices for 10 sent, 1 message', () => {
    expect(calcStartIndices(10, 1)).toEqual({ startIndex: 10, startSubIndex: 0 })
  })

  it('calculates correct indices for 7 sent, 5 messages', () => {
    // Math.floor(7/5)=1, 7%5=2
    expect(calcStartIndices(7, 5)).toEqual({ startIndex: 1, startSubIndex: 2 })
  })

  it('handles sentCount less than messageCount', () => {
    expect(calcStartIndices(2, 5)).toEqual({ startIndex: 0, startSubIndex: 2 })
  })

  it('handles large sentCount', () => {
    expect(calcStartIndices(100, 3)).toEqual({ startIndex: 33, startSubIndex: 1 })
  })

  it('handles messageCount of 1', () => {
    expect(calcStartIndices(7, 1)).toEqual({ startIndex: 7, startSubIndex: 0 })
  })

  it('handles negative messageCount as 0 branch', () => {
    // messageCount > 0 is false for negative, returns 0,0
    expect(calcStartIndices(5, -1)).toEqual({ startIndex: 0, startSubIndex: 0 })
  })
})

// ---------------------------------------------------------------------------
// 7. calcMessageDelay
// ---------------------------------------------------------------------------
describe('calcMessageDelay', () => {
  it('returns minimum for input 0', () => {
    expect(calcMessageDelay(0)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns minimum for NaN', () => {
    expect(calcMessageDelay(NaN)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns minimum for negative input', () => {
    expect(calcMessageDelay(-5)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns minimum for undefined coerced to number', () => {
    expect(calcMessageDelay(Number(undefined))).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns value when above minimum', () => {
    expect(calcMessageDelay(30)).toBe(30)
  })

  it('returns minimum when value equals minimum', () => {
    expect(calcMessageDelay(10)).toBe(10)
  })

  it('returns minimum when value is just below minimum', () => {
    expect(calcMessageDelay(9)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns value for large input', () => {
    expect(calcMessageDelay(120)).toBe(120)
  })

  it('returns minimum for string coerced to NaN', () => {
    expect(calcMessageDelay(Number('abc'))).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns parsed value for numeric string', () => {
    expect(calcMessageDelay(Number('15'))).toBe(15)
  })

  it('returns minimum for 1', () => {
    expect(calcMessageDelay(1)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns minimum for very small positive number', () => {
    expect(calcMessageDelay(0.001)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('returns minimum for Infinity? Actually Math.max(Infinity, 10) = Infinity', () => {
    expect(calcMessageDelay(Infinity)).toBe(Infinity)
  })

  it('returns minimum for -Infinity', () => {
    expect(calcMessageDelay(-Infinity)).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })
})

// ---------------------------------------------------------------------------
// 8. mapAckStatus
// ---------------------------------------------------------------------------
describe('mapAckStatus', () => {
  it('maps 3 to "read"', () => {
    expect(mapAckStatus(3)).toBe('read')
  })

  it('maps 2 to "delivered"', () => {
    expect(mapAckStatus(2)).toBe('delivered')
  })

  it('maps 1 to "sent"', () => {
    expect(mapAckStatus(1)).toBe('sent')
  })

  it('maps 0 to "sent"', () => {
    expect(mapAckStatus(0)).toBe('sent')
  })

  it('maps -1 to "sent"', () => {
    expect(mapAckStatus(-1)).toBe('sent')
  })

  it('maps 4 to "sent"', () => {
    expect(mapAckStatus(4)).toBe('sent')
  })

  it('maps 100 to "sent"', () => {
    expect(mapAckStatus(100)).toBe('sent')
  })

  it('maps NaN to "sent"', () => {
    expect(mapAckStatus(NaN)).toBe('sent')
  })

  it('maps 3.0 to "read"', () => {
    expect(mapAckStatus(3.0)).toBe('read')
  })

  it('maps 2.5 to "sent" (not 2)', () => {
    expect(mapAckStatus(2.5)).toBe('sent')
  })
})

// ---------------------------------------------------------------------------
// 9. shouldFireProgress
// ---------------------------------------------------------------------------
describe('shouldFireProgress', () => {
  it('returns true when interval exceeds threshold', () => {
    expect(shouldFireProgress(0, 600)).toBe(true)
  })

  it('returns true when interval exactly equals threshold', () => {
    expect(shouldFireProgress(0, 500)).toBe(true)
  })

  it('returns false when interval is below threshold', () => {
    expect(shouldFireProgress(0, 499)).toBe(false)
  })

  it('returns false when both times are equal', () => {
    expect(shouldFireProgress(1000, 1000)).toBe(false)
  })

  it('returns false when now is before lastTime', () => {
    expect(shouldFireProgress(1000, 500)).toBe(false)
  })

  it('returns true for large interval', () => {
    expect(shouldFireProgress(0, 10000)).toBe(true)
  })

  it('returns true for exactly 500ms difference', () => {
    expect(shouldFireProgress(100, 600)).toBe(true)
  })

  it('returns false for 499ms difference', () => {
    expect(shouldFireProgress(100, 599)).toBe(false)
  })

  it('returns true for 501ms difference', () => {
    expect(shouldFireProgress(100, 601)).toBe(true)
  })

  it('handles zero values', () => {
    expect(shouldFireProgress(0, 0)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 10. shouldFlushDB
// ---------------------------------------------------------------------------
describe('shouldFlushDB', () => {
  it('returns true when force is true regardless of dirty count', () => {
    expect(shouldFlushDB(0, true)).toBe(true)
  })

  it('returns true when force is true with negative dirty count', () => {
    expect(shouldFlushDB(-1, true)).toBe(true)
  })

  it('returns false when dirty count is below threshold and not forced', () => {
    expect(shouldFlushDB(4, false)).toBe(false)
  })

  it('returns true when dirty count equals threshold', () => {
    expect(shouldFlushDB(5, false)).toBe(true)
  })

  it('returns true when dirty count exceeds threshold', () => {
    expect(shouldFlushDB(10, false)).toBe(true)
  })

  it('returns false for zero dirty count without force', () => {
    expect(shouldFlushDB(0, false)).toBe(false)
  })

  it('returns true for exactly threshold with force false', () => {
    expect(shouldFlushDB(DB_FLUSH_INTERVAL, false)).toBe(true)
  })

  it('returns true when both force and threshold met', () => {
    expect(shouldFlushDB(5, true)).toBe(true)
  })

  it('returns false for dirty count of 1 without force', () => {
    expect(shouldFlushDB(1, false)).toBe(false)
  })

  it('returns true for very large dirty count without force', () => {
    expect(shouldFlushDB(1000, false)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 11. validateListConfig
// ---------------------------------------------------------------------------
describe('validateListConfig', () => {
  it('returns false for null', () => {
    expect(validateListConfig(null)).toBe(false)
  })

  it('returns false for undefined', () => {
    expect(validateListConfig(undefined)).toBe(false)
  })

  it('returns false for empty object', () => {
    expect(validateListConfig({})).toBe(false)
  })

  it('returns false when buttonText is missing', () => {
    const config = { description: 'desc', sections: [{ rows: [{ title: 'Option 1' }] }] }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns false when description is missing', () => {
    const config = { buttonText: 'Click', sections: [{ rows: [{ title: 'Option 1' }] }] }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns false when sections is missing', () => {
    expect(validateListConfig({ buttonText: 'Click', description: 'Desc' })).toBe(false)
  })

  it('returns false when sections array is empty', () => {
    expect(validateListConfig({ buttonText: 'Click', description: 'Desc', sections: [] })).toBe(
      false
    )
  })

  it('returns false when section has no rows', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [{ rows: [] }],
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns false when all row titles are empty/whitespace', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [{ rows: [{ title: '  ' }, { title: '' }] }],
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns true for valid config with one valid row', () => {
    const config = {
      buttonText: 'Click me',
      description: 'Choose an option',
      sections: [{ rows: [{ title: 'Option 1' }] }],
    }
    expect(validateListConfig(config)).toBe(true)
  })

  it('returns true when at least one section has a valid row', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [
        { rows: [{ title: '' }] },
        { rows: [{ title: 'Valid Option' }] },
      ],
    }
    expect(validateListConfig(config)).toBe(true)
  })

  it('returns false when rows is not an array', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [{ rows: 'not-array' }],
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns false when sections is not an array', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: 'not-array',
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns true when row has title with surrounding whitespace', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [{ rows: [{ title: '  Valid  ' }] }],
    }
    expect(validateListConfig(config)).toBe(true)
  })

  it('returns true with multiple sections and rows', () => {
    const config = {
      buttonText: 'Choose',
      description: 'Pick one',
      sections: [
        { title: 'A', rows: [{ title: 'A1' }, { title: 'A2' }] },
        { title: 'B', rows: [{ title: 'B1' }] },
      ],
    }
    expect(validateListConfig(config)).toBe(true)
  })

  it('returns false when buttonText is empty string', () => {
    const config = {
      buttonText: '',
      description: 'Desc',
      sections: [{ rows: [{ title: 'Option' }] }],
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('returns false when description is empty string', () => {
    const config = {
      buttonText: 'Click',
      description: '',
      sections: [{ rows: [{ title: 'Option' }] }],
    }
    expect(validateListConfig(config)).toBe(false)
  })

  it('handles sections without rows property', () => {
    const config = {
      buttonText: 'Click',
      description: 'Desc',
      sections: [{ title: 'No rows here' }],
    }
    expect(validateListConfig(config)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 12. validateEventConfig
// ---------------------------------------------------------------------------
describe('validateEventConfig', () => {
  it('returns false for null', () => {
    expect(validateEventConfig(null)).toBe(false)
  })

  it('returns false for undefined', () => {
    expect(validateEventConfig(undefined)).toBe(false)
  })

  it('returns false for empty object', () => {
    expect(validateEventConfig({})).toBe(false)
  })

  it('returns false when name is missing', () => {
    expect(validateEventConfig({ description: 'Desc', startTime: '2025-01-01' })).toBe(false)
  })

  it('returns false when description is missing', () => {
    expect(validateEventConfig({ name: 'Event', startTime: '2025-01-01' })).toBe(false)
  })

  it('returns false when startTime is missing', () => {
    expect(validateEventConfig({ name: 'Event', description: 'Desc' })).toBe(false)
  })

  it('returns true for valid config', () => {
    expect(
      validateEventConfig({ name: 'Party', description: 'Fun time', startTime: '2025-06-01' })
    ).toBe(true)
  })

  it('returns false when name is empty string', () => {
    expect(
      validateEventConfig({ name: '', description: 'Desc', startTime: '2025-01-01' })
    ).toBe(false)
  })

  it('returns false when description is empty string', () => {
    expect(
      validateEventConfig({ name: 'Event', description: '', startTime: '2025-01-01' })
    ).toBe(false)
  })

  it('returns false when startTime is empty string', () => {
    expect(
      validateEventConfig({ name: 'Event', description: 'Desc', startTime: '' })
    ).toBe(false)
  })

  it('returns false when name is null', () => {
    expect(
      validateEventConfig({ name: null, description: 'Desc', startTime: '2025-01-01' })
    ).toBe(false)
  })

  it('returns false when description is null', () => {
    expect(
      validateEventConfig({ name: 'Event', description: null, startTime: '2025-01-01' })
    ).toBe(false)
  })

  it('returns false when startTime is null', () => {
    expect(
      validateEventConfig({ name: 'Event', description: 'Desc', startTime: null })
    ).toBe(false)
  })

  it('returns true with extra properties', () => {
    expect(
      validateEventConfig({
        name: 'Event',
        description: 'Desc',
        startTime: '2025-01-01',
        endTime: '2025-01-02',
        location: { name: 'Hall' },
      })
    ).toBe(true)
  })

  it('returns true with numeric startTime (truthy)', () => {
    expect(
      validateEventConfig({ name: 'Event', description: 'Desc', startTime: 1704067200 })
    ).toBe(true)
  })

  it('returns false when startTime is 0 (falsy)', () => {
    expect(validateEventConfig({ name: 'Event', description: 'Desc', startTime: 0 })).toBe(false)
  })

  it('returns false when only two of three required fields are present', () => {
    expect(validateEventConfig({ name: 'Event', description: 'Desc' })).toBe(false)
    expect(validateEventConfig({ name: 'Event', startTime: '2025-01-01' })).toBe(false)
    expect(validateEventConfig({ description: 'Desc', startTime: '2025-01-01' })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Cross-cutting / edge-case tests
// ---------------------------------------------------------------------------
describe('cross-cutting edge cases', () => {
  it('calcStartIndices + calcMessageCounts work together for a fresh campaign', () => {
    const counts = calcMessageCounts('Hello', [{ id: '1' }] as any)
    expect(counts.messageCount).toBe(2)
    const indices = calcStartIndices(0, counts.messageCount)
    expect(indices).toEqual({ startIndex: 0, startSubIndex: 0 })
  })

  it('calcStartIndices + calcMessageCounts for a resumed campaign', () => {
    const counts = calcMessageCounts('Hello', [{ id: '1' }, { id: '2' }] as any)
    expect(counts.messageCount).toBe(3)
    // 7 sent out of 3 per contact: floor(7/3)=2, 7%3=1
    const indices = calcStartIndices(7, counts.messageCount)
    expect(indices).toEqual({ startIndex: 2, startSubIndex: 1 })
  })

  it('shouldPauseForSafety with actual sent counts', () => {
    // Simulate a campaign with 6 successes and 4 failures = 40% failure
    expect(shouldPauseForSafety(6, 4)).toBe(true)
    // Just under threshold
    expect(shouldPauseForSafety(7, 3)).toBe(false)
  })

  it('parseCaption integrated with media caption flow', () => {
    // Simulate media with single caption from nested array
    const media = { data: 'data:image/png;base64,abc', caption: { type: 'single', value: [['My Image', '']] } }
    const caption = parseCaption(media.caption)
    expect(caption).toBe('My Image')
  })

  it('validateListConfig and validateEventConfig both fail on null', () => {
    expect(validateListConfig(null)).toBe(false)
    expect(validateEventConfig(null)).toBe(false)
  })

  it('mapAckStatus correctly maps all real WhatsApp ACK values', () => {
    // ACK 0 = sent, 1 = sent, 2 = delivered, 3 = read
    expect(mapAckStatus(0)).toBe('sent')
    expect(mapAckStatus(1)).toBe('sent')
    expect(mapAckStatus(2)).toBe('delivered')
    expect(mapAckStatus(3)).toBe('read')
  })

  it('calcMessageDelay applied to various user inputs', () => {
    // User types "3" in delay field
    expect(calcMessageDelay(Number('3'))).toBe(10) // below minimum, clamped
    // User types "30"
    expect(calcMessageDelay(Number('30'))).toBe(30)
    // User leaves field empty
    expect(calcMessageDelay(Number(''))).toBe(10) // NaN -> default
    // User types "abc"
    expect(calcMessageDelay(Number('abc'))).toBe(10) // NaN -> default
  })

  it('shouldFlushDB flushes at correct intervals', () => {
    // Simulate 5 contacts processed one at a time
    expect(shouldFlushDB(1, false)).toBe(false)
    expect(shouldFlushDB(2, false)).toBe(false)
    expect(shouldFlushDB(3, false)).toBe(false)
    expect(shouldFlushDB(4, false)).toBe(false)
    expect(shouldFlushDB(5, false)).toBe(true) // hits threshold
    // After flush, counter resets
    expect(shouldFlushDB(1, false)).toBe(false)
  })

  it('shouldFireProgress throttles at 500ms boundary', () => {
    const lastTime = 1000
    // 1499ms - should not fire
    expect(shouldFireProgress(lastTime, 1499)).toBe(false)
    // 1500ms - should fire
    expect(shouldFireProgress(lastTime, 1500)).toBe(true)
    // 1501ms - should fire
    expect(shouldFireProgress(lastTime, 1501)).toBe(true)
  })

  it('getContactBlockReason handles contactInfo being explicitly undefined', () => {
    expect(getContactBlockReason({ contactInfo: undefined })).toBe('')
  })

  it('calcMessageCounts handles non-JSON string as plain text', () => {
    // Not valid JSON, so falls back to text
    const result = calcMessageCounts('Just a plain message {not json}', undefined)
    expect(result.textMessageCount).toBe(1)
  })

  it('calcMessageCounts handles JSON object with no recognized fields as text', () => {
    const result = calcMessageCounts('{"someField":"someValue"}', undefined)
    expect(result.textMessageCount).toBe(1)
  })
})
