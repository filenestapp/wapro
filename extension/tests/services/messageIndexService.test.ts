import { describe, it, expect } from 'vitest'

const normalizeMessageId = (value: any): string => {
  const rawValue = typeof value === 'string'
    ? value
    : value?._serialized || value?.id?._serialized || value?.id || ''
  const raw = String(rawValue || '').trim()
  if (!raw) return ''

  const withoutTrailingSeparator = raw.replace(/_+$/, '')
  const parts = withoutTrailingSeparator.split('_')
  if ((parts[0] === 'true' || parts[0] === 'false') && parts.length >= 3) {
    return parts[2]
  }

  return withoutTrailingSeparator
}

describe('normalizeMessageId', () => {
  it('returns string directly for simple string input', () => {
    expect(normalizeMessageId('msg_123')).toBe('msg_123')
  })

  it('extracts _serialized from object', () => {
    expect(normalizeMessageId({ _serialized: 'ser_456' })).toBe('ser_456')
  })

  it('extracts id._serialized from nested object', () => {
    expect(normalizeMessageId({ id: { _serialized: 'nested_789' } })).toBe('nested_789')
  })

  it('extracts id from object with id field', () => {
    expect(normalizeMessageId({ id: 'obj_101' })).toBe('obj_101')
  })

  it('returns empty string for null', () => {
    expect(normalizeMessageId(null)).toBe('')
  })

  it('returns empty string for undefined', () => {
    expect(normalizeMessageId(undefined)).toBe('')
  })

  it('returns empty string for empty string', () => {
    expect(normalizeMessageId('')).toBe('')
  })

  it('returns empty string for whitespace-only string', () => {
    expect(normalizeMessageId('   ')).toBe('')
  })

  it('strips trailing underscores', () => {
    expect(normalizeMessageId('msg_123_')).toBe('msg_123')
  })

  it('strips multiple trailing underscores', () => {
    expect(normalizeMessageId('msg_123___')).toBe('msg_123')
  })

  it('extracts message ID from true_ prefix format', () => {
    expect(normalizeMessageId('true_12345_67890@c.us')).toBe('67890@c.us')
  })

  it('extracts message ID from false_ prefix format', () => {
    expect(normalizeMessageId('false_12345_67890@c.us')).toBe('67890@c.us')
  })

  it('does not extract from non-boolean prefix', () => {
    expect(normalizeMessageId('other_12345_67890')).toBe('other_12345_67890')
  })

  it('handles boolean prefix with only 2 parts', () => {
    expect(normalizeMessageId('true_12345')).toBe('true_12345')
  })

  it('trims whitespace from input', () => {
    expect(normalizeMessageId('  msg_123  ')).toBe('msg_123')
  })

  it('handles number input by returning empty string (only string input supported)', () => {
    expect(normalizeMessageId(12345)).toBe('')
  })

  it('handles boolean prefix with serialized object', () => {
    expect(normalizeMessageId({ _serialized: 'true_99_abc123' })).toBe('abc123')
  })
})
