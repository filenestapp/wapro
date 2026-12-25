import { describe, expect, it } from 'vitest'
import { buildTagCatalog } from '../../../src/pages/BulkMessage/utils/recipientFilters'

describe('bulk-send recipient filters', () => {
  const contacts = [
    { id: 'a', customData: { customTags: ['VIP', 'Lead'] } },
    { id: 'b', customData: { customTags: 'Lead' } },
    { id: 'c', customData: { customTags: ['Old', 'Old'] } },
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
})
