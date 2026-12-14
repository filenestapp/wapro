import { describe, it, expect } from 'vitest'
import {
  parseBoolean,
  parseNumber,
  parseJsonValue,
  parseStringArray,
  normalizeField,
  decodeCsvText,
} from '../../src/utils/configTransfer'

describe('parseBoolean', () => {
  it('returns boolean as-is', () => {
    expect(parseBoolean(true)).toBe(true)
    expect(parseBoolean(false)).toBe(false)
  })

  it('returns fallback for null/empty', () => {
    expect(parseBoolean(null)).toBe(false)
    expect(parseBoolean(undefined)).toBe(false)
    expect(parseBoolean('')).toBe(false)
    expect(parseBoolean(null, true)).toBe(true)
  })

  it('parses truthy strings', () => {
    expect(parseBoolean('true')).toBe(true)
    expect(parseBoolean('1')).toBe(true)
    expect(parseBoolean('yes')).toBe(true)
    expect(parseBoolean('Y')).toBe(true)
  })

  it('parses falsy strings', () => {
    expect(parseBoolean('false')).toBe(false)
    expect(parseBoolean('0')).toBe(false)
    expect(parseBoolean('no')).toBe(false)
    expect(parseBoolean('N')).toBe(false)
  })

  it('returns fallback for unrecognized', () => {
    expect(parseBoolean('maybe', false)).toBe(false)
    expect(parseBoolean('maybe', true)).toBe(true)
  })

  it('handles case-insensitively', () => {
    expect(parseBoolean('TRUE')).toBe(true)
    expect(parseBoolean('False')).toBe(false)
  })
})

describe('parseNumber', () => {
  it('returns number as-is', () => {
    expect(parseNumber(42)).toBe(42)
    expect(parseNumber(0)).toBe(0)
    expect(parseNumber(-1)).toBe(-1)
  })

  it('parses string to number', () => {
    expect(parseNumber('42')).toBe(42)
    expect(parseNumber('3.14')).toBeCloseTo(3.14)
  })

  it('returns fallback for NaN', () => {
    expect(parseNumber('abc')).toBe(0)
    expect(parseNumber('abc', -1)).toBe(-1)
  })

  it('returns fallback for null/undefined', () => {
    expect(parseNumber(null)).toBe(0)
    expect(parseNumber(undefined, 99)).toBe(99)
  })

  it('rejects Infinity', () => {
    expect(parseNumber(Infinity)).toBe(0)
    expect(parseNumber(Infinity, -1)).toBe(-1)
  })
})

describe('parseJsonValue', () => {
  it('returns fallback for null/empty', () => {
    expect(parseJsonValue(null)).toBe(null)
    expect(parseJsonValue(undefined)).toBe(null)
    expect(parseJsonValue('')).toBe(null)
    expect(parseJsonValue(null, 'default')).toBe('default')
  })

  it('returns non-string as-is', () => {
    expect(parseJsonValue(42)).toBe(42)
    expect(parseJsonValue(true)).toBe(true)
  })

  it('parses valid JSON string', () => {
    expect(parseJsonValue('{"a":1}')).toEqual({ a: 1 })
    expect(parseJsonValue('[1,2,3]')).toEqual([1, 2, 3])
    expect(parseJsonValue('"hello"')).toBe('hello')
  })

  it('returns fallback for invalid JSON', () => {
    expect(parseJsonValue('{invalid}', 'fallback')).toBe('fallback')
  })
})

describe('parseStringArray', () => {
  it('returns array items as trimmed strings', () => {
    expect(parseStringArray([' a ', 'b'])).toEqual(['a', 'b'])
  })

  it('filters empty items from array', () => {
    expect(parseStringArray(['a', '', 'b', ' '])).toEqual(['a', 'b'])
  })

  it('parses JSON array string', () => {
    expect(parseStringArray('["a","b"]')).toEqual(['a', 'b'])
  })

  it('splits comma-separated string', () => {
    expect(parseStringArray('a, b, c')).toEqual(['a', 'b', 'c'])
  })

  it('handles empty/null input', () => {
    expect(parseStringArray('')).toEqual([])
    expect(parseStringArray(null)).toEqual([])
  })
})

describe('normalizeField', () => {
  it('returns first matching candidate', () => {
    expect(normalizeField({ name: 'Alice', phone: '123' }, ['email', 'name'])).toBe('Alice')
  })

  it('returns undefined when no match', () => {
    expect(normalizeField({ name: 'Alice' }, ['email', 'phone'])).toBeUndefined()
  })

  it('returns undefined for null row', () => {
    expect(normalizeField(null, ['name'])).toBeUndefined()
  })

  it('returns undefined for empty candidates', () => {
    expect(normalizeField({ name: 'Alice' }, [])).toBeUndefined()
  })

  it('returns value even if falsy (except undefined)', () => {
    expect(normalizeField({ count: 0 }, ['count'])).toBe(0)
    expect(normalizeField({ active: false }, ['active'])).toBe(false)
  })
})

describe('decodeCsvText', () => {
  it('removes a UTF-8 byte order mark', () => {
    const bytes = new TextEncoder().encode('\uFEFFtitle,answer\nHello,World')

    expect(decodeCsvText(bytes)).toBe('title,answer\nHello,World')
  })

  it('decodes GB18030 CSV content exported by legacy Excel', () => {
    const gb18030Bytes = Uint8Array.from([
      0xb1, 0xea, 0xcc, 0xe2, 0x2c, 0xb4, 0xf0, 0xb0, 0xb8,
    ])

    expect(decodeCsvText(gb18030Bytes)).toBe('标题,答案')
  })
})
