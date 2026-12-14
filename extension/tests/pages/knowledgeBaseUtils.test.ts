import { describe, it, expect } from 'vitest'
import {
  checkTimeRulesOverlap,
  formatDaysOfWeek,
  formatTimeRange,
  getLanguageName,
} from '../../src/pages/KnowledgeBase/utils/timeUtils'

const t = (key: string) => key

describe('checkTimeRulesOverlap', () => {
  describe('non-overlapping rules', () => {
    it('returns false when rules are on different days', () => {
      const rule1 = { startTime: '09:00', endTime: '12:00', daysOfWeek: [1, 2, 3] }
      const rule2 = { startTime: '09:00', endTime: '12:00', daysOfWeek: [4, 5] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
    })

    it('returns false when rules are on the same day but non-overlapping times', () => {
      const rule1 = { startTime: '09:00', endTime: '12:00', daysOfWeek: [1] }
      const rule2 = { startTime: '13:00', endTime: '17:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
    })

    it('returns false for adjacent time ranges (end == start is not overlap)', () => {
      const rule1 = { startTime: '09:00', endTime: '12:00', daysOfWeek: [1] }
      const rule2 = { startTime: '12:00', endTime: '15:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
    })

    it('returns false when only one day overlaps but times do not', () => {
      const rule1 = { startTime: '08:00', endTime: '10:00', daysOfWeek: [1, 3, 5] }
      const rule2 = { startTime: '14:00', endTime: '18:00', daysOfWeek: [1, 2, 4] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
    })
  })

  describe('overlapping rules', () => {
    it('returns true for identical rules', () => {
      const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
      expect(checkTimeRulesOverlap(rule, rule)).toBe(true)
    })

    it('returns true when one rule is fully contained within another', () => {
      const rule1 = { startTime: '08:00', endTime: '18:00', daysOfWeek: [1] }
      const rule2 = { startTime: '10:00', endTime: '14:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true for partial time overlap on same day', () => {
      const rule1 = { startTime: '09:00', endTime: '13:00', daysOfWeek: [1] }
      const rule2 = { startTime: '11:00', endTime: '15:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when overlapping on at least one shared day', () => {
      const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
      const rule2 = { startTime: '10:00', endTime: '14:00', daysOfWeek: [3, 4, 5] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })
  })

  describe('midnight-spanning rules', () => {
    it('returns true when both rules span midnight', () => {
      const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
      const rule2 = { startTime: '23:00', endTime: '05:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when both span midnight even with different time ranges', () => {
      const rule1 = { startTime: '20:00', endTime: '04:00', daysOfWeek: [2] }
      const rule2 = { startTime: '22:00', endTime: '08:00', daysOfWeek: [2] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when rule1 spans midnight and rule2 overlaps the post-midnight part', () => {
      const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
      const rule2 = { startTime: '02:00', endTime: '04:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when rule1 spans midnight and rule2 overlaps the pre-midnight part', () => {
      const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
      const rule2 = { startTime: '23:00', endTime: '23:30', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when rule2 spans midnight and rule1 overlaps the pre-midnight part', () => {
      const rule1 = { startTime: '23:00', endTime: '23:59', daysOfWeek: [1] }
      const rule2 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when rule2 spans midnight and rule1 overlaps the post-midnight part', () => {
      const rule1 = { startTime: '03:00', endTime: '05:00', daysOfWeek: [1] }
      const rule2 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('returns true when midnight-spanning rule overlaps with normal rule at start boundary', () => {
      const rule1 = { startTime: '23:00', endTime: '07:00', daysOfWeek: [1] }
      const rule2 = { startTime: '22:00', endTime: '23:30', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })
  })

  describe('edge cases', () => {
    it('handles single-day rules correctly', () => {
      const rule1 = { startTime: '09:00', endTime: '10:00', daysOfWeek: [0] }
      const rule2 = { startTime: '09:30', endTime: '10:30', daysOfWeek: [0] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })

    it('handles rules spanning the entire day', () => {
      const rule1 = { startTime: '00:00', endTime: '23:59', daysOfWeek: [1] }
      const rule2 = { startTime: '12:00', endTime: '13:00', daysOfWeek: [1] }
      expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
    })
  })
})

describe('formatDaysOfWeek', () => {
  it('returns "everyday" for all 7 days', () => {
    expect(formatDaysOfWeek([0, 1, 2, 3, 4, 5, 6], t)).toBe('everyday')
  })

  it('returns "everyday" regardless of order', () => {
    expect(formatDaysOfWeek([6, 5, 4, 3, 2, 1, 0], t)).toBe('everyday')
  })

  it('returns "weekdays" for Monday through Friday (1-5)', () => {
    expect(formatDaysOfWeek([1, 2, 3, 4, 5], t)).toBe('weekdays')
  })

  it('does not return "weekdays" for a non-standard set of 5 days', () => {
    const result = formatDaysOfWeek([0, 1, 2, 3, 4], t)
    expect(result).not.toBe('weekdays')
    expect(result).toContain('sunday')
  })

  it('returns "weekends" for Saturday and Sunday (0 + 6)', () => {
    expect(formatDaysOfWeek([0, 6], t)).toBe('weekends')
  })

  it('returns "weekends" regardless of order', () => {
    expect(formatDaysOfWeek([6, 0], t)).toBe('weekends')
  })

  it('formats a single day by name', () => {
    expect(formatDaysOfWeek([1], t)).toBe('monday')
  })

  it('formats multiple specific days joined by comma', () => {
    const result = formatDaysOfWeek([1, 3, 5], t)
    expect(result).toBe('monday, wednesday, friday')
  })

  it('uses the translation function for day names', () => {
    const tUpper = (key: string) => key.toUpperCase()
    const result = formatDaysOfWeek([0, 6], tUpper)
    expect(result).toBe('WEEKENDS')
  })

  it('handles Sunday (0) in a custom set', () => {
    const result = formatDaysOfWeek([0, 1], t)
    expect(result).toBe('sunday, monday')
  })

  it('handles Saturday (6) in a custom set', () => {
    const result = formatDaysOfWeek([5, 6], t)
    expect(result).toBe('friday, saturday')
  })
})

describe('formatTimeRange', () => {
  it('returns formatted time range with dash separator', () => {
    expect(formatTimeRange('09:00', '17:00')).toBe('09:00 - 17:00')
  })

  it('handles midnight-spanning ranges', () => {
    expect(formatTimeRange('22:00', '06:00')).toBe('22:00 - 06:00')
  })

  it('handles identical start and end times', () => {
    expect(formatTimeRange('12:00', '12:00')).toBe('12:00 - 12:00')
  })

  it('handles full day range', () => {
    expect(formatTimeRange('00:00', '23:59')).toBe('00:00 - 23:59')
  })
})

describe('getLanguageName', () => {
  const languages = [
    { code: 'en', nativeName: 'English' },
    { code: 'zh', nativeName: '中文' },
    { code: 'es', nativeName: 'Español' },
    { code: 'pt', nativeName: 'Português' },
  ]

  it('returns nativeName when language code is found', () => {
    expect(getLanguageName('en', languages)).toBe('English')
  })

  it('returns nativeName for non-Latin script languages', () => {
    expect(getLanguageName('zh', languages)).toBe('中文')
  })

  it('returns code when language is not found', () => {
    expect(getLanguageName('fr', languages)).toBe('fr')
  })

  it('returns code when languages array is empty', () => {
    expect(getLanguageName('en', [])).toBe('en')
  })

  it('handles code not matching any entry', () => {
    expect(getLanguageName('ja', languages)).toBe('ja')
  })

  it('finds the correct language among multiple entries', () => {
    expect(getLanguageName('es', languages)).toBe('Español')
    expect(getLanguageName('pt', languages)).toBe('Português')
  })
})
