import { describe, it, expect } from 'vitest'
import {
  getHolidayByDate,
  getHolidaysByYear,
  getWorkdayType,
  getConfiguredYears,
  getSpecialHolidaysByYear,
} from '../../src/utils/singaporeHolidays'

describe('getHolidayByDate', () => {
  it('finds New Year Day', () => {
    const holiday = getHolidayByDate(2025, 1, 1)
    expect(holiday).not.toBeNull()
    expect(holiday!.name).toBe("New Year's Day")
  })

  it('finds National Day', () => {
    const holiday = getHolidayByDate(2025, 8, 9)
    expect(holiday).not.toBeNull()
    expect(holiday!.name).toBe('National Day')
  })

  it('finds Christmas', () => {
    const holiday = getHolidayByDate(2025, 12, 25)
    expect(holiday).not.toBeNull()
    expect(holiday!.name).toBe('Christmas Day')
  })

  it('finds Hari Raya Puasa (special holiday 2025)', () => {
    const holiday = getHolidayByDate(2025, 3, 31)
    expect(holiday).not.toBeNull()
    expect(holiday!.name).toBe('Hari Raya Puasa')
  })

  it('returns null for non-holiday', () => {
    expect(getHolidayByDate(2025, 3, 15)).toBeNull()
  })

  it('returns null for normal weekday', () => {
    expect(getHolidayByDate(2025, 2, 10)).toBeNull()
  })
})

describe('getHolidaysByYear', () => {
  it('returns holidays for 2025', () => {
    const holidays = getHolidaysByYear(2025)
    expect(holidays.length).toBeGreaterThan(0)
    // Fixed holidays + special holidays
    expect(holidays.length).toBeGreaterThanOrEqual(8)
  })

  it('holidays are sorted by date', () => {
    const holidays = getHolidaysByYear(2025)
    for (let i = 1; i < holidays.length; i++) {
      expect(holidays[i].date.getTime()).toBeGreaterThanOrEqual(holidays[i - 1].date.getTime())
    }
  })

  it('each holiday has required fields', () => {
    const holidays = getHolidaysByYear(2025)
    for (const h of holidays) {
      expect(h).toHaveProperty('name')
      expect(h).toHaveProperty('nameZh')
      expect(h).toHaveProperty('date')
      expect(h).toHaveProperty('dateString')
    }
  })
})

describe('getWorkdayType', () => {
  it('returns weekend for Sunday', () => {
    // 2025-01-05 is a Sunday
    expect(getWorkdayType(new Date(2025, 0, 5))).toBe('weekend')
  })

  it('returns weekend for Saturday', () => {
    // 2025-01-04 is a Saturday
    expect(getWorkdayType(new Date(2025, 0, 4))).toBe('weekend')
  })

  it('returns public_holiday for known holiday', () => {
    // 2025-01-01 is New Year's Day (Wednesday)
    expect(getWorkdayType(new Date(2025, 0, 1))).toBe('public_holiday')
  })

  it('returns workday for normal weekday', () => {
    // 2025-01-06 is a Monday (not a holiday)
    expect(getWorkdayType(new Date(2025, 0, 6))).toBe('workday')
  })

  it('returns weekend for National Day on Saturday (weekend check runs first)', () => {
    // 2025-08-09 is a Saturday - getWorkdayType checks weekend before holiday
    expect(getWorkdayType(new Date(2025, 7, 9))).toBe('weekend')
  })
})

describe('getConfiguredYears', () => {
  it('returns array of years', () => {
    const years = getConfiguredYears()
    expect(Array.isArray(years)).toBe(true)
    expect(years).toContain(2025)
    expect(years).toContain(2026)
  })
})

describe('getSpecialHolidaysByYear', () => {
  it('returns holidays for configured year', () => {
    const holidays = getSpecialHolidaysByYear(2025)
    expect(holidays.length).toBeGreaterThan(0)
  })

  it('returns empty for unconfigured year', () => {
    const holidays = getSpecialHolidaysByYear(1999)
    expect(holidays).toHaveLength(0)
  })
})
