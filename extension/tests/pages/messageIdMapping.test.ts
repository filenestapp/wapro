import { describe, it, expect } from 'vitest'

const isFullId = (id: string): boolean => {
  return id.includes('_') && id.includes('@')
}

const extractShortId = (fullId: string): string => {
  const parts = fullId.split('_')
  return parts.length >= 3 ? parts[2] : fullId
}

describe('MessageIdMappingService - isFullId', () => {
  it('returns true for full serialized ID', () => {
    expect(isFullId('false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid')).toBe(true)
  })

  it('returns true for simple serialized format', () => {
    expect(isFullId('true_12345_67890@c.us')).toBe(true)
  })

  it('returns false for short ID (no underscore)', () => {
    expect(isFullId('2A9A05F08DED242E613C')).toBe(false)
  })

  it('returns false for ID with only underscore (no @)', () => {
    expect(isFullId('abc_def')).toBe(false)
  })

  it('returns false for ID with only @ (no underscore)', () => {
    expect(isFullId('abc@c.us')).toBe(false)
  })

  it('returns false for empty string', () => {
    expect(isFullId('')).toBe(false)
  })
})

describe('MessageIdMappingService - extractShortId', () => {
  it('extracts short ID from full serialized format', () => {
    expect(extractShortId('false_120363303465009506@g.us_2A9A05F08DED242E613C_2920577765551@lid'))
      .toBe('2A9A05F08DED242E613C')
  })

  it('extracts short ID from 3-part format', () => {
    expect(extractShortId('true_12345_67890@c.us')).toBe('67890@c.us')
  })

  it('returns full ID when less than 3 parts', () => {
    expect(extractShortId('only_two')).toBe('only_two')
  })

  it('returns full ID when no underscores', () => {
    expect(extractShortId('2A9A05F08DED242E613C')).toBe('2A9A05F08DED242E613C')
  })

  it('handles 4-part ID (returns 3rd part)', () => {
    expect(extractShortId('a_b_c_d')).toBe('c')
  })
})
