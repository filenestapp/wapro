import { describe, it, expect } from 'vitest'
import {
  formatAlmanacItems,
  getAlmanacSuggestion,
} from '../../src/utils/almanac'

describe('formatAlmanacItems', () => {
  it('returns default for empty array', () => {
    expect(formatAlmanacItems([])).toBe('无')
  })

  it('returns default for null/undefined', () => {
    expect(formatAlmanacItems(null)).toBe('无')
    expect(formatAlmanacItems(undefined)).toBe('无')
  })

  it('joins items with Chinese comma', () => {
    expect(formatAlmanacItems(['嫁娶', '祭祀', '祈福'])).toBe('嫁娶、祭祀、祈福')
  })

  it('handles single item', () => {
    expect(formatAlmanacItems(['嫁娶'])).toBe('嫁娶')
  })
})

describe('getAlmanacSuggestion', () => {
  it('returns default for null', () => {
    expect(getAlmanacSuggestion(null)).toBe('今日诸事皆宜')
  })

  it('returns default when no suitable/unsuitable', () => {
    expect(getAlmanacSuggestion({ suitable: [], unsuitable: [] })).toBe('今日诸事皆宜')
  })

  it('shows suitable items', () => {
    const result = getAlmanacSuggestion({
      suitable: ['嫁娶', '祭祀', '祈福', '动土'],
      unsuitable: [],
    })
    expect(result).toContain('宜：')
    expect(result).toContain('嫁娶')
    // Only shows first 3
    expect(result).not.toContain('动土')
  })

  it('shows unsuitable items', () => {
    const result = getAlmanacSuggestion({
      suitable: [],
      unsuitable: ['破土', '掘井'],
    })
    expect(result).toContain('忌：')
    expect(result).toContain('破土')
  })

  it('shows both suitable and unsuitable', () => {
    const result = getAlmanacSuggestion({
      suitable: ['嫁娶', '祭祀'],
      unsuitable: ['破土', '掘井'],
    })
    expect(result).toContain('宜：')
    expect(result).toContain('忌：')
    expect(result).toContain('；')
  })
})
