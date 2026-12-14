import { describe, it, expect } from 'vitest'

const diffContactInfo = (
  keys: string[],
  existingContact: Record<string, any>,
  newContact: Record<string, any>
): boolean => {
  for (const key of keys) {
    if (key === 'id') continue
    if (key === 'profilePicThumb') continue
    if (key === 'labels') {
      if (compareStringArrays(existingContact.labels || [], newContact.labels || [])) {
        continue
      }
      return true
    }
    if (existingContact[key] !== newContact[key]) {
      return true
    }
  }
  return false
}

const compareStringArrays = (arr1: string[], arr2: string[]): boolean => {
  if (arr1.length !== arr2.length) return false
  const set1 = new Set(arr1)
  const set2 = new Set(arr2)
  if (set1.size !== set2.size) return false
  for (const item of set1) {
    if (!set2.has(item)) return false
  }
  return true
}

describe('compareStringArrays', () => {
  it('returns true for identical arrays', () => {
    expect(compareStringArrays(['a', 'b'], ['a', 'b'])).toBe(true)
  })

  it('returns true for same elements different order', () => {
    expect(compareStringArrays(['b', 'a'], ['a', 'b'])).toBe(true)
  })

  it('returns false for different lengths', () => {
    expect(compareStringArrays(['a'], ['a', 'b'])).toBe(false)
  })

  it('returns false for same length different elements', () => {
    expect(compareStringArrays(['a', 'b'], ['a', 'c'])).toBe(false)
  })

  it('returns true for empty arrays', () => {
    expect(compareStringArrays([], [])).toBe(true)
  })

  it('returns false for different lengths due to duplicates', () => {
    expect(compareStringArrays(['a', 'a'], ['a'])).toBe(false)
  })

  it('returns false when lengths differ even if unique elements match', () => {
    expect(compareStringArrays(['a', 'a', 'b'], ['a', 'b'])).toBe(false)
  })
})

describe('diffContactInfo', () => {
  const keys = ['id', 'name', 'phone', 'profilePicThumb', 'labels']

  it('returns false for identical contacts', () => {
    const c = { id: '1', name: 'Alice', phone: '123', profilePicThumb: 'img', labels: [] }
    expect(diffContactInfo(keys, c, { ...c })).toBe(false)
  })

  it('skips id comparison', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', labels: [] }
    const c2 = { id: '2', name: 'Alice', phone: '123', labels: [] }
    expect(diffContactInfo(keys, c1, c2)).toBe(false)
  })

  it('skips profilePicThumb comparison', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', profilePicThumb: 'old', labels: [] }
    const c2 = { id: '1', name: 'Alice', phone: '123', profilePicThumb: 'new', labels: [] }
    expect(diffContactInfo(keys, c1, c2)).toBe(false)
  })

  it('detects name change', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', labels: [] }
    const c2 = { id: '1', name: 'Bob', phone: '123', labels: [] }
    expect(diffContactInfo(keys, c1, c2)).toBe(true)
  })

  it('detects phone change', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', labels: [] }
    const c2 = { id: '1', name: 'Alice', phone: '456', labels: [] }
    expect(diffContactInfo(keys, c1, c2)).toBe(true)
  })

  it('detects labels change', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', labels: ['VIP'] }
    const c2 = { id: '1', name: 'Alice', phone: '123', labels: ['VIP', 'New'] }
    expect(diffContactInfo(keys, c1, c2)).toBe(true)
  })

  it('returns false when labels are the same', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123', labels: ['VIP', 'New'] }
    const c2 = { id: '1', name: 'Alice', phone: '123', labels: ['New', 'VIP'] }
    expect(diffContactInfo(keys, c1, c2)).toBe(false)
  })

  it('returns false when both labels default to empty', () => {
    const c1 = { id: '1', name: 'Alice', phone: '123' }
    const c2 = { id: '1', name: 'Alice', phone: '123' }
    expect(diffContactInfo(keys, c1, c2)).toBe(false)
  })
})
