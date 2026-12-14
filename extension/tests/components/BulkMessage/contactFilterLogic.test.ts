import { describe, it, expect } from 'vitest'

// ---- Contact filter logic extracted from useContactFilters.js ----

const filterContactsBySearch = (contacts: any[], searchTerm: string): any[] => {
  if (!searchTerm) return contacts
  const term = searchTerm.toLowerCase()
  return contacts.filter(c => {
    const name = (c.contactInfo?.name || c.contactInfo?.pushname || '').toLowerCase()
    const phone = (c.contactInfo?.phone || '')
    return name.includes(term) || phone.includes(term)
  })
}

const filterContactsByTags = (contacts: any[], selectedTags: string[]): any[] => {
  if (!selectedTags || selectedTags.length === 0 || selectedTags.includes('ALL')) return contacts
  return contacts.filter(c =>
    c.customData?.customTags?.some((tag: string) => selectedTags.includes(tag))
  )
}

const filterContactsByLabels = (contacts: any[], selectedLabels: string[]): any[] => {
  if (!selectedLabels || selectedLabels.length === 0) return contacts
  return contacts.filter(c =>
    c.contactInfo?.labels?.some((label: string) => selectedLabels.includes(label))
  )
}

const paginateContacts = (contacts: any[], page: number, perPage: number): any[] => {
  const start = (page - 1) * perPage
  return contacts.slice(start, start + perPage)
}

const toggleContactSelection = (selectedSet: Set<string>, contactId: string): Set<string> => {
  const newSet = new Set(selectedSet)
  if (newSet.has(contactId)) {
    newSet.delete(contactId)
  } else {
    newSet.add(contactId)
  }
  return newSet
}

const selectAllContacts = (contactIds: string[], isSelected: boolean): Set<string> => {
  if (isSelected) return new Set(contactIds)
  return new Set()
}

const applyAllFilters = (
  contacts: any[],
  filters: {
    searchTerm?: string
    selectedTags?: string[]
    selectedLabels?: string[]
    birthdayFilter?: string | null
    showSelectedOnly?: boolean
    selectedContacts?: Set<string>
  }
): any[] => {
  let filtered = contacts

  if (filters.searchTerm) {
    filtered = filterContactsBySearch(filtered, filters.searchTerm)
  }

  if (filters.selectedTags && !filters.selectedTags.includes('ALL')) {
    filtered = filterContactsByTags(filtered, filters.selectedTags)
  }

  if (filters.selectedLabels && filters.selectedLabels.length > 0) {
    filtered = filterContactsByLabels(filtered, filters.selectedLabels)
  }

  if (filters.showSelectedOnly && filters.selectedContacts) {
    filtered = filtered.filter(c => filters.selectedContacts!.has(c.id))
  }

  return filtered
}

// ---- Tests ----

const makeContacts = () => [
  { id: 'a@c.us', contactInfo: { name: 'Alice', phone: '81234567', pushname: 'AliceP', labels: ['Work'] }, customData: { customTags: ['VIP'] } },
  { id: 'b@c.us', contactInfo: { name: 'Bob', phone: '87654321', pushname: 'BobP', labels: ['Personal'] }, customData: { customTags: [] } },
  { id: 'c@c.us', contactInfo: { name: 'Charlie', phone: '81112222', pushname: 'CharlieP', labels: ['Work', 'VIP'] }, customData: { customTags: ['VIP', 'New'] } },
  { id: 'd@c.us', contactInfo: { name: 'David', phone: '82223333', labels: [] }, customData: { customTags: [] } },
]

describe('filterContactsBySearch', () => {
  it('returns all contacts for empty search', () => {
    expect(filterContactsBySearch(makeContacts(), '')).toHaveLength(4)
  })

  it('filters by name (case insensitive)', () => {
    expect(filterContactsBySearch(makeContacts(), 'alice')).toHaveLength(1)
  })

  it('filters by phone', () => {
    expect(filterContactsBySearch(makeContacts(), '8765')).toHaveLength(1)
  })

  it('filters by pushname as name fallback', () => {
    // pushname is only searched if name is empty
    const contacts = [{ id: 'x@c.us', contactInfo: { name: '', phone: '111', pushname: 'CharlieP' }, customData: {} }]
    expect(filterContactsBySearch(contacts, 'charliep')).toHaveLength(1)
  })

  it('returns empty for no match', () => {
    expect(filterContactsBySearch(makeContacts(), 'xyz')).toHaveLength(0)
  })

  it('partial match returns multiple', () => {
    expect(filterContactsBySearch(makeContacts(), '8')).toHaveLength(4)
  })
})

describe('filterContactsByTags', () => {
  it('returns all for ALL tag', () => {
    expect(filterContactsByTags(makeContacts(), ['ALL'])).toHaveLength(4)
  })

  it('returns all for empty tags', () => {
    expect(filterContactsByTags(makeContacts(), [])).toHaveLength(4)
  })

  it('filters by VIP tag', () => {
    expect(filterContactsByTags(makeContacts(), ['VIP'])).toHaveLength(2)
  })

  it('filters by New tag', () => {
    expect(filterContactsByTags(makeContacts(), ['New'])).toHaveLength(1)
  })

  it('matches any of multiple tags', () => {
    expect(filterContactsByTags(makeContacts(), ['VIP', 'New'])).toHaveLength(2)
  })

  it('returns empty for non-existent tag', () => {
    expect(filterContactsByTags(makeContacts(), ['NonExistent'])).toHaveLength(0)
  })
})

describe('filterContactsByLabels', () => {
  it('returns all for empty labels', () => {
    expect(filterContactsByLabels(makeContacts(), [])).toHaveLength(4)
  })

  it('filters by Work label', () => {
    expect(filterContactsByLabels(makeContacts(), ['Work'])).toHaveLength(2)
  })

  it('filters by Personal label', () => {
    expect(filterContactsByLabels(makeContacts(), ['Personal'])).toHaveLength(1)
  })

  it('matches any of multiple labels', () => {
    expect(filterContactsByLabels(makeContacts(), ['Work', 'Personal'])).toHaveLength(3)
  })
})

describe('paginateContacts', () => {
  const contacts = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}` }))

  it('returns first page', () => {
    const page = paginateContacts(contacts, 1, 10)
    expect(page).toHaveLength(10)
    expect(page[0].id).toBe('c0')
  })

  it('returns second page', () => {
    const page = paginateContacts(contacts, 2, 10)
    expect(page).toHaveLength(10)
    expect(page[0].id).toBe('c10')
  })

  it('returns partial last page', () => {
    const page = paginateContacts(contacts, 3, 10)
    expect(page).toHaveLength(5)
    expect(page[0].id).toBe('c20')
  })

  it('returns empty for page beyond range', () => {
    const page = paginateContacts(contacts, 4, 10)
    expect(page).toHaveLength(0)
  })

  it('handles page 1 with fewer items than perPage', () => {
    const small = [{ id: 'a' }, { id: 'b' }]
    expect(paginateContacts(small, 1, 10)).toHaveLength(2)
  })
})

describe('toggleContactSelection', () => {
  it('adds contact to empty set', () => {
    const result = toggleContactSelection(new Set(), 'a@c.us')
    expect(result.has('a@c.us')).toBe(true)
    expect(result.size).toBe(1)
  })

  it('removes contact from set', () => {
    const result = toggleContactSelection(new Set(['a@c.us']), 'a@c.us')
    expect(result.has('a@c.us')).toBe(false)
    expect(result.size).toBe(0)
  })

  it('toggles without affecting other contacts', () => {
    const result = toggleContactSelection(new Set(['a@c.us', 'b@c.us']), 'c@c.us')
    expect(result.has('a@c.us')).toBe(true)
    expect(result.has('b@c.us')).toBe(true)
    expect(result.has('c@c.us')).toBe(true)
  })
})

describe('selectAllContacts', () => {
  it('selects all contacts', () => {
    const ids = ['a@c.us', 'b@c.us', 'c@c.us']
    const result = selectAllContacts(ids, true)
    expect(result.size).toBe(3)
  })

  it('deselects all contacts', () => {
    const result = selectAllContacts(['a@c.us', 'b@c.us'], false)
    expect(result.size).toBe(0)
  })
})

describe('applyAllFilters (integration)', () => {
  it('returns all without filters', () => {
    expect(applyAllFilters(makeContacts(), {})).toHaveLength(4)
  })

  it('chains search + tags', () => {
    const result = applyAllFilters(makeContacts(), {
      searchTerm: '8123',
      selectedTags: ['VIP'],
    })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('a@c.us')
  })

  it('chains search + tags + labels', () => {
    const result = applyAllFilters(makeContacts(), {
      selectedTags: ['VIP'],
      selectedLabels: ['Work'],
    })
    expect(result).toHaveLength(2) // Alice and Charlie have VIP, both have Work label
  })

  it('shows only selected contacts', () => {
    const selected = new Set(['a@c.us', 'c@c.us'])
    const result = applyAllFilters(makeContacts(), {
      showSelectedOnly: true,
      selectedContacts: selected,
    })
    expect(result).toHaveLength(2)
  })

  it('combines all filters', () => {
    const selected = new Set(['a@c.us', 'c@c.us'])
    const result = applyAllFilters(makeContacts(), {
      searchTerm: 'ali',
      selectedTags: ['VIP'],
      showSelectedOnly: true,
      selectedContacts: selected,
    })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('a@c.us')
  })
})
