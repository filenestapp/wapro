import { describe, expect, it } from 'vitest'
import { callsFor, countActiveFilters, describeContract, idOf, todosFor } from '../../src/pages/Contacts/contactsModel'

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
    expect(countActiveFilters({ selectedLabel: 0, birthdayFilter: 'today', enableCedFilter: true, showSpamOnly: true })).toBe(4)
  })
})
