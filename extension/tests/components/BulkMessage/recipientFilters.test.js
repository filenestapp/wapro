import { describe, expect, it } from 'vitest'
import { buildTagCatalog, hasAnyLabel } from '../../../src/pages/BulkMessage/utils/recipientFilters'

describe('bulk-send recipient filters', () => {
  const contacts = [
    { id: 'a', customData: { customTags: ['VIP', 'Lead'] }, contactInfo: { labels: ['1'] } },
    { id: 'b', customData: { customTags: 'Lead' }, contactInfo: { labels: [{ id: 2 }] } },
    { id: 'c', customData: { customTags: ['Old', 'Old'] }, contactInfo: {} },
    { id: 'd' },
  ]

  it('keeps saved tags even when no contact uses them, then adds tags seen on contacts', () => {
    expect(buildTagCatalog(['Lead', 'Unused', 'Lead'], contacts)).toEqual([
      { name: 'Lead', count: 2 },
      { name: 'Unused', count: 0 },
      { name: 'Old', count: 1 },
      { name: 'VIP', count: 1 },
    ])
    expect(buildTagCatalog(undefined, [])).toEqual([])
  })

  it('matches labels whether ids are strings, numbers or objects', () => {
    expect(hasAnyLabel(contacts[0], [])).toBe(true)
    expect(hasAnyLabel(contacts[0], [1])).toBe(true)
    expect(hasAnyLabel(contacts[1], ['2'])).toBe(true)
    expect(hasAnyLabel(contacts[1], ['1'])).toBe(false)
    expect(hasAnyLabel(contacts[2], ['1'])).toBe(false)
    expect(hasAnyLabel(contacts[3], ['1'])).toBe(false)
  })
})
