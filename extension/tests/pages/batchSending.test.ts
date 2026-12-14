import { describe, it, expect } from 'vitest'

const replacePlaceholders = (message: string, contact: any) => {
  if (!message || !contact) return message

  let result = message
  const replacements: Record<string, string> = {
    '{name}': contact.contactInfo?.name || contact.contactInfo?.formattedName || 'there',
    '{phone}': contact.contactInfo?.phone || '',
    '{email}': contact.customData?.email || '',
    '{linkId}': contact.customData?.linkId || '',
    '{birthday}': contact.customData?.birthday || '',
  }

  Object.entries(replacements).forEach(([placeholder, value]) => {
    result = result.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), value)
  })

  return result
}

describe('replacePlaceholders', () => {
  it('replaces {name} with contact name', () => {
    const result = replacePlaceholders('Hello {name}!', { contactInfo: { name: 'John' } })
    expect(result).toBe('Hello John!')
  })

  it('replaces {name} with formattedName when name is missing', () => {
    const result = replacePlaceholders('Hello {name}!', { contactInfo: { formattedName: 'Jane' } })
    expect(result).toBe('Hello Jane!')
  })

  it('replaces {name} with "there" when both name and formattedName are missing', () => {
    const result = replacePlaceholders('Hello {name}!', { contactInfo: {} })
    expect(result).toBe('Hello there!')
  })

  it('replaces {phone} with phone number', () => {
    const result = replacePlaceholders('Call {phone}', { contactInfo: { phone: '12345678' } })
    expect(result).toBe('Call 12345678')
  })

  it('replaces {email} from customData', () => {
    const result = replacePlaceholders('Email: {email}', { customData: { email: 'a@b.com' } })
    expect(result).toBe('Email: a@b.com')
  })

  it('replaces {linkId} from customData', () => {
    const result = replacePlaceholders('Link: {linkId}', { customData: { linkId: 'abc123' } })
    expect(result).toBe('Link: abc123')
  })

  it('replaces {birthday} from customData', () => {
    const result = replacePlaceholders('Bday: {birthday}', { customData: { birthday: '1990-01-01' } })
    expect(result).toBe('Bday: 1990-01-01')
  })

  it('replaces multiple placeholders at once', () => {
    const result = replacePlaceholders('{name} ({phone})', {
      contactInfo: { name: 'John', phone: '1234' },
    })
    expect(result).toBe('John (1234)')
  })

  it('replaces multiple occurrences of same placeholder', () => {
    const result = replacePlaceholders('{name} and {name}', {
      contactInfo: { name: 'Alice' },
    })
    expect(result).toBe('Alice and Alice')
  })

  it('returns message unchanged when no placeholders', () => {
    const result = replacePlaceholders('Hello world!', { contactInfo: { name: 'John' } })
    expect(result).toBe('Hello world!')
  })

  it('replaces missing placeholders with empty string or default', () => {
    const result = replacePlaceholders('{name} {phone}', { contactInfo: {} })
    expect(result).toBe('there ')
  })

  it('returns message for null message', () => {
    expect(replacePlaceholders(null as any, { contactInfo: {} })).toBeNull()
  })

  it('returns message for undefined message', () => {
    expect(replacePlaceholders(undefined as any, { contactInfo: {} })).toBeUndefined()
  })

  it('returns message for null contact', () => {
    expect(replacePlaceholders('Hello {name}', null)).toBe('Hello {name}')
  })

  it('returns message for undefined contact', () => {
    expect(replacePlaceholders('Hello {name}', undefined)).toBe('Hello {name}')
  })

  it('returns empty string unchanged', () => {
    expect(replacePlaceholders('', { contactInfo: { name: 'John' } })).toBe('')
  })
})
