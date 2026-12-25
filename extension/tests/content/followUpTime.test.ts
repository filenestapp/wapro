import { describe, expect, it } from 'vitest'
import { describeTime, timeChoices, toLocalInput } from '../../content/services/chatCompanion/followUpTime'

const words = { today: 'today', tomorrow: 'tomorrow' }
const choices = (now: Date) => timeChoices(now).map(({ key, due }) => `${key} ${toLocalInput(due)}`)

describe('times of a reminder', () => {
  it('offers today, tomorrow, three days and Monday', () => {
    // A Wednesday.
    expect(choices(new Date(2026, 11, 23, 9, 0))).toEqual([
      'companionToday 2026-12-23T18:00', 'companionTomorrow 2026-12-24T10:00',
      'companionInThreeDays 2026-12-26T10:00', 'companionNextMonday 2026-12-28T10:00',
    ])
  })

  it('offers neither a time that is nearly over nor one time twice', () => {
    // A Friday evening: in three days it is Monday.
    expect(choices(new Date(2026, 11, 25, 17, 45))).toEqual(['companionTomorrow 2026-12-26T10:00', 'companionInThreeDays 2026-12-28T10:00'])
    // On a Sunday tomorrow is Monday, on a Monday the next one is meant.
    expect(choices(new Date(2026, 11, 27, 9))).not.toContain('companionNextMonday 2026-12-28T10:00')
    expect(choices(new Date(2026, 11, 28, 9))).toContain('companionNextMonday 2027-01-04T10:00')
  })

  it('writes near days in words and others as a date', () => {
    const now = new Date(2026, 11, 23, 9, 0)
    const text = (due: Date, language = 'en') => describeTime(due, now, language, words)
    expect(text(new Date(2026, 11, 23, 0, 5))).toBe('today 00:05')
    expect(text(new Date(2026, 11, 24, 10))).toBe('tomorrow 10:00')
    expect(text(new Date(2026, 11, 25, 10))).toBe('Fri 10:00')
    expect(text(new Date(2026, 11, 22, 10))).toBe('Dec 22 10:00')
    expect(text(new Date(2027, 0, 4, 10))).toBe('Jan 4, 2027 10:00')
    expect(text(new Date(2026, 11, 30, 10), 'zh')).toBe('12月30日 10:00')
    expect(text(new Date(2026, 11, 30, 10), 'ja')).toBe('12月30日 10:00')
    expect(text(new Date(2026, 11, 30, 10), 'ko')).toBe('12월 30일 10:00')
  })
})
