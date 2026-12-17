import { describe, expect, it } from 'vitest'
import {
  buildLabelCatalog, callsFor, contactLabels, countActiveFilters, describeContract, idOf, labelIdOf, labelsByIdOf, todosFor,
} from '../../src/pages/Contacts/contactsModel'

describe('Contacts page model', () => {
  const now = new Date('2026-12-15T10:00:00')

  it('describes contract end dates and flags urgent ones', () => {
    expect(describeContract(null, now)).toBeNull()
    expect(describeContract('not a date', now)).toBeNull()
    expect(describeContract('2026-12-12', now)).toMatchObject({ key: 'ctContractOverdue', days: 3, urgent: true })
    expect(describeContract('2026-12-15', now)).toMatchObject({ key: 'ctContractToday', days: 0, urgent: true })
    expect(describeContract('2026-12-20', now)).toMatchObject({ key: 'ctContractIn', days: 5, urgent: true })
    expect(describeContract('2027-01-30', now)).toMatchObject({ key: 'ctContractIn', days: 46, urgent: false })
  })

  it('finds calls with a contact, newest first', () => {
    const logs = [
      { id: 'a', remote: '1@c.us', timestamp: '2026-12-10T10:00:00Z' },
      { id: 'b', remote: { _serialized: '1@c.us' }, timestamp: '2026-12-12T10:00:00Z' },
      { id: 'c', remote: '2@c.us', timestamp: '2026-12-13T10:00:00Z' },
    ]
    expect(callsFor(logs, '1@c.us').map((c) => c.id)).toEqual(['b', 'a'])
    expect(idOf(null)).toBe('')
  })

  it('lists open to-dos for a contact, dated ones first', () => {
    const todos = [
      { id: 'x', completed: false, contactIds: ['1@c.us'] },
      { id: 'y', completed: false, contactIds: ['1@c.us'], dueDate: '2026-12-20' },
      { id: 'z', completed: true, contactIds: ['1@c.us'], dueDate: '2026-12-16' },
      { id: 'w', completed: false, contactIds: ['2@c.us'], dueDate: '2026-12-16' },
      { id: 'v', completed: false, contactIds: ['1@c.us'], dueDate: '2026-12-16' },
    ]
    expect(todosFor(todos, '1@c.us').map((t) => t.id)).toEqual(['v', 'y', 'x'])
  })

  it('counts filters that are switched on', () => {
    expect(countActiveFilters({})).toBe(0)
    expect(countActiveFilters({ birthdayFilter: 'today', enableCedFilter: true, showSpamOnly: true })).toBe(3)
    // WhatsApp labels are filtered from their own pill row, not the "More filters" menu.
    expect(countActiveFilters({ selectedLabel: 0 })).toBe(0)
  })

  describe('WhatsApp labels', () => {
    const labels = [
      { id: '1', name: 'New customer', colorHex: '#ff9485' },
      { id: 2, name: 'Paid', colorHex: '#64c4ff' },
      { id: '3', name: 'Unused', colorHex: '#ffd429' },
    ]
    const contacts = [
      { id: 'a@c.us', contactInfo: { labels: ['1', '2'] } },
      { id: 'b@c.us', contactInfo: { labels: [{ id: 2 }, { id: '9', name: 'Legacy', colorHex: '#000000' }] } },
      { id: 'c@c.us', contactInfo: {} },
    ]

    it('reads label ids from strings, numbers and objects', () => {
      expect(labelIdOf('1')).toBe('1')
      expect(labelIdOf(2)).toBe('2')
      expect(labelIdOf({ id: 3 })).toBe('3')
      expect(labelIdOf(null)).toBe('')
    })

    it('resolves a contact\'s labels to names and colours', () => {
      const byId = labelsByIdOf(labels)
      expect(contactLabels(contacts[0], byId)).toEqual([
        { id: '1', name: 'New customer', colorHex: '#ff9485' },
        { id: '2', name: 'Paid', colorHex: '#64c4ff' },
      ])
      expect(contactLabels(contacts[1], byId)[1]).toEqual({ id: '9', name: 'Legacy', colorHex: '#000000' })
      expect(contactLabels(contacts[2], byId)).toEqual([])
    })

    it('lists every WhatsApp label with counts, plus labels only seen on contacts', () => {
      const catalog = buildLabelCatalog(labels, contacts)
      expect(catalog.map((l) => [l.name, l.count])).toEqual([
        ['New customer', 1],
        ['Paid', 2],
        ['Unused', 0],
        ['Legacy', 1],
      ])
      expect(catalog[1].colorHex).toBe('#64c4ff')
      expect(buildLabelCatalog(null, contacts).map((l) => l.name)).toEqual(['1', '2', 'Legacy'])
    })
  })
})
