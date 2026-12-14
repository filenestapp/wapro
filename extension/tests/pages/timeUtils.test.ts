import { describe, it, expect } from 'vitest'

const parseTime = (timeStr: string) => {
  const [hours, minutes] = timeStr.split(':').map(Number)
  return hours * 100 + minutes
}

const checkTimeRulesOverlap = (rule1: any, rule2: any) => {
  const hasOverlappingDays = rule1.daysOfWeek.some((day: number) => rule2.daysOfWeek.includes(day))
  if (!hasOverlappingDays) return false

  const start1 = parseTime(rule1.startTime)
  const end1 = parseTime(rule1.endTime)
  const start2 = parseTime(rule2.startTime)
  const end2 = parseTime(rule2.endTime)

  const spans1 = end1 < start1
  const spans2 = end2 < start2

  if (spans1 && spans2) return true
  if (spans1) return start2 <= end1 || end2 >= start1
  if (spans2) return start1 <= end2 || end1 >= start2
  return start1 < end2 && start2 < end1
}

const isCurrentTimeInRule = (rule: any, now: Date) => {
  const currentDay = now.getDay()
  const currentTime = now.getHours() * 100 + now.getMinutes()

  if (!rule.daysOfWeek.includes(currentDay)) return false

  const startTime = parseTime(rule.startTime)
  const endTime = parseTime(rule.endTime)

  if (endTime < startTime) {
    return currentTime >= startTime || currentTime <= endTime
  }
  return currentTime >= startTime && currentTime <= endTime
}

const formatDaysOfWeek = (daysOfWeek: number[], t: (key: string) => string) => {
  const dayNames = [
    t('sunday'), t('monday'), t('tuesday'), t('wednesday'),
    t('thursday'), t('friday'), t('saturday')
  ]

  if (daysOfWeek.length === 7) return t('everyday')
  if (daysOfWeek.length === 5 && daysOfWeek.every(day => day >= 1 && day <= 5)) {
    return t('weekdays')
  }
  if (daysOfWeek.length === 2 && daysOfWeek.includes(0) && daysOfWeek.includes(6)) {
    return t('weekends')
  }
  return daysOfWeek.map(day => dayNames[day]).join(', ')
}

const formatTimeRange = (startTime: string, endTime: string) => {
  return `${startTime} - ${endTime}`
}

const getLanguageName = (code: string, languages: Array<{ code: string; nativeName: string }>) => {
  const lang = languages.find(l => l.code === code)
  return lang ? lang.nativeName : code
}

describe('checkTimeRulesOverlap', () => {
  it('returns true when rules fully overlap same time same day', () => {
    const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
    const rule2 = { startTime: '10:00', endTime: '16:00', daysOfWeek: [1, 2, 3] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns false when rules have no overlapping days', () => {
    const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
    const rule2 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [4, 5, 6] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns false when rules have same days but non-overlapping times', () => {
    const rule1 = { startTime: '09:00', endTime: '12:00', daysOfWeek: [1] }
    const rule2 = { startTime: '12:00', endTime: '18:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns true when rules overlap at boundaries with inclusive times', () => {
    const rule1 = { startTime: '09:00', endTime: '12:01', daysOfWeek: [1] }
    const rule2 = { startTime: '12:00', endTime: '18:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns true when both rules span midnight', () => {
    const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    const rule2 = { startTime: '23:00', endTime: '05:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns true when rule1 spans midnight and rule2 starts in early morning', () => {
    const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    const rule2 = { startTime: '03:00', endTime: '05:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns true when rule2 spans midnight and rule1 ends after rule2 starts', () => {
    const rule1 = { startTime: '20:00', endTime: '23:00', daysOfWeek: [1] }
    const rule2 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns false when rule1 spans midnight and rule2 is entirely outside', () => {
    const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    const rule2 = { startTime: '07:00', endTime: '21:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns false when rule2 spans midnight and rule1 is entirely outside', () => {
    const rule1 = { startTime: '07:00', endTime: '21:00', daysOfWeek: [1] }
    const rule2 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns true when rules overlap on single shared day', () => {
    const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
    const rule2 = { startTime: '10:00', endTime: '16:00', daysOfWeek: [3, 4, 5] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('returns false with empty daysOfWeek', () => {
    const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [] }
    const rule2 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns false when both have empty daysOfWeek', () => {
    const rule1 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [] }
    const rule2 = { startTime: '09:00', endTime: '17:00', daysOfWeek: [] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(false)
  })

  it('returns true when rule1 spans midnight and rule2 starts at midnight boundary', () => {
    const rule1 = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    const rule2 = { startTime: '00:00', endTime: '04:00', daysOfWeek: [1] }
    expect(checkTimeRulesOverlap(rule1, rule2)).toBe(true)
  })

  it('handles identical rules', () => {
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1, 2, 3] }
    expect(checkTimeRulesOverlap(rule, rule)).toBe(true)
  })
})

describe('isCurrentTimeInRule', () => {
  it('returns true when current time is within rule range', () => {
    const now = new Date(2024, 0, 15, 10, 30)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('returns false when current day is not in rule', () => {
    const now = new Date(2024, 0, 16, 10, 30)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(false)
  })

  it('returns false when current time is before rule start', () => {
    const now = new Date(2024, 0, 15, 8, 0)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(false)
  })

  it('returns false when current time is after rule end', () => {
    const now = new Date(2024, 0, 15, 18, 0)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(false)
  })

  it('returns true at exact start time', () => {
    const now = new Date(2024, 0, 15, 9, 0)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('returns true at exact end time', () => {
    const now = new Date(2024, 0, 15, 17, 0)
    const rule = { startTime: '09:00', endTime: '17:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('handles midnight-spanning rule when current time is after start', () => {
    const now = new Date(2024, 0, 15, 23, 0)
    const rule = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('handles midnight-spanning rule when current time is before end', () => {
    const now = new Date(2024, 0, 15, 3, 0)
    const rule = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('returns false for midnight-spanning rule when time is in gap', () => {
    const now = new Date(2024, 0, 15, 10, 0)
    const rule = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(false)
  })

  it('returns true for rule covering all days of week', () => {
    const now = new Date(2024, 0, 15, 12, 0)
    const rule = { startTime: '00:00', endTime: '23:59', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })

  it('returns false with empty daysOfWeek', () => {
    const now = new Date(2024, 0, 15, 12, 0)
    const rule = { startTime: '00:00', endTime: '23:59', daysOfWeek: [] }
    expect(isCurrentTimeInRule(rule, now)).toBe(false)
  })

  it('handles midnight-spanning rule at exact midnight', () => {
    const now = new Date(2024, 0, 15, 0, 0)
    const rule = { startTime: '22:00', endTime: '06:00', daysOfWeek: [1] }
    expect(isCurrentTimeInRule(rule, now)).toBe(true)
  })
})

describe('formatDaysOfWeek', () => {
  const t = (key: string) => key

  it('returns everyday for all 7 days', () => {
    expect(formatDaysOfWeek([0, 1, 2, 3, 4, 5, 6], t)).toBe('everyday')
  })

  it('returns weekdays for Monday through Friday', () => {
    expect(formatDaysOfWeek([1, 2, 3, 4, 5], t)).toBe('weekdays')
  })

  it('returns weekends for Saturday and Sunday', () => {
    expect(formatDaysOfWeek([0, 6], t)).toBe('weekends')
  })

  it('returns formatted day names for arbitrary days', () => {
    expect(formatDaysOfWeek([1, 3, 5], t)).toBe('monday, wednesday, friday')
  })

  it('returns single day name for one day', () => {
    expect(formatDaysOfWeek([0], t)).toBe('sunday')
  })

  it('returns empty string for empty array', () => {
    expect(formatDaysOfWeek([], t)).toBe('')
  })

  it('does not return weekdays for wrong days even with 5 elements', () => {
    const result = formatDaysOfWeek([0, 1, 2, 3, 4], t)
    expect(result).toBe('sunday, monday, tuesday, wednesday, thursday')
  })

  it('returns weekends regardless of order', () => {
    expect(formatDaysOfWeek([6, 0], t)).toBe('weekends')
  })

  it('handles unordered weekdays that are still weekdays', () => {
    const result = formatDaysOfWeek([5, 3, 1, 4, 2], t)
    expect(result).toBe('weekdays')
  })
})

describe('formatTimeRange', () => {
  it('formats normal time range', () => {
    expect(formatTimeRange('09:00', '17:00')).toBe('09:00 - 17:00')
  })

  it('formats midnight-spanning range', () => {
    expect(formatTimeRange('22:00', '06:00')).toBe('22:00 - 06:00')
  })

  it('formats same start and end time', () => {
    expect(formatTimeRange('12:00', '12:00')).toBe('12:00 - 12:00')
  })

  it('handles empty strings', () => {
    expect(formatTimeRange('', '')).toBe(' - ')
  })

  it('handles boundary times', () => {
    expect(formatTimeRange('00:00', '23:59')).toBe('00:00 - 23:59')
  })
})

describe('getLanguageName', () => {
  const languages = [
    { code: 'en', nativeName: 'English' },
    { code: 'zh', nativeName: '中文' },
    { code: 'ja', nativeName: '日本語' }
  ]

  it('returns native name for known language code', () => {
    expect(getLanguageName('en', languages)).toBe('English')
  })

  it('returns native name for Chinese', () => {
    expect(getLanguageName('zh', languages)).toBe('中文')
  })

  it('returns code for unknown language', () => {
    expect(getLanguageName('fr', languages)).toBe('fr')
  })

  it('returns code for empty languages array', () => {
    expect(getLanguageName('en', [])).toBe('en')
  })

  it('returns code for undefined-like code', () => {
    expect(getLanguageName('', languages)).toBe('')
  })

  it('handles null code by returning it as-is', () => {
    expect(getLanguageName(null as any, languages)).toBe(null)
  })

  it('returns first match when duplicates exist', () => {
    const langs = [
      { code: 'en', nativeName: 'English' },
      { code: 'en', nativeName: 'English (US)' }
    ]
    expect(getLanguageName('en', langs)).toBe('English')
  })
})
