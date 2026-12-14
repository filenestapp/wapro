import { describe, it, expect } from 'vitest'
import { createMockCampaign } from '../../helpers/mockFactories'

// ---- Campaign lifecycle logic extracted from services + hooks ----

const normalizePhoneNumber = (phone: string): string | null => {
  const cleaned = String(phone || '').replace(/\D/g, '')
  if (cleaned.length < 8) return null
  if (cleaned.length === 8) return '65' + cleaned
  return cleaned
}

const processCSVText = (text: string): string[][] => {
  const lines = text.trim().split('\n')
  return lines.map(line => {
    const result: string[] = []
    let current = ''
    let inQuotes = false
    for (const char of line) {
      if (char === '"') {
        inQuotes = !inQuotes
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim())
        current = ''
      } else {
        current += char
      }
    }
    result.push(current.trim())
    return result
  })
}

const createCampaignPayload = (
  name: string,
  contactIds: string[],
  messageContent: string,
  messageMedia: any[] = [],
  scheduledAt?: string
) => {
  return {
    name,
    contactIds,
    messageContent,
    messageMedia,
    status: scheduledAt ? 'scheduled' : 'running',
    scheduledAt: scheduledAt || null,
    contactResults: null,
    successCount: 0,
    failedCount: 0,
    createdAt: new Date().toISOString(),
  }
}

const getFilteredContactIds = (
  contacts: any[],
  filters: { search?: string; selectedTags?: string[]; birthdayFilter?: string }
): string[] => {
  let filtered = contacts

  if (filters.search) {
    const term = filters.search.toLowerCase()
    filtered = filtered.filter(c =>
      (c.contactInfo?.name || '').toLowerCase().includes(term) ||
      (c.contactInfo?.phone || '').includes(term)
    )
  }

  if (filters.selectedTags && filters.selectedTags.length > 0) {
    filtered = filtered.filter(c =>
      c.customData?.customTags?.some((tag: string) => filters.selectedTags!.includes(tag))
    )
  }

  return filtered.map(c => c.id)
}

// ---- Tests ----

describe('normalizePhoneNumber (campaign context)', () => {
  it('adds 65 prefix to 8-digit local number', () => {
    expect(normalizePhoneNumber('81234567')).toBe('6581234567')
  })

  it('keeps international number as-is', () => {
    expect(normalizePhoneNumber('6581234567')).toBe('6581234567')
  })

  it('strips non-digits', () => {
    expect(normalizePhoneNumber('65-8123-4567')).toBe('6581234567')
  })

  it('returns null for too-short number', () => {
    expect(normalizePhoneNumber('1234567')).toBeNull()
  })

  it('handles parentheses and spaces', () => {
    expect(normalizePhoneNumber('(65) 8123 4567')).toBe('6581234567')
  })

  it('handles empty string', () => {
    expect(normalizePhoneNumber('')).toBeNull()
  })
})

describe('processCSVText', () => {
  it('parses simple CSV', () => {
    const result = processCSVText('Alice,81234567\nBob,87654321')
    expect(result).toHaveLength(2)
    expect(result[0]).toEqual(['Alice', '81234567'])
    expect(result[1]).toEqual(['Bob', '87654321'])
  })

  it('handles quoted fields', () => {
    const result = processCSVText('"Alice, Bob",81234567')
    expect(result[0]).toEqual(['Alice, Bob', '81234567'])
  })

  it('handles single row', () => {
    const result = processCSVText('Alice,81234567')
    expect(result).toHaveLength(1)
  })

  it('handles empty input', () => {
    const result = processCSVText('')
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual([''])
  })

  it('trims whitespace', () => {
    const result = processCSVText('  Alice  , 81234567  ')
    expect(result[0]).toEqual(['Alice', '81234567'])
  })
})

describe('createCampaignPayload', () => {
  it('creates running campaign without schedule', () => {
    const payload = createCampaignPayload('Test', ['a', 'b'], 'Hello')
    expect(payload.status).toBe('running')
    expect(payload.scheduledAt).toBeNull()
    expect(payload.contactIds).toEqual(['a', 'b'])
    expect(payload.messageContent).toBe('Hello')
  })

  it('creates scheduled campaign with date', () => {
    const payload = createCampaignPayload(
      'Scheduled', ['a'], 'Hi', [], '2025-12-31T10:00:00Z'
    )
    expect(payload.status).toBe('scheduled')
    expect(payload.scheduledAt).toBe('2025-12-31T10:00:00Z')
  })

  it('initializes counters at zero', () => {
    const payload = createCampaignPayload('Test', ['a'], 'Hello')
    expect(payload.successCount).toBe(0)
    expect(payload.failedCount).toBe(0)
    expect(payload.contactResults).toBeNull()
  })

  it('includes media array', () => {
    const media = [{ id: 'm1', data: 'base64...' }]
    const payload = createCampaignPayload('Test', ['a'], 'Hello', media)
    expect(payload.messageMedia).toEqual(media)
  })
})

describe('getFilteredContactIds', () => {
  const contacts = [
    { id: 'a@c.us', contactInfo: { name: 'Alice', phone: '81234567' }, customData: { customTags: ['VIP'] } },
    { id: 'b@c.us', contactInfo: { name: 'Bob', phone: '87654321' }, customData: { customTags: [] } },
    { id: 'c@c.us', contactInfo: { name: 'Charlie', phone: '81112222' }, customData: { customTags: ['VIP', 'New'] } },
  ]

  it('returns all contact IDs without filters', () => {
    const ids = getFilteredContactIds(contacts, {})
    expect(ids).toEqual(['a@c.us', 'b@c.us', 'c@c.us'])
  })

  it('filters by name search', () => {
    const ids = getFilteredContactIds(contacts, { search: 'ali' })
    expect(ids).toEqual(['a@c.us'])
  })

  it('filters by phone search', () => {
    const ids = getFilteredContactIds(contacts, { search: '8765' })
    expect(ids).toEqual(['b@c.us'])
  })

  it('filters by tags', () => {
    const ids = getFilteredContactIds(contacts, { selectedTags: ['VIP'] })
    expect(ids).toEqual(['a@c.us', 'c@c.us'])
  })

  it('combines search and tags', () => {
    const ids = getFilteredContactIds(contacts, { search: 'ali', selectedTags: ['VIP'] })
    expect(ids).toEqual(['a@c.us'])
  })

  it('returns empty when no match', () => {
    const ids = getFilteredContactIds(contacts, { search: 'xyz' })
    expect(ids).toEqual([])
  })
})
