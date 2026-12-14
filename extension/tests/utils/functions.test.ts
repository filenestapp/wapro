import { describe, it, expect, vi } from 'vitest'
import {
  DefaultCustomData,
  GetDisplayNameFromContact,
  isBirthdayToday,
  isBirthdayThisWeek,
  isBirthdayThisMonth,
  getDaysUntilBirthday,
  parseRelativeTimeToComponents,
  generateRelativeTimeString,
  parseRelativeTime,
  hasPlaceholders,
  replacePlaceholders,
  parseContent,
  isJsonMessage,
  getMessageType,
  selectRandomText,
  getRelativeTimeInMinutes,
} from '../../src/utils/functions'

describe('DefaultCustomData', () => {
  it('returns object with expected keys and default values', () => {
    const data = DefaultCustomData()
    expect(data).toEqual({
      email: '',
      customTags: [],
      notes: '',
      linkId: '',
      language: '',
      lastMessage: '',
      lastMessageTimestamp: 0,
      functions: expect.any(Array),
    })
  })
})

describe('GetDisplayNameFromContact', () => {
  it('returns defaultName for undefined contact', () => {
    expect(GetDisplayNameFromContact(undefined, 'Dear')).toBe('Dear')
  })

  it('returns "unknown" by default', () => {
    expect(GetDisplayNameFromContact(undefined)).toBe('unknown')
  })

  it('prefers verifiedName', () => {
    expect(GetDisplayNameFromContact({ verifiedName: 'Verified', name: 'Name' } as any)).toBe('Verified')
  })

  it('falls back to name', () => {
    expect(GetDisplayNameFromContact({ name: 'John' } as any)).toBe('John')
  })

  it('falls back to pushname', () => {
    expect(GetDisplayNameFromContact({ pushname: 'Push' } as any)).toBe('Push')
  })

  it('falls back to shortName', () => {
    expect(GetDisplayNameFromContact({ shortName: 'Short' } as any)).toBe('Short')
  })

  it('falls back to notifyName', () => {
    expect(GetDisplayNameFromContact({ notifyName: 'Notify' } as any)).toBe('Notify')
  })

  it('falls back to phone', () => {
    expect(GetDisplayNameFromContact({ phone: '+651234' } as any)).toBe('+651234')
  })

  it('skips empty string fields', () => {
    expect(GetDisplayNameFromContact({ verifiedName: '', name: '', pushname: 'Real' } as any)).toBe('Real')
  })
})

describe('Birthday functions', () => {
  describe('isBirthdayToday', () => {
    it('returns false for undefined', () => {
      expect(isBirthdayToday(undefined)).toBe(false)
    })

    it('returns true when birthday is today', () => {
      const today = new Date().toISOString()
      expect(isBirthdayToday(today)).toBe(true)
    })

    it('returns false for different day', () => {
      expect(isBirthdayToday('2000-01-01')).toBe(new Date().getMonth() === 0 && new Date().getDate() === 1)
    })
  })

  describe('isBirthdayThisMonth', () => {
    it('returns false for undefined', () => {
      expect(isBirthdayThisMonth(undefined)).toBe(false)
    })

    it('returns true when same month', () => {
      const currentMonth = new Date().getMonth()
      const date = new Date(2000, currentMonth, 15).toISOString()
      expect(isBirthdayThisMonth(date)).toBe(true)
    })

    it('returns false for different month', () => {
      const currentMonth = new Date().getMonth()
      const otherMonth = (currentMonth + 6) % 12
      const date = new Date(2000, otherMonth, 15).toISOString()
      expect(isBirthdayThisMonth(date)).toBe(false)
    })
  })

  describe('getDaysUntilBirthday', () => {
    it('returns Infinity for undefined', () => {
      expect(getDaysUntilBirthday(undefined)).toBe(Infinity)
    })

    it('returns 0 when birthday is today', () => {
      const today = new Date()
      const date = new Date(2000, today.getMonth(), today.getDate()).toISOString()
      expect(getDaysUntilBirthday(date)).toBe(0)
    })

    it('returns positive number for future birthday', () => {
      const result = getDaysUntilBirthday(new Date(2000, 11, 25).toISOString())
      expect(result).toBeGreaterThanOrEqual(0)
      expect(result).toBeLessThanOrEqual(366)
    })
  })

  describe('isBirthdayThisWeek', () => {
    it('returns false for undefined', () => {
      expect(isBirthdayThisWeek(undefined)).toBe(false)
    })

    it('returns true when birthday is today', () => {
      const today = new Date().toISOString()
      expect(isBirthdayThisWeek(today)).toBe(true)
    })
  })
})

describe('parseRelativeTimeToComponents', () => {
  it('returns null for empty string', () => {
    expect(parseRelativeTimeToComponents('')).toBeNull()
  })

  it('parses TODAY+3', () => {
    expect(parseRelativeTimeToComponents('TODAY+3')).toEqual({
      base: 'TODAY',
      offset: '3',
      unit: 'D',
    })
  })

  it('parses NOW+2H', () => {
    expect(parseRelativeTimeToComponents('NOW+2H')).toEqual({
      base: 'NOW',
      offset: '2',
      unit: 'H',
    })
  })

  it('parses START-1DAY', () => {
    expect(parseRelativeTimeToComponents('START-1DAY')).toEqual({
      base: 'START',
      offset: '1',
      unit: 'D',
    })
  })

  it('parses case-insensitively', () => {
    expect(parseRelativeTimeToComponents('today+5d')).toEqual({
      base: 'TODAY',
      offset: '5',
      unit: 'D',
    })
  })

  it('returns null for invalid format', () => {
    expect(parseRelativeTimeToComponents('invalid')).toBeNull()
  })

  it('defaults unit to D when omitted', () => {
    expect(parseRelativeTimeToComponents('TODAY+3')).toEqual({
      base: 'TODAY',
      offset: '3',
      unit: 'D',
    })
  })
})

describe('generateRelativeTimeString', () => {
  it('returns empty for missing components', () => {
    expect(generateRelativeTimeString(null as any)).toBe('')
  })

  it('generates correct string', () => {
    expect(generateRelativeTimeString({ base: 'TODAY', offset: '3', unit: 'D' })).toBe('TODAY+3D')
  })

  it('adds + sign when missing', () => {
    expect(generateRelativeTimeString({ base: 'NOW', offset: '2', unit: 'H' })).toBe('NOW+2H')
  })

  it('preserves negative offset', () => {
    expect(generateRelativeTimeString({ base: 'START', offset: '-1', unit: 'D' })).toBe('START-1D')
  })
})

describe('parseRelativeTime', () => {
  it('returns empty string for empty input', () => {
    expect(parseRelativeTime('')).toBe('')
  })

  it('returns valid datetime-local as-is', () => {
    expect(parseRelativeTime('2024-06-15T09:00')).toBe('2024-06-15T09:00')
  })

  it('parses NOW+0H to current time', () => {
    const result = parseRelativeTime('NOW+0H')
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  })

  it('returns original string for unrecognized format', () => {
    expect(parseRelativeTime('some random text')).toBe('some random text')
  })
})

describe('getRelativeTimeInMinutes', () => {
  it('converts hours', () => {
    expect(getRelativeTimeInMinutes({ base: 'NOW', offset: '2', unit: 'H' })).toBe(2)
  })

  it('converts minutes', () => {
    expect(getRelativeTimeInMinutes({ base: 'NOW', offset: '60', unit: 'M' })).toBe(1)
  })

  it('converts days', () => {
    expect(getRelativeTimeInMinutes({ base: 'NOW', offset: '1', unit: 'D' })).toBe(24)
  })
})

describe('hasPlaceholders', () => {
  it('returns false for empty string', () => {
    expect(hasPlaceholders('')).toBe(false)
  })

  it('returns true when placeholder present', () => {
    expect(hasPlaceholders('Hello {name}!')).toBe(true)
  })

  it('detects multiple placeholders', () => {
    expect(hasPlaceholders('{name} {phone}')).toBe(true)
  })

  it('returns false for no placeholders', () => {
    expect(hasPlaceholders('Hello World')).toBe(false)
  })

  it('detects all placeholder types', () => {
    expect(hasPlaceholders('{name}')).toBe(true)
    expect(hasPlaceholders('{phone}')).toBe(true)
    expect(hasPlaceholders('{email}')).toBe(true)
    expect(hasPlaceholders('{date}')).toBe(true)
    expect(hasPlaceholders('{time}')).toBe(true)
  })
})

describe('replacePlaceholders', () => {
  it('returns message as-is for empty inputs', () => {
    expect(replacePlaceholders('', undefined)).toBe('')
  })

  it('replaces {name} with contact display name', () => {
    const contact = { contactInfo: { name: 'Alice' }, id: 'alice@c.us', customData: {} } as any
    expect(replacePlaceholders('Hi {name}', contact)).toBe('Hi Alice')
  })

  it('replaces {phone} with contact phone', () => {
    const contact = { contactInfo: { phone: '+651234', formattedPhone: '+651234' }, id: '651234@c.us', customData: {} } as any
    expect(replacePlaceholders('Call {phone}', contact)).toBe('Call +651234')
  })

  it('replaces {email} with custom data email', () => {
    const contact = { contactInfo: {}, customData: { email: 'test@test.com' }, id: 'test@c.us' } as any
    expect(replacePlaceholders('Email {email}', contact)).toBe('Email test@test.com')
  })
})

describe('parseContent', () => {
  it('returns text type for empty content', () => {
    expect(parseContent('')).toEqual({ type: 'text', content: '' })
  })

  it('returns text type for plain text', () => {
    expect(parseContent('Hello')).toEqual({ type: 'text', content: 'Hello' })
  })

  it('returns random-text type for JSON array', () => {
    expect(parseContent('["Hi","Hello"]')).toEqual({
      type: 'random-text',
      content: ['Hi', 'Hello'],
    })
  })

  it('returns event type for event message', () => {
    const content = JSON.stringify({ messageType: 'event', name: 'Party', startTime: '10:00' })
    const result = parseContent(content)
    expect(result.type).toBe('event')
    expect(result.content.name).toBe('Party')
  })

  it('returns media type for media message', () => {
    const content = JSON.stringify({ messageType: 'media', mediaFiles: ['img.png'] })
    const result = parseContent(content)
    expect(result.type).toBe('media')
  })

  it('returns list type for list message', () => {
    const content = JSON.stringify({ messageType: 'list', buttonText: 'Choose', sections: [] })
    const result = parseContent(content)
    expect(result.type).toBe('list')
  })
})

describe('isJsonMessage', () => {
  it('returns false for empty string', () => {
    expect(isJsonMessage('')).toBe(false)
  })

  it('returns false for plain text', () => {
    expect(isJsonMessage('Hello')).toBe(false)
  })

  it('returns true for array of strings', () => {
    expect(isJsonMessage('["Hi","Hello"]')).toBe(true)
  })

  it('returns false for array with non-strings', () => {
    expect(isJsonMessage('[1, 2]')).toBe(false)
  })

  it('returns true for object with messageType', () => {
    // isJsonMessage returns the messageType string for objects with messageType
    const result = isJsonMessage('{"messageType":"event"}')
    expect(result).toBeTruthy()
  })

  it('returns false for plain object without messageType', () => {
    const result = isJsonMessage('{"foo":"bar"}')
    expect(result).toBeFalsy()
  })
})

describe('getMessageType', () => {
  it('returns text for empty', () => {
    expect(getMessageType('')).toBe('text')
  })

  it('returns text for plain text', () => {
    expect(getMessageType('Hello')).toBe('text')
  })

  it('returns random-text for array', () => {
    expect(getMessageType('["a","b"]')).toBe('random-text')
  })

  it('returns event for event message', () => {
    expect(getMessageType('{"messageType":"event"}')).toBe('event')
  })

  it('returns list for list message', () => {
    expect(getMessageType('{"messageType":"list"}')).toBe('list')
  })

  it('returns media for media message', () => {
    expect(getMessageType('{"messageType":"media"}')).toBe('media')
  })
})

describe('selectRandomText', () => {
  it('returns empty for non-array', () => {
    expect(selectRandomText(null as any)).toEqual({ selectedText: '', selectedIndex: -1 })
  })

  it('returns empty for empty array', () => {
    expect(selectRandomText([])).toEqual({ selectedText: '', selectedIndex: -1 })
  })

  it('returns element from array', () => {
    const result = selectRandomText(['A', 'B', 'C'])
    expect(['A', 'B', 'C']).toContain(result.selectedText)
    expect(result.selectedIndex).toBeGreaterThanOrEqual(0)
    expect(result.selectedIndex).toBeLessThan(3)
  })
})
