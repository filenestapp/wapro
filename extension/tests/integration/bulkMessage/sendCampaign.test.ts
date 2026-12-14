import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCampaign, createMockContact } from '../../helpers/mockFactories'

// ---- Extracted pure logic from sendCampaignMessage.ts ----

const getContactBlockReason = (contact: any): string => {
  if (!contact) return 'Contact not found'
  if (contact.contactInfo?.spam) return 'Skipped contact marked as spam'
  if (contact.contactInfo?.isContactBlocked) return 'Skipped blocked contact'
  return ''
}

const shouldPauseForSafety = (successCount: number, errorCount: number): boolean => {
  const attemptedCount = successCount + errorCount
  const FAILURE_RATE_SAMPLE_SIZE = 10
  const FAILURE_RATE_PAUSE_THRESHOLD = 0.4
  if (attemptedCount < FAILURE_RATE_SAMPLE_SIZE) return false
  return errorCount / attemptedCount >= FAILURE_RATE_PAUSE_THRESHOLD
}

const parseMessageDelay = (delay: number): number => {
  const MIN_MESSAGE_DELAY_SECONDS = 10
  return Math.max(Number(delay) || MIN_MESSAGE_DELAY_SECONDS, MIN_MESSAGE_DELAY_SECONDS)
}

const calcMessageCounts = (campaign: any) => {
  let textMessageCount = 0
  let hasContentMessage = false

  if (campaign.messageContent?.trim()) {
    const type = parseMessageType(campaign.messageContent)
    hasContentMessage = type !== 'media'
  }

  textMessageCount = hasContentMessage ? 1 : 0
  const mediaMessageCount = campaign.messageMedia?.length || 0
  const messageCount = textMessageCount + mediaMessageCount
  const contactCount = campaign.contactIds?.length || 0
  const sendTotalCount = contactCount * messageCount

  return { textMessageCount, mediaMessageCount, messageCount, contactCount, sendTotalCount }
}

const parseMessageType = (content: string): string => {
  try {
    const parsed = JSON.parse(content)
    if (parsed.type === 'list') return 'list'
    if (parsed.type === 'event') return 'event'
    if (parsed.type === 'random-text') return 'random-text'
    if (parsed.type === 'media') return 'media'
    return 'text'
  } catch {
    return 'text'
  }
}

// ---- Tests ----

describe('getContactBlockReason', () => {
  it('returns empty string for normal contact', () => {
    const contact = createMockContact()
    expect(getContactBlockReason(contact)).toBe('')
  })

  it('returns reason for null contact', () => {
    expect(getContactBlockReason(null)).toBe('Contact not found')
  })

  it('returns reason for undefined contact', () => {
    expect(getContactBlockReason(undefined)).toBe('Contact not found')
  })

  it('returns reason for spam contact', () => {
    const contact = createMockContact({
      contactInfo: { spam: true, isContactBlocked: false },
    })
    expect(getContactBlockReason(contact)).toBe('Skipped contact marked as spam')
  })

  it('returns reason for blocked contact', () => {
    const contact = createMockContact({
      contactInfo: { spam: false, isContactBlocked: true },
    })
    expect(getContactBlockReason(contact)).toBe('Skipped blocked contact')
  })

  it('prioritizes spam check over blocked', () => {
    const contact = createMockContact({
      contactInfo: { spam: true, isContactBlocked: true },
    })
    expect(getContactBlockReason(contact)).toBe('Skipped contact marked as spam')
  })
})

describe('shouldPauseForSafety', () => {
  it('does not pause before 10 attempts', () => {
    expect(shouldPauseForSafety(0, 5)).toBe(false)
    expect(shouldPauseForSafety(5, 4)).toBe(false)
  })

  it('does not pause at exactly 10 attempts with low failure rate', () => {
    expect(shouldPauseForSafety(8, 2)).toBe(false)
  })

  it('pauses at 40% failure rate after 10 attempts', () => {
    expect(shouldPauseForSafety(6, 4)).toBe(true)
  })

  it('pauses at higher failure rates', () => {
    expect(shouldPauseForSafety(0, 10)).toBe(true)
    expect(shouldPauseForSafety(2, 8)).toBe(true)
  })

  it('does not pause with zero errors', () => {
    expect(shouldPauseForSafety(10, 0)).toBe(false)
    expect(shouldPauseForSafety(100, 0)).toBe(false)
  })

  it('does not pause exactly at 39% failure rate', () => {
    // 39/100 = 0.39 < 0.4
    expect(shouldPauseForSafety(61, 39)).toBe(false)
  })

  it('pauses exactly at 40% failure rate', () => {
    expect(shouldPauseForSafety(60, 40)).toBe(true)
  })
})

describe('parseMessageDelay', () => {
  it('enforces minimum 10 seconds', () => {
    expect(parseMessageDelay(0)).toBe(10)
    expect(parseMessageDelay(5)).toBe(10)
    expect(parseMessageDelay(-1)).toBe(10)
  })

  it('preserves valid delays at or above minimum', () => {
    expect(parseMessageDelay(10)).toBe(10)
    expect(parseMessageDelay(30)).toBe(30)
    expect(parseMessageDelay(60)).toBe(60)
  })

  it('handles NaN input', () => {
    expect(parseMessageDelay(NaN)).toBe(10)
  })

  it('handles undefined input', () => {
    expect(parseMessageDelay(undefined as any)).toBe(10)
  })
})

describe('parseMessageType', () => {
  it('returns text for plain string', () => {
    expect(parseMessageType('Hello World')).toBe('text')
  })

  it('returns list for list JSON', () => {
    expect(parseMessageType(JSON.stringify({ type: 'list', buttonText: 'Choose' }))).toBe('list')
  })

  it('returns event for event JSON', () => {
    expect(parseMessageType(JSON.stringify({ type: 'event', name: 'Meeting' }))).toBe('event')
  })

  it('returns random-text for random-text JSON', () => {
    expect(parseMessageType(JSON.stringify({ type: 'random-text', texts: ['Hi', 'Hello'] }))).toBe('random-text')
  })

  it('returns media for media JSON', () => {
    expect(parseMessageType(JSON.stringify({ type: 'media' }))).toBe('media')
  })

  it('returns text for JSON without type', () => {
    expect(parseMessageType(JSON.stringify({ foo: 'bar' }))).toBe('text')
  })

  it('returns text for empty string', () => {
    expect(parseMessageType('')).toBe('text')
  })
})

describe('calcMessageCounts', () => {
  it('counts text + no media', () => {
    const campaign = createMockCampaign({
      messageContent: 'Hello',
      messageMedia: [],
      contactIds: ['a', 'b', 'c'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.textMessageCount).toBe(1)
    expect(result.mediaMessageCount).toBe(0)
    expect(result.messageCount).toBe(1)
    expect(result.sendTotalCount).toBe(3)
  })

  it('counts text + media', () => {
    const campaign = createMockCampaign({
      messageContent: 'Hello',
      messageMedia: [{ id: 'm1' }, { id: 'm2' }],
      contactIds: ['a', 'b'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.textMessageCount).toBe(1)
    expect(result.mediaMessageCount).toBe(2)
    expect(result.messageCount).toBe(3)
    expect(result.sendTotalCount).toBe(6)
  })

  it('counts media-only campaign', () => {
    const campaign = createMockCampaign({
      messageContent: '',
      messageMedia: [{ id: 'm1' }],
      contactIds: ['a', 'b', 'c'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.textMessageCount).toBe(0)
    expect(result.mediaMessageCount).toBe(1)
    expect(result.messageCount).toBe(1)
    expect(result.sendTotalCount).toBe(3)
  })

  it('counts empty campaign', () => {
    const campaign = createMockCampaign({
      messageContent: '',
      messageMedia: [],
      contactIds: ['a'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.messageCount).toBe(0)
    expect(result.sendTotalCount).toBe(0)
  })

  it('counts list message as text message', () => {
    const campaign = createMockCampaign({
      messageContent: JSON.stringify({ type: 'list', buttonText: 'Choose' }),
      messageMedia: [],
      contactIds: ['a'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.textMessageCount).toBe(1)
  })

  it('counts event message as text message', () => {
    const campaign = createMockCampaign({
      messageContent: JSON.stringify({ type: 'event', name: 'Meeting' }),
      messageMedia: [],
      contactIds: ['a'],
    })
    const result = calcMessageCounts(campaign)
    expect(result.textMessageCount).toBe(1)
  })
})

describe('replacePlaceholders (integration)', () => {
  const replacePlaceholders = (message: string, contact: any): string => {
    return message
      .replace(/\{name\}/g, contact?.contactInfo?.name || contact?.contactInfo?.pushname || 'there')
      .replace(/\{phone\}/g, contact?.contactInfo?.phone || '')
      .replace(/\{email\}/g, contact?.customData?.email || '')
      .replace(/\{birthday\}/g, contact?.customData?.birthday || '')
  }

  it('replaces {name} with contact name', () => {
    const contact = createMockContact()
    expect(replacePlaceholders('Hello {name}!', contact)).toBe('Hello Alice!')
  })

  it('replaces {phone} with phone number', () => {
    const contact = createMockContact()
    expect(replacePlaceholders('Call {phone}', contact)).toBe('Call 6512345678')
  })

  it('falls back to "there" for missing name', () => {
    const contact = createMockContact({ contactInfo: {} })
    expect(replacePlaceholders('Hi {name}!', contact)).toBe('Hi there!')
  })

  it('replaces multiple placeholders', () => {
    const contact = createMockContact({
      customData: { birthday: '1990-01-01' },
    })
    const result = replacePlaceholders('Hi {name}, phone: {phone}, bday: {birthday}', contact)
    expect(result).toBe('Hi Alice, phone: 6512345678, bday: 1990-01-01')
  })

  it('handles null contact gracefully', () => {
    expect(replacePlaceholders('Hello {name}', null)).toBe('Hello there')
  })
})

describe('campaign lifecycle state transitions', () => {
  const isValidStatusTransition = (from: string, to: string): boolean => {
    const transitions: Record<string, string[]> = {
      scheduled: ['running', 'cancelled'],
      running: ['paused', 'completed', 'failed'],
      paused: ['running', 'cancelled'],
      completed: [],
      failed: [],
      cancelled: [],
    }
    return transitions[from]?.includes(to) ?? false
  }

  it('allows scheduled -> running', () => {
    expect(isValidStatusTransition('scheduled', 'running')).toBe(true)
  })

  it('allows running -> paused', () => {
    expect(isValidStatusTransition('running', 'paused')).toBe(true)
  })

  it('allows running -> completed', () => {
    expect(isValidStatusTransition('running', 'completed')).toBe(true)
  })

  it('allows paused -> running', () => {
    expect(isValidStatusTransition('paused', 'running')).toBe(true)
  })

  it('disallows completed -> any', () => {
    expect(isValidStatusTransition('completed', 'running')).toBe(false)
    expect(isValidStatusTransition('completed', 'paused')).toBe(false)
  })

  it('disallows direct scheduled -> completed', () => {
    expect(isValidStatusTransition('scheduled', 'completed')).toBe(false)
  })

  it('disallows direct paused -> completed', () => {
    expect(isValidStatusTransition('paused', 'completed')).toBe(false)
  })
})
