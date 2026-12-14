import { describe, it, expect } from 'vitest'
import { createMockContact } from '../../helpers/mockFactories'

// ---- Contact sync logic extracted from contactService.ts ----

const diffContactInfo = (
  keys: string[],
  existingContact: Record<string, any>,
  newContact: Record<string, any>
): boolean => {
  for (const key of keys) {
    if (key === 'id') continue
    if (key === 'profilePicThumb') continue
    if (key === 'labels') {
      if (compareStringArrays(existingContact.labels || [], newContact.labels || [])) continue
      return true
    }
    if (existingContact[key] !== newContact[key]) return true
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

const getContactsNeedingSync = (
  existingContacts: any[],
  incomingContacts: any[],
  keys: string[]
): any[] => {
  const existingMap = new Map(existingContacts.map(c => [c.id, c]))
  const needingSync: any[] = []

  for (const incoming of incomingContacts) {
    const existing = existingMap.get(incoming.id)
    if (!existing) {
      needingSync.push(incoming)
      continue
    }
    if (diffContactInfo(keys, existing, incoming)) {
      needingSync.push(incoming)
    }
  }
  return needingSync
}

// ---- Tests ----

describe('getContactsNeedingSync', () => {
  const keys = ['id', 'name', 'phone', 'profilePicThumb', 'labels']

  it('includes new contacts not in existing', () => {
    const existing = [createMockContact({ id: 'a@c.us' })]
    const incoming = [
      createMockContact({ id: 'a@c.us' }),
      createMockContact({ id: 'b@c.us', contactInfo: { name: 'Bob', phone: '87654321' } }),
    ]
    const result = getContactsNeedingSync(existing, incoming, keys)
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('b@c.us')
  })

  it('excludes unchanged contacts', () => {
    const contact = createMockContact({ id: 'a@c.us' })
    const result = getContactsNeedingSync([contact], [contact], keys)
    expect(result).toHaveLength(0)
  })

  it('includes contacts with changed name', () => {
    const existing = { id: 'a@c.us', name: 'Alice', phone: '6512345678', labels: [] }
    const incoming = { id: 'a@c.us', name: 'Alice Updated', phone: '6512345678', labels: [] }
    const result = getContactsNeedingSync([existing], [incoming], keys)
    expect(result).toHaveLength(1)
  })

  it('excludes contacts with only profile pic change', () => {
    const existing = { id: 'a@c.us', name: 'Alice', phone: '6512345678', profilePicThumb: 'old.jpg', labels: [] }
    const incoming = { id: 'a@c.us', name: 'Alice', phone: '6512345678', profilePicThumb: 'new.jpg', labels: [] }
    const result = getContactsNeedingSync([existing], [incoming], keys)
    expect(result).toHaveLength(0)
  })

  it('includes contacts with label changes', () => {
    const existing = { id: 'a@c.us', name: 'Alice', phone: '6512345678', labels: ['VIP'] }
    const incoming = { id: 'a@c.us', name: 'Alice', phone: '6512345678', labels: ['VIP', 'New'] }
    const result = getContactsNeedingSync([existing], [incoming], keys)
    expect(result).toHaveLength(1)
  })

  it('handles empty existing contacts', () => {
    const incoming = [
      createMockContact({ id: 'a@c.us' }),
      createMockContact({ id: 'b@c.us' }),
    ]
    const result = getContactsNeedingSync([], incoming, keys)
    expect(result).toHaveLength(2)
  })

  it('handles empty incoming contacts', () => {
    const existing = [createMockContact({ id: 'a@c.us' })]
    const result = getContactsNeedingSync(existing, [], keys)
    expect(result).toHaveLength(0)
  })
})

describe('contact sync deduplication scenarios', () => {
  it('same labels in different order are not considered changed', () => {
    const keys = ['id', 'labels']
    const existing = { id: 'a', labels: ['VIP', 'New'] }
    const incoming = { id: 'a', labels: ['New', 'VIP'] }
    expect(diffContactInfo(keys, existing, incoming)).toBe(false)
  })

  it('removed label is detected as change', () => {
    const keys = ['id', 'labels']
    const existing = { id: 'a', labels: ['VIP', 'New'] }
    const incoming = { id: 'a', labels: ['VIP'] }
    expect(diffContactInfo(keys, existing, incoming)).toBe(true)
  })

  it('empty labels vs no labels is not a change', () => {
    const keys = ['id', 'labels']
    const existing = { id: 'a' }
    const incoming = { id: 'a', labels: [] }
    expect(diffContactInfo(keys, existing, incoming)).toBe(false)
  })
})
