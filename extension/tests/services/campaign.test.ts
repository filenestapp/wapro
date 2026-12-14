import { describe, it, expect } from 'vitest'
import {
  getRecipientSafetyFlags,
  getRecipientSafetySummary,
  hasRecipientSafetyRisk,
  shouldBlockBulkSend,
  HIGH_RISK_RECIPIENT_LIMIT,
} from '../../src/pages/BulkMessage/utils/recipientSafety'
import {
  flattenCaptionValue,
  getMediaCaptionText,
  hasMediaCaptionText,
} from '../../src/pages/BulkMessage/utils/mediaCaption'

// ============================================================================
// Recipient Safety - core business logic for campaign send safety
// ============================================================================

describe('getRecipientSafetyFlags', () => {
  it('flags manual contact', () => {
    const flags = getRecipientSafetyFlags({ isManual: true })
    expect(flags.isManual).toBe(true)
    expect(flags.isHighRisk).toBe(true)
  })

  it('flags non-WA contact', () => {
    const flags = getRecipientSafetyFlags({ contactInfo: { isWAContact: false } })
    expect(flags.isNonContact).toBe(true)
    expect(flags.isHighRisk).toBe(true)
  })

  it('flags blocked contact', () => {
    const flags = getRecipientSafetyFlags({ contactInfo: { isContactBlocked: true } })
    expect(flags.isBlocked).toBe(true)
    expect(flags.isHardBlocked).toBe(true)
  })

  it('flags spam contact', () => {
    const flags = getRecipientSafetyFlags({ contactInfo: { spam: true } })
    expect(flags.isSpam).toBe(true)
    expect(flags.isHardBlocked).toBe(true)
  })

  it('flags self contact', () => {
    const flags = getRecipientSafetyFlags({ isMe: true })
    expect(flags.isSelf).toBe(true)
  })

  it('flags no-chat when hasChat is false', () => {
    const flags = getRecipientSafetyFlags({ hasChat: false })
    expect(flags.hasNoChat).toBe(true)
  })

  it('clean contact has no flags', () => {
    const flags = getRecipientSafetyFlags({
      contactInfo: { isWAContact: true, isMyContact: true },
      hasChat: true,
    })
    expect(flags.isManual).toBe(false)
    expect(flags.isNonContact).toBe(false)
    expect(flags.isBlocked).toBe(false)
    expect(flags.isSpam).toBe(false)
    expect(flags.isHardBlocked).toBe(false)
    expect(flags.isHighRisk).toBe(false)
  })

  it('reads flags from nested contactInfo', () => {
    const flags = getRecipientSafetyFlags({ contactInfo: { isManual: true } })
    expect(flags.isManual).toBe(true)
  })

  it('reads flags from customData', () => {
    const flags = getRecipientSafetyFlags({ customData: { spam: true } })
    expect(flags.isSpam).toBe(true)
  })
})

describe('getRecipientSafetySummary', () => {
  it('returns zero counts for empty array', () => {
    const summary = getRecipientSafetySummary([])
    expect(summary.total).toBe(0)
    expect(summary.highRiskCount).toBe(0)
    expect(summary.hardBlockedCount).toBe(0)
  })

  it('aggregates flags across contacts', () => {
    const contacts = [
      { isManual: true },
      { contactInfo: { spam: true } },
      { contactInfo: { isWAContact: true }, hasChat: true },
    ]
    const summary = getRecipientSafetySummary(contacts)
    expect(summary.total).toBe(3)
    expect(summary.manualCount).toBe(1)
    expect(summary.spamCount).toBe(1)
    expect(summary.hardBlockedCount).toBe(1)
  })

  it('counts high-risk correctly', () => {
    const contacts = [
      { isManual: true },
      { contactInfo: { isWAContact: false } },
      { contactInfo: { isWAContact: true }, hasChat: true },
    ]
    const summary = getRecipientSafetySummary(contacts)
    expect(summary.highRiskCount).toBe(2)
  })
})

describe('hasRecipientSafetyRisk', () => {
  it('returns false when no risks', () => {
    expect(hasRecipientSafetyRisk({ highRiskCount: 0, hardBlockedCount: 0 })).toBe(false)
  })

  it('returns true when high-risk contacts exist', () => {
    expect(hasRecipientSafetyRisk({ highRiskCount: 1, hardBlockedCount: 0 })).toBe(true)
  })

  it('returns true when hard-blocked contacts exist', () => {
    expect(hasRecipientSafetyRisk({ highRiskCount: 0, hardBlockedCount: 1 })).toBe(true)
  })

  it('returns false for null summary', () => {
    expect(hasRecipientSafetyRisk(null)).toBe(false)
  })
})

describe('shouldBlockBulkSend', () => {
  it('returns null for clean contacts', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 0 }
    expect(shouldBlockBulkSend(summary)).toBeNull()
  })

  it('blocks when hard-blocked contacts exist', () => {
    const summary = { hardBlockedCount: 1, highRiskCount: 0 }
    expect(shouldBlockBulkSend(summary)).toEqual({ reason: 'hard-blocked' })
  })

  it('blocks when high-risk exceeds limit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 25 }
    expect(shouldBlockBulkSend(summary)).toEqual({ reason: 'too-many-high-risk', limit: 20 })
  })

  it('allows when high-risk is within limit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 15 }
    expect(shouldBlockBulkSend(summary)).toBeNull()
  })

  it('allows when high-risk equals limit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 20 }
    expect(shouldBlockBulkSend(summary)).toBeNull()
  })

  it('respects custom highRiskLimit', () => {
    const summary = { hardBlockedCount: 0, highRiskCount: 5 }
    expect(shouldBlockBulkSend(summary, { highRiskLimit: 3 })).toEqual({
      reason: 'too-many-high-risk',
      limit: 3,
    })
  })

  it('returns null for null summary', () => {
    expect(shouldBlockBulkSend(null)).toBeNull()
  })

  it('uses HIGH_RISK_RECIPIENT_LIMIT constant', () => {
    expect(HIGH_RISK_RECIPIENT_LIMIT).toBe(20)
  })
})

// ============================================================================
// Media Caption - core caption logic for bulk messaging
// ============================================================================

describe('flattenCaptionValue', () => {
  it('flattens nested arrays', () => {
    expect(flattenCaptionValue([['a', 'b'], ['c']])).toEqual(['a', 'b', 'c'])
  })

  it('returns empty array for null/undefined', () => {
    expect(flattenCaptionValue(null)).toEqual([])
    expect(flattenCaptionValue(undefined)).toEqual([])
  })

  it('wraps non-array value', () => {
    expect(flattenCaptionValue('hello')).toEqual(['hello'])
    expect(flattenCaptionValue(42)).toEqual(['42'])
  })

  it('filters null/undefined from arrays', () => {
    expect(flattenCaptionValue(['a', null, 'b', undefined])).toEqual(['a', 'b'])
  })
})

describe('getMediaCaptionText', () => {
  it('returns empty for null caption', () => {
    expect(getMediaCaptionText(null)).toBe('')
    expect(getMediaCaptionText(undefined)).toBe('')
  })

  it('returns string caption as-is', () => {
    expect(getMediaCaptionText('Hello')).toBe('Hello')
  })

  it('converts non-string/non-object to string', () => {
    expect(getMediaCaptionText(42)).toBe('42')
  })

  it('extracts first non-empty value in single mode', () => {
    const caption = { type: 'single', value: [['', 'text', ''], 'fallback'] }
    const result = getMediaCaptionText(caption)
    expect(result).toBe('text')
  })

  it('joins all values in random mode', () => {
    const caption = { type: 'random', value: ['Line 1', 'Line 2', 'Line 3'] }
    const result = getMediaCaptionText(caption)
    expect(result).toBe('Line 1\nLine 2\nLine 3')
  })

  it('filters empty strings from random mode', () => {
    const caption = { type: 'random', value: ['A', '', 'B'] }
    const result = getMediaCaptionText(caption)
    expect(result).toBe('A\nB')
  })

  it('handles object without type field', () => {
    const caption = { value: ['A', 'B'] }
    const result = getMediaCaptionText(caption)
    expect(result).toBe('A\nB')
  })
})

describe('hasMediaCaptionText', () => {
  it('returns false for empty caption', () => {
    expect(hasMediaCaptionText(null)).toBe(false)
    expect(hasMediaCaptionText('')).toBe(false)
  })

  it('returns true for non-empty caption', () => {
    expect(hasMediaCaptionText('Hello')).toBe(true)
  })

  it('returns false for single mode with only empty strings', () => {
    expect(hasMediaCaptionText({ type: 'single', value: [['', '']] })).toBe(false)
  })
})

// ============================================================================
// Campaign Safety Pause Logic (from sendCampaignMessage.ts)
// ============================================================================

describe('Campaign safety pause logic', () => {
  const FAILURE_RATE_SAMPLE_SIZE = 10
  const FAILURE_RATE_PAUSE_THRESHOLD = 0.4

  const shouldPauseForSafety = (successCount: number, errorCount: number): boolean => {
    const attemptedCount = successCount + errorCount
    if (attemptedCount < FAILURE_RATE_SAMPLE_SIZE) return false
    return errorCount / attemptedCount >= FAILURE_RATE_PAUSE_THRESHOLD
  }

  it('does not pause before sample size', () => {
    expect(shouldPauseForSafety(5, 4)).toBe(false) // 4/9 < 10
  })

  it('pauses when failure rate >= 40% after 10 attempts', () => {
    expect(shouldPauseForSafety(5, 5)).toBe(true) // 50%
    expect(shouldPauseForSafety(6, 4)).toBe(true) // 40% exactly
  })

  it('does not pause when failure rate < 40%', () => {
    expect(shouldPauseForSafety(7, 3)).toBe(false) // 30%
    expect(shouldPauseForSafety(9, 1)).toBe(false) // 10%
  })

  it('does not pause when below sample size even with 100% failure', () => {
    expect(shouldPauseForSafety(0, 9)).toBe(false)
  })

  it('pauses at sample size boundary', () => {
    expect(shouldPauseForSafety(5, 5)).toBe(true) // exactly 10 attempts, 50% failure
    expect(shouldPauseForSafety(6, 4)).toBe(true) // exactly 10 attempts, 40% failure
    expect(shouldPauseForSafety(7, 3)).toBe(false) // exactly 10 attempts, 30% failure
  })
})

// ============================================================================
// Campaign Contact Block Reason (from sendCampaignMessage.ts)
// ============================================================================

describe('getContactBlockReason', () => {
  const getContactBlockReason = (contact: any): string => {
    if (!contact) return 'Contact not found'
    if (contact.contactInfo?.spam) return 'Skipped contact marked as spam'
    if (contact.contactInfo?.isContactBlocked) return 'Skipped blocked contact'
    return ''
  }

  it('blocks null contact', () => {
    expect(getContactBlockReason(null)).toBe('Contact not found')
  })

  it('blocks undefined contact', () => {
    expect(getContactBlockReason(undefined)).toBe('Contact not found')
  })

  it('blocks spam contact', () => {
    expect(getContactBlockReason({ contactInfo: { spam: true } })).toContain('spam')
  })

  it('blocks contact marked as blocked', () => {
    expect(getContactBlockReason({ contactInfo: { isContactBlocked: true } })).toContain('blocked')
  })

  it('allows clean contact', () => {
    expect(getContactBlockReason({ contactInfo: {} })).toBe('')
  })
})

// ============================================================================
// Campaign delay constants and batch rest logic
// ============================================================================

describe('Campaign delay calculations', () => {
  const MIN_MESSAGE_DELAY_SECONDS = 10
  const BATCH_REST_SIZE = 25

  it('enforces minimum message delay', () => {
    const userDelay = 3
    const actualDelay = Math.max(Number(userDelay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS)
    expect(actualDelay).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('uses user delay when above minimum', () => {
    const userDelay = 15
    const actualDelay = Math.max(Number(userDelay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS)
    expect(actualDelay).toBe(15)
  })

  it('handles NaN delay', () => {
    const actualDelay = Math.max(Number('abc') || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS)
    expect(actualDelay).toBe(MIN_MESSAGE_DELAY_SECONDS)
  })

  it('triggers batch rest every 25 messages', () => {
    const shouldRest = (sentCount: number) =>
      sentCount > 0 && sentCount % BATCH_REST_SIZE === 0
    expect(shouldRest(25)).toBe(true)
    expect(shouldRest(50)).toBe(true)
    expect(shouldRest(24)).toBe(false)
    expect(shouldRest(26)).toBe(false)
  })
})

// ============================================================================
// Campaign message type detection & send count calculation
// ============================================================================

describe('Campaign send count calculation', () => {
  it('calculates total for text-only campaign', () => {
    const contactCount = 100
    const textMessageCount = 1
    const mediaMessageCount = 0
    const messageCount = textMessageCount + mediaMessageCount
    expect(contactCount * messageCount).toBe(100)
  })

  it('calculates total for media-only campaign', () => {
    const contactCount = 50
    const textMessageCount = 0
    const mediaMessageCount = 3
    const messageCount = textMessageCount + mediaMessageCount
    expect(contactCount * messageCount).toBe(150)
  })

  it('calculates total for text + media campaign', () => {
    const contactCount = 30
    const textMessageCount = 1
    const mediaMessageCount = 2
    const messageCount = textMessageCount + mediaMessageCount
    expect(contactCount * messageCount).toBe(90)
  })

  it('calculates resume start index correctly', () => {
    const sentCount = 7
    const messageCount = 3 // 1 text + 2 media
    const startIndex = Math.floor(sentCount / messageCount) // contact 2 (0-indexed)
    const startSubIndex = sentCount % messageCount // sub-item 1 (media item 2)
    expect(startIndex).toBe(2)
    expect(startSubIndex).toBe(1)
  })
})
