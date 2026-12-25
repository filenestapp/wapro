import { describe, expect, it } from 'vitest'
import { getContractStatus, isContractUrgent } from '../../content/services/ui/contractStatus'

const now = new Date(2026, 11, 15, 10, 0, 0)

describe('contract status in the chat strip', () => {
  it('is empty without a date or with an invalid one', () => {
    expect(getContractStatus(undefined, now)).toEqual({ kind: 'none' })
    expect(getContractStatus('not a date', now)).toEqual({ kind: 'none' })
  })

  it('counts whole calendar days, ignoring the time of day', () => {
    expect(getContractStatus(new Date(2026, 11, 18, 23, 59), now)).toEqual({ kind: 'soon', days: 3 })
    expect(getContractStatus(new Date(2026, 11, 15, 0, 1), now)).toEqual({ kind: 'today' })
    expect(getContractStatus(new Date(2026, 11, 13, 9, 0), now)).toEqual({ kind: 'overdue', days: 2 })
  })

  it('shows a date instead of a count when the end is more than 30 days away', () => {
    expect(getContractStatus(new Date(2027, 1, 1), now)).toEqual({ kind: 'later', date: '2027-02-01' })
  })

  it('marks overdue, today and the next 7 days as urgent', () => {
    expect(isContractUrgent({ kind: 'overdue', days: 1 })).toBe(true)
    expect(isContractUrgent({ kind: 'today' })).toBe(true)
    expect(isContractUrgent({ kind: 'soon', days: 7 })).toBe(true)
    expect(isContractUrgent({ kind: 'soon', days: 8 })).toBe(false)
    expect(isContractUrgent({ kind: 'later', date: '2027-02-01' })).toBe(false)
  })
})
