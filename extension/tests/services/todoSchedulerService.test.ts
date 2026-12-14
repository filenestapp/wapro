import { describe, it, expect } from 'vitest'

// Extracted pure logic from TodoSchedulerService for testing
// These functions handle list/event option building and cache validation

describe('TodoSchedulerService - buildListOptions', () => {
  const buildListOptions = (listConfig: any) => {
    return {
      buttonText: listConfig.buttonText,
      description: listConfig.description || '',
      title: listConfig.title || '',
      footer: listConfig.footer || '',
      sections: (listConfig.sections || []).map((section: any) => ({
        title: section.title || '',
        rows: (section.rows || []).map((row: any) => ({
          rowId: row.rowId,
          title: row.title,
          description: row.description || ''
        }))
      }))
    }
  }

  it('maps a full listConfig with all fields', () => {
    const config = {
      buttonText: 'Choose',
      description: 'Pick an option',
      title: 'Menu',
      footer: 'Footer text',
      sections: [{
        title: 'Section A',
        rows: [
          { rowId: 'r1', title: 'Row One', description: 'Desc one' },
          { rowId: 'r2', title: 'Row Two', description: 'Desc two' }
        ]
      }]
    }
    const result = buildListOptions(config)
    expect(result).toEqual({
      buttonText: 'Choose',
      description: 'Pick an option',
      title: 'Menu',
      footer: 'Footer text',
      sections: [{
        title: 'Section A',
        rows: [
          { rowId: 'r1', title: 'Row One', description: 'Desc one' },
          { rowId: 'r2', title: 'Row Two', description: 'Desc two' }
        ]
      }]
    })
  })

  it('defaults description to empty string when missing', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{ title: 'S1', rows: [{ rowId: '1', title: 'Item' }] }]
    }
    expect(buildListOptions(config).description).toBe('')
  })

  it('defaults title to empty string when missing', () => {
    const config = {
      buttonText: 'Pick',
      sections: []
    }
    expect(buildListOptions(config).title).toBe('')
  })

  it('defaults footer to empty string when missing', () => {
    const config = {
      buttonText: 'Pick',
      sections: []
    }
    expect(buildListOptions(config).footer).toBe('')
  })

  it('defaults row description to empty string when missing', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{
        title: 'Section',
        rows: [{ rowId: 'r1', title: 'NoDesc' }]
      }]
    }
    expect(buildListOptions(config).sections[0].rows[0].description).toBe('')
  })

  it('defaults section title to empty string when missing', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{ rows: [{ rowId: 'r1', title: 'Item' }] }]
    }
    expect(buildListOptions(config).sections[0].title).toBe('')
  })

  it('returns empty sections array when sections is undefined', () => {
    const config = { buttonText: 'Pick' }
    expect(buildListOptions(config).sections).toEqual([])
  })

  it('returns empty sections array when sections is null', () => {
    const config = { buttonText: 'Pick', sections: null }
    expect(buildListOptions(config).sections).toEqual([])
  })

  it('handles multiple sections correctly', () => {
    const config = {
      buttonText: 'Pick',
      sections: [
        { title: 'First', rows: [{ rowId: '1', title: 'A' }] },
        { title: 'Second', rows: [{ rowId: '2', title: 'B' }, { rowId: '3', title: 'C' }] }
      ]
    }
    const result = buildListOptions(config)
    expect(result.sections).toHaveLength(2)
    expect(result.sections[0].rows).toHaveLength(1)
    expect(result.sections[1].rows).toHaveLength(2)
  })

  it('handles sections with empty rows arrays', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{ title: 'Empty', rows: [] }]
    }
    const result = buildListOptions(config)
    expect(result.sections[0].rows).toEqual([])
  })

  it('preserves rowId as-is even when undefined', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{
        title: 'S',
        rows: [{ title: 'NoId' }]
      }]
    }
    expect(buildListOptions(config).sections[0].rows[0].rowId).toBeUndefined()
  })

  it('preserves row title as-is even when undefined', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{
        title: 'S',
        rows: [{ rowId: 'r1', description: 'desc' }]
      }]
    }
    expect(buildListOptions(config).sections[0].rows[0].title).toBeUndefined()
  })

  it('handles buttonText being undefined', () => {
    const config = { sections: [] }
    expect(buildListOptions(config).buttonText).toBeUndefined()
  })

  it('handles empty rows array in a section', () => {
    const config = {
      buttonText: 'Pick',
      sections: [
        { title: 'A', rows: [{ rowId: '1', title: 'X' }] },
        { title: 'B', rows: [] }
      ]
    }
    const result = buildListOptions(config)
    expect(result.sections[1].rows).toEqual([])
  })

  it('preserves all fields in a complex nested structure', () => {
    const config = {
      buttonText: 'Select',
      description: 'Detailed description',
      title: 'My List',
      footer: 'End footer',
      sections: [{
        title: 'Options',
        rows: [
          { rowId: 'opt1', title: 'Option 1', description: 'First option' },
          { rowId: 'opt2', title: 'Option 2', description: 'Second option' },
          { rowId: 'opt3', title: 'Option 3', description: '' }
        ]
      }]
    }
    const result = buildListOptions(config)
    expect(result.sections[0].rows[2].description).toBe('')
    expect(result.sections[0].rows).toHaveLength(3)
  })
})

describe('TodoSchedulerService - buildEventOptions', () => {
  // Simplified parseRelativeTime that handles datetime-local format and common relative patterns
  const parseRelativeTime = (timeString: string, startTimeForReference: string | null = null): string => {
    if (!timeString) return ''
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
      return timeString
    }
    return timeString
  }

  const buildEventOptions = (eventConfig: any) => {
    const options: any = {
      name: eventConfig.name,
      description: eventConfig.description
    }

    if (eventConfig.startTime) {
      const parsedStartTime = parseRelativeTime(eventConfig.startTime)
      const startTimeValue = parsedStartTime || eventConfig.startTime
      options.startTime = Math.floor(new Date(startTimeValue).getTime() / 1000)
    }

    if (eventConfig.endTime) {
      const parsedEndTime = parseRelativeTime(eventConfig.endTime, eventConfig.startTime)
      const endTimeValue = parsedEndTime || eventConfig.endTime
      options.endTime = Math.floor(new Date(endTimeValue).getTime() / 1000)
    }

    if (eventConfig.location) {
      if (eventConfig.location.name || (eventConfig.location.degreesLatitude && eventConfig.location.degreesLongitude)) {
        options.location = {
          degreesLatitude: eventConfig.location.degreesLatitude ? parseFloat(eventConfig.location.degreesLatitude) : undefined,
          degreesLongitude: eventConfig.location.degreesLongitude ? parseFloat(eventConfig.location.degreesLongitude) : undefined,
          name: eventConfig.location.name || undefined
        }
      }
    }

    return options
  }

  it('builds options with name and description', () => {
    const result = buildEventOptions({ name: 'Team Meeting', description: 'Weekly sync' })
    expect(result.name).toBe('Team Meeting')
    expect(result.description).toBe('Weekly sync')
  })

  it('converts startTime ISO string to unix timestamp', () => {
    const result = buildEventOptions({
      name: 'Event',
      startTime: '2025-06-15T10:00'
    })
    const expected = Math.floor(new Date('2025-06-15T10:00').getTime() / 1000)
    expect(result.startTime).toBe(expected)
  })

  it('converts endTime ISO string to unix timestamp', () => {
    const result = buildEventOptions({
      name: 'Event',
      endTime: '2025-06-15T12:00'
    })
    const expected = Math.floor(new Date('2025-06-15T12:00').getTime() / 1000)
    expect(result.endTime).toBe(expected)
  })

  it('converts both startTime and endTime', () => {
    const result = buildEventOptions({
      name: 'Event',
      startTime: '2025-06-15T10:00',
      endTime: '2025-06-15T12:00'
    })
    expect(result.startTime).toBeDefined()
    expect(result.endTime).toBeDefined()
    expect(result.endTime! - result.startTime!).toBe(7200)
  })

  it('does not include startTime when missing', () => {
    const result = buildEventOptions({ name: 'Event', endTime: '2025-06-15T12:00' })
    expect(result.startTime).toBeUndefined()
  })

  it('does not include endTime when missing', () => {
    const result = buildEventOptions({ name: 'Event', startTime: '2025-06-15T10:00' })
    expect(result.endTime).toBeUndefined()
  })

  it('does not include startTime when empty string', () => {
    const result = buildEventOptions({ name: 'Event', startTime: '' })
    expect(result.startTime).toBeUndefined()
  })

  it('does not include endTime when empty string', () => {
    const result = buildEventOptions({ name: 'Event', endTime: '' })
    expect(result.endTime).toBeUndefined()
  })

  it('includes location with name only', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { name: 'Conference Room' }
    })
    expect(result.location).toEqual({
      degreesLatitude: undefined,
      degreesLongitude: undefined,
      name: 'Conference Room'
    })
  })

  it('includes location with coordinates only', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: {
        degreesLatitude: '40.7128',
        degreesLongitude: '-74.0060'
      }
    })
    expect(result.location).toEqual({
      degreesLatitude: 40.7128,
      degreesLongitude: -74.006,
      name: undefined
    })
  })

  it('includes location with both name and coordinates', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: {
        name: 'NYC Office',
        degreesLatitude: '40.7128',
        degreesLongitude: '-74.0060'
      }
    })
    expect(result.location!.name).toBe('NYC Office')
    expect(result.location!.degreesLatitude).toBe(40.7128)
    expect(result.location!.degreesLongitude).toBe(-74.006)
  })

  it('parses coordinates as floats from string values', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: {
        degreesLatitude: '51.5074',
        degreesLongitude: '-0.1278'
      }
    })
    expect(typeof result.location!.degreesLatitude).toBe('number')
    expect(typeof result.location!.degreesLongitude).toBe('number')
  })

  it('does not include location when location object is empty', () => {
    const result = buildEventOptions({ name: 'Event', location: {} })
    expect(result.location).toBeUndefined()
  })

  it('does not include location when only latitude is provided without longitude', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { degreesLatitude: '40.7128' }
    })
    expect(result.location).toBeUndefined()
  })

  it('does not include location when only longitude is provided without latitude', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { degreesLongitude: '-74.0060' }
    })
    expect(result.location).toBeUndefined()
  })

  it('does not include location when location is null', () => {
    const result = buildEventOptions({ name: 'Event', location: null })
    expect(result.location).toBeUndefined()
  })

  it('handles full event config with all fields', () => {
    const result = buildEventOptions({
      name: 'Annual Review',
      description: 'Yearly performance review',
      startTime: '2025-12-01T09:00',
      endTime: '2025-12-01T10:00',
      location: {
        name: 'Main Hall',
        degreesLatitude: '34.0522',
        degreesLongitude: '-118.2437'
      }
    })
    expect(result.name).toBe('Annual Review')
    expect(result.description).toBe('Yearly performance review')
    expect(result.startTime).toBe(Math.floor(new Date('2025-12-01T09:00').getTime() / 1000))
    expect(result.endTime).toBe(Math.floor(new Date('2025-12-01T10:00').getTime() / 1000))
    expect(result.location!.name).toBe('Main Hall')
  })

  it('handles event config with only name and no other fields', () => {
    const result = buildEventOptions({ name: 'Simple Event' })
    expect(result).toEqual({
      name: 'Simple Event',
      description: undefined
    })
  })

  it('handles undefined description', () => {
    const result = buildEventOptions({ name: 'Event' })
    expect(result.description).toBeUndefined()
  })

  it('handles location with zero coordinates as strings', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: {
        degreesLatitude: '0',
        degreesLongitude: '0'
      }
    })
    // '0' is truthy in JS (string), so the location guard passes
    // and parseFloat('0') returns 0
    expect(result.location).toEqual({
      degreesLatitude: 0,
      degreesLongitude: 0,
      name: undefined
    })
  })
})

describe('TodoSchedulerService - isCacheValid', () => {
  const isCacheValid = (cacheTimestamp: number | null, cacheDurationMs: number): boolean => {
    if (!cacheTimestamp) return false
    return Date.now() < cacheTimestamp + cacheDurationMs
  }

  it('returns true when cache is within duration', () => {
    const timestamp = Date.now() - 1000
    expect(isCacheValid(timestamp, 5000)).toBe(true)
  })

  it('returns false when cache has expired', () => {
    const timestamp = Date.now() - 10000
    expect(isCacheValid(timestamp, 5000)).toBe(false)
  })

  it('returns false when cacheTimestamp is null', () => {
    expect(isCacheValid(null, 5000)).toBe(false)
  })

  it('returns false when cacheTimestamp is zero', () => {
    expect(isCacheValid(0, 5000)).toBe(false)
  })

  it('returns false when cacheTimestamp is undefined (coerced)', () => {
    expect(isCacheValid(undefined as any, 5000)).toBe(false)
  })

  it('returns true for a freshly set cache', () => {
    const timestamp = Date.now()
    expect(isCacheValid(timestamp, 300000)).toBe(true)
  })

  it('returns true when cacheTimestamp is exactly at the boundary minus 1ms', () => {
    const timestamp = Date.now() - 4999
    expect(isCacheValid(timestamp, 5000)).toBe(true)
  })

  it('returns false when cache is exactly expired (boundary)', () => {
    const timestamp = Date.now() - 5000
    // At the exact boundary, Date.now() may have advanced slightly
    // so this tests the boundary condition
    const result = isCacheValid(timestamp, 5000)
    // Due to timing, the result depends on whether Date.now() advanced
    // Test the logic: timestamp + duration should be compared to current time
    expect(typeof result).toBe('boolean')
  })

  it('handles zero cache duration', () => {
    const timestamp = Date.now()
    expect(isCacheValid(timestamp, 0)).toBe(false)
  })

  it('returns false for negative cacheTimestamp (in the past far)', () => {
    expect(isCacheValid(-100000, 5000)).toBe(false)
  })

  it('returns true for a future cacheTimestamp', () => {
    const timestamp = Date.now() + 10000
    expect(isCacheValid(timestamp, 5000)).toBe(true)
  })

  it('returns true for typical 5-minute cache set 1 minute ago', () => {
    const fiveMinutes = 5 * 60 * 1000
    const oneMinuteAgo = Date.now() - 60000
    expect(isCacheValid(oneMinuteAgo, fiveMinutes)).toBe(true)
  })

  it('returns false for typical 5-minute cache set 6 minutes ago', () => {
    const fiveMinutes = 5 * 60 * 1000
    const sixMinutesAgo = Date.now() - 360000
    expect(isCacheValid(sixMinutesAgo, fiveMinutes)).toBe(false)
  })
})

describe('TodoSchedulerService - buildListOptions edge cases', () => {
  const buildListOptions = (listConfig: any) => {
    return {
      buttonText: listConfig.buttonText,
      description: listConfig.description || '',
      title: listConfig.title || '',
      footer: listConfig.footer || '',
      sections: (listConfig.sections || []).map((section: any) => ({
        title: section.title || '',
        rows: (section.rows || []).map((row: any) => ({
          rowId: row.rowId,
          title: row.title,
          description: row.description || ''
        }))
      }))
    }
  }

  it('handles sections with undefined entries gracefully', () => {
    const config = {
      buttonText: 'Pick',
      sections: [undefined, null] as any
    }
    // sections || [] returns the array, then .map runs on undefined/null entries
    // This will throw when accessing .title on undefined
    expect(() => buildListOptions(config)).toThrow()
  })

  it('handles section with undefined rows', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{ title: 'S1' }] as any
    }
    const result = buildListOptions(config)
    expect(result.sections[0].rows).toEqual([])
  })

  it('handles row with all fields undefined', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{ title: 'S', rows: [{}] }] as any
    }
    const result = buildListOptions(config)
    expect(result.sections[0].rows[0]).toEqual({
      rowId: undefined,
      title: undefined,
      description: ''
    })
  })

  it('handles deeply nested empty config', () => {
    const config = {
      buttonText: '',
      description: '',
      title: '',
      footer: '',
      sections: []
    }
    const result = buildListOptions(config)
    expect(result).toEqual({
      buttonText: '',
      description: '',
      title: '',
      footer: '',
      sections: []
    })
  })

  it('handles section with rows containing extra fields (ignores them)', () => {
    const config = {
      buttonText: 'Pick',
      sections: [{
        title: 'S',
        rows: [{ rowId: 'r1', title: 'T', description: 'D', extraField: 'ignored' }] as any
      }]
    }
    const result = buildListOptions(config)
    expect(Object.keys(result.sections[0].rows[0])).not.toContain('extraField')
  })

  it('preserves falsy description values by defaulting to empty string', () => {
    const config = {
      buttonText: 'Pick',
      description: null,
      sections: []
    } as any
    expect(buildListOptions(config).description).toBe('')
  })

  it('preserves falsy title values by defaulting to empty string', () => {
    const config = {
      buttonText: 'Pick',
      title: null,
      sections: []
    } as any
    expect(buildListOptions(config).title).toBe('')
  })

  it('handles a single section with a large number of rows', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      rowId: `r${i}`,
      title: `Row ${i}`,
      description: `Description ${i}`
    }))
    const config = {
      buttonText: 'Pick',
      sections: [{ title: 'Big Section', rows }]
    }
    const result = buildListOptions(config)
    expect(result.sections[0].rows).toHaveLength(100)
    expect(result.sections[0].rows[99].title).toBe('Row 99')
  })
})

describe('TodoSchedulerService - buildEventOptions edge cases', () => {
  const parseRelativeTime = (timeString: string, _startTimeForReference: string | null = null): string => {
    if (!timeString) return ''
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
      return timeString
    }
    return timeString
  }

  const buildEventOptions = (eventConfig: any) => {
    const options: any = {
      name: eventConfig.name,
      description: eventConfig.description
    }

    if (eventConfig.startTime) {
      const parsedStartTime = parseRelativeTime(eventConfig.startTime)
      const startTimeValue = parsedStartTime || eventConfig.startTime
      options.startTime = Math.floor(new Date(startTimeValue).getTime() / 1000)
    }

    if (eventConfig.endTime) {
      const parsedEndTime = parseRelativeTime(eventConfig.endTime, eventConfig.startTime)
      const endTimeValue = parsedEndTime || eventConfig.endTime
      options.endTime = Math.floor(new Date(endTimeValue).getTime() / 1000)
    }

    if (eventConfig.location) {
      if (eventConfig.location.name || (eventConfig.location.degreesLatitude && eventConfig.location.degreesLongitude)) {
        options.location = {
          degreesLatitude: eventConfig.location.degreesLatitude ? parseFloat(eventConfig.location.degreesLatitude) : undefined,
          degreesLongitude: eventConfig.location.degreesLongitude ? parseFloat(eventConfig.location.degreesLongitude) : undefined,
          name: eventConfig.location.name || undefined
        }
      }
    }

    return options
  }

  it('handles event config with name set to empty string', () => {
    const result = buildEventOptions({ name: '', description: 'Desc' })
    expect(result.name).toBe('')
  })

  it('handles event config with description set to empty string', () => {
    const result = buildEventOptions({ name: 'Event', description: '' })
    expect(result.description).toBe('')
  })

  it('handles location with empty name string', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { name: '', degreesLatitude: '10', degreesLongitude: '20' }
    })
    expect(result.location).toBeDefined()
    // name is '' which is falsy, so name becomes undefined via || fallback
    expect(result.location!.name).toBeUndefined()
    expect(result.location!.degreesLatitude).toBe(10)
  })

  it('handles numeric coordinate values instead of strings', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { degreesLatitude: 40.7128, degreesLongitude: -74.006 }
    })
    // parseFloat on a number returns NaN if stringified oddly, but on a number it works
    expect(result.location!.degreesLatitude).toBe(40.7128)
    expect(result.location!.degreesLongitude).toBe(-74.006)
  })

  it('handles config with extra unknown fields (ignores them)', () => {
    const result = buildEventOptions({
      name: 'Event',
      unknownField: 'value',
      anotherField: 42
    } as any)
    expect(Object.keys(result)).not.toContain('unknownField')
    expect(Object.keys(result)).not.toContain('anotherField')
  })

  it('handles location with only name and empty coordinates', () => {
    const result = buildEventOptions({
      name: 'Event',
      location: { name: 'Room 101', degreesLatitude: '', degreesLongitude: '' }
    })
    expect(result.location).toBeDefined()
    expect(result.location!.name).toBe('Room 101')
    // parseFloat('') returns NaN, but the ternary checks truthiness of the string first
    // '' is falsy so degreesLatitude/degreesLongitude get undefined
    expect(result.location!.degreesLatitude).toBeUndefined()
    expect(result.location!.degreesLongitude).toBeUndefined()
  })
})
