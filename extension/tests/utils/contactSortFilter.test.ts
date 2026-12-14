import { describe, it, expect } from 'vitest'
import {
  sortContactsByPriority,
  filterContactsByCED,
  getCedFilterOptions,
  processContacts,
} from '../../src/utils/contactSortFilter'

describe('sortContactsByPriority', () => {
  it('sorts pinned contacts first', () => {
    const contacts = [
      { contactInfo: { pin: false }, customData: {} },
      { contactInfo: { pin: true }, customData: {} },
      { contactInfo: { pin: false }, customData: {} },
    ]
    const sorted = sortContactsByPriority(contacts)
    expect(sorted[0].contactInfo.pin).toBe(true)
  })

  it('sorts CED contacts before non-CED', () => {
    const contacts = [
      { contactInfo: {}, customData: {} },
      { contactInfo: {}, customData: { ced: '2025-12-31' } },
    ]
    const sorted = sortContactsByPriority(contacts)
    expect(sorted[0].customData.ced).toBe('2025-12-31')
  })

  it('sorts CED ascending (earlier first)', () => {
    const contacts = [
      { contactInfo: {}, customData: { ced: '2025-12-31' } },
      { contactInfo: {}, customData: { ced: '2025-06-01' } },
    ]
    const sorted = sortContactsByPriority(contacts)
    expect(sorted[0].customData.ced).toBe('2025-06-01')
  })

  it('does not mutate original array', () => {
    const contacts = [
      { contactInfo: { pin: false }, customData: {} },
      { contactInfo: { pin: true }, customData: {} },
    ]
    const sorted = sortContactsByPriority(contacts)
    expect(contacts[0].contactInfo.pin).toBe(false)
    expect(sorted[0].contactInfo.pin).toBe(true)
  })

  it('sorts by preview timestamp descending when no CED', () => {
    const contacts = [
      { contactInfo: {}, customData: { lastMessageTimestamp: 1000 } },
      { contactInfo: {}, customData: { lastMessageTimestamp: 3000 } },
      { contactInfo: {}, customData: { lastMessageTimestamp: 2000 } },
    ]
    const sorted = sortContactsByPriority(contacts)
    expect(sorted[0].customData.lastMessageTimestamp).toBe(3000)
  })
})

describe('filterContactsByCED', () => {
  const futureDate = new Date()
  futureDate.setDate(futureDate.getDate() + 30)
  const farFutureDate = new Date()
  farFutureDate.setDate(farFutureDate.getDate() + 200)
  const pastDate = new Date()
  pastDate.setDate(pastDate.getDate() - 10)

  it('returns all contacts when filter disabled', () => {
    const contacts = [
      { customData: { ced: 'invalid' } },
      { customData: {} },
    ]
    expect(filterContactsByCED(contacts, { enableCedFilter: false })).toHaveLength(2)
  })

  it('filters contacts within CED window', () => {
    const contacts = [
      { customData: { ced: futureDate.toISOString() } },
      { customData: { ced: farFutureDate.toISOString() } },
      { customData: { ced: pastDate.toISOString() } },
      { customData: {} },
    ]
    const filtered = filterContactsByCED(contacts, { enableCedFilter: true, cedFilterDays: 90 })
    expect(filtered).toHaveLength(1)
  })

  it('includes contacts with CED within range', () => {
    const contacts = [
      { customData: { ced: futureDate.toISOString() } },
    ]
    const filtered = filterContactsByCED(contacts, { enableCedFilter: true, cedFilterDays: 90 })
    expect(filtered).toHaveLength(1)
  })

  it('excludes contacts without CED', () => {
    const contacts = [
      { customData: {} },
      { customData: { ced: null } },
    ]
    const filtered = filterContactsByCED(contacts, { enableCedFilter: true, cedFilterDays: 90 })
    expect(filtered).toHaveLength(0)
  })
})

describe('getCedFilterOptions', () => {
  it('returns expected options', () => {
    const options = getCedFilterOptions()
    expect(options.length).toBeGreaterThan(0)
    expect(options[0]).toEqual({ value: 7, label: '7 days' })
    expect(options.find(o => o.value === 90)).toBeDefined()
  })
})

describe('processContacts', () => {
  it('combines filter and sort', () => {
    const futureDate = new Date()
    futureDate.setDate(futureDate.getDate() + 30)

    const contacts = [
      { contactInfo: { pin: true }, customData: { ced: futureDate.toISOString() } },
      { contactInfo: {}, customData: { ced: futureDate.toISOString() } },
      { contactInfo: {}, customData: {} },
    ]
    const result = processContacts(contacts, { enableCedFilter: true, cedFilterDays: 90 })
    expect(result).toHaveLength(2)
    expect(result[0].contactInfo.pin).toBe(true)
  })
})
