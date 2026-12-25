import { describe, it, expect, vi, afterEach } from 'vitest'
import workflowSchedulerService from '../../src/services/workflowSchedulerService'

// WhatsApp has reported all chats.
vi.mock('../../src/services/chatsKnown', async (original) => ({ ...(await original<object>()), areChatsKnown: () => true, waitForChats: async () => true }));

// ---------------------------------------------------------------------------
// Thin adapters delegating to the real WorkflowSchedulerService instance
// (see src/services/workflowSchedulerService.js)
// ---------------------------------------------------------------------------

function isCacheValid(cacheTimestamp: number | null | undefined, cacheDurationMs: number): boolean {
  workflowSchedulerService.cacheExpiry = cacheTimestamp == null ? null : cacheTimestamp + cacheDurationMs
  workflowSchedulerService.cacheSession = null
  workflowSchedulerService.cacheDb = null
  return workflowSchedulerService.isCacheValid()
}

function parseActionData(action: unknown): Record<string, any> {
  return workflowSchedulerService.parseActionData(action)
}

function getIntervalMilliseconds(schedule: Record<string, any>): number {
  return workflowSchedulerService.getIntervalMilliseconds(schedule)
}

function calculateNextRun(schedule: Record<string, any> | null | undefined): Date | null {
  return workflowSchedulerService.calculateNextRun(schedule)
}

function calculateNextRunWithStartTime(
  schedule: Record<string, any>,
  now: Date,
): Date {
  return workflowSchedulerService.calculateNextRunWithStartTime(schedule, now)
}

// ===========================================================================
// Tests
// ===========================================================================

describe('workflowSchedulerService - start and stop', () => {
  afterEach(() => {
    workflowSchedulerService.stop()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it.each([[0, 'stopped'], [1, 'started again']])('keeps %i timer when it is %s during the start', async (timers, end) => {
    vi.useFakeTimers()
    vi.spyOn(workflowSchedulerService, 'checkAndExecuteWorkflows').mockResolvedValue(undefined)
    let loaded!: () => void
    const load = new Promise<void>(resolve => { loaded = resolve })
    vi.spyOn(workflowSchedulerService, 'refreshCache').mockReturnValue(load)
    const starts = [workflowSchedulerService.start()]
    workflowSchedulerService.stop()
    if (end === 'started again') starts.push(workflowSchedulerService.start())
    loaded()
    await Promise.all(starts)
    expect(vi.getTimerCount()).toBe(timers)
  })
})

// ---------------------------------------------------------------------------
// 1. isCacheValid
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - isCacheValid', () => {
  afterEach(() => {
    workflowSchedulerService.clearCache()
  })

  it('returns true when cache timestamp is within duration', () => {
    const ts = Date.now() - 1000 // 1 s ago
    expect(isCacheValid(ts, 5000)).toBe(true)
  })

  it('returns false when cache timestamp is exactly at duration boundary', () => {
    const ts = Date.now() - 5000
    // Date.now() - ts === 5000, which is NOT < 5000
    expect(isCacheValid(ts, 5000)).toBe(false)
  })

  it('returns false when cache timestamp is older than duration', () => {
    const ts = Date.now() - 10000
    expect(isCacheValid(ts, 5000)).toBe(false)
  })

  it('returns false for null timestamp', () => {
    expect(isCacheValid(null, 5000)).toBe(false)
  })

  it('returns false for undefined timestamp', () => {
    expect(isCacheValid(undefined, 5000)).toBe(false)
  })

  it('returns true for very recent timestamp (0 ms ago)', () => {
    const ts = Date.now()
    expect(isCacheValid(ts, 1000)).toBe(true)
  })

  it('returns true with zero cache duration if timestamp is in the future', () => {
    const futureTs = Date.now() + 10000
    // Date.now() - futureTs is negative, which is < 0
    expect(isCacheValid(futureTs, 0)).toBe(true)
  })

  it('returns false with zero cache duration for past timestamp', () => {
    const pastTs = Date.now() - 1
    expect(isCacheValid(pastTs, 0)).toBe(false)
  })

  it('handles large cache durations', () => {
    const ts = Date.now() - 86400000 // 1 day ago
    expect(isCacheValid(ts, 7 * 24 * 60 * 60 * 1000)).toBe(true) // 7-day duration
  })
})

// ---------------------------------------------------------------------------
// 2. parseActionData
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - parseActionData', () => {
  it('parses a valid JSON string', () => {
    const result = parseActionData('{"schedule":{"enabled":true}}')
    expect(result).toEqual({ schedule: { enabled: true } })
  })

  it('returns empty object for null', () => {
    expect(parseActionData(null)).toEqual({})
  })

  it('returns empty object for undefined', () => {
    expect(parseActionData(undefined)).toEqual({})
  })

  it('returns empty object for invalid JSON string', () => {
    expect(parseActionData('{not valid json')).toEqual({})
  })

  it('returns empty object for empty string', () => {
    // empty string is falsy, so the `!action` guard returns {}
    expect(parseActionData('')).toEqual({})
  })

  it('returns the object as-is when input is already an object', () => {
    const obj = { schedule: { enabled: true, intervalMinutes: 30 } }
    expect(parseActionData(obj)).toBe(obj)
  })

  it('returns empty object for a number', () => {
    expect(parseActionData(42)).toEqual({})
  })

  it('returns empty object for a boolean', () => {
    expect(parseActionData(true)).toEqual({})
  })

  it('parses JSON with contactIds array', () => {
    const result = parseActionData('{"contactIds":["a","b"],"message":"hi"}')
    expect(result).toEqual({ contactIds: ['a', 'b'], message: 'hi' })
  })

  it('parses JSON with nested schedule and message fields', () => {
    const json = JSON.stringify({
      schedule: { enabled: true, intervalHours: 2, startTime: '09:00' },
      contactIds: ['123'],
      message: 'Scheduled message',
    })
    const result = parseActionData(json)
    expect(result.schedule.enabled).toBe(true)
    expect(result.schedule.intervalHours).toBe(2)
    expect(result.contactIds).toEqual(['123'])
    expect(result.message).toBe('Scheduled message')
  })

  it('returns null for JSON "null" string (JSON.parse returns null, passed through)', () => {
    // JSON.parse('null') returns null which is passed through as the parsed result
    expect(parseActionData('null')).toBeNull()
  })

  it('returns 42 for JSON number string (JSON.parse returns number, passed through)', () => {
    // JSON.parse('42') returns 42, which is returned directly from the try block
    expect(parseActionData('42')).toBe(42)
  })

  it('handles array JSON by returning the array', () => {
    // JSON.parse returns an array, typeof array === 'object'
    expect(parseActionData('[1,2,3]')).toEqual([1, 2, 3])
  })
})

// ---------------------------------------------------------------------------
// 3. getIntervalMilliseconds
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - getIntervalMilliseconds', () => {
  it('returns 0 for empty schedule', () => {
    expect(getIntervalMilliseconds({})).toBe(0)
  })

  it('converts intervalDays to ms', () => {
    expect(getIntervalMilliseconds({ intervalDays: 1 })).toBe(24 * 60 * 60 * 1000)
  })

  it('converts intervalHours to ms', () => {
    expect(getIntervalMilliseconds({ intervalHours: 1 })).toBe(60 * 60 * 1000)
  })

  it('converts intervalMinutes to ms', () => {
    expect(getIntervalMilliseconds({ intervalMinutes: 1 })).toBe(60 * 1000)
  })

  it('sums all interval components', () => {
    const ms = getIntervalMilliseconds({
      intervalDays: 1,
      intervalHours: 2,
      intervalMinutes: 30,
    })
    const expected = 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000 + 30 * 60 * 1000
    expect(ms).toBe(expected)
  })

  it('ignores undefined fields', () => {
    expect(getIntervalMilliseconds({ intervalHours: 1, intervalDays: undefined })).toBe(60 * 60 * 1000)
  })

  it('treats zero fields as falsy (adds 0)', () => {
    expect(getIntervalMilliseconds({ intervalDays: 0, intervalHours: 0, intervalMinutes: 0 })).toBe(0)
  })

  it('handles multiple days', () => {
    expect(getIntervalMilliseconds({ intervalDays: 7 })).toBe(7 * 24 * 60 * 60 * 1000)
  })

  it('handles fractional days via parseFloat-like coercion', () => {
    // schedule.intervalDays = 0.5 -> 0.5 * 24 * 60 * 60 * 1000
    expect(getIntervalMilliseconds({ intervalDays: 0.5 })).toBe(12 * 60 * 60 * 1000)
  })
})

// ---------------------------------------------------------------------------
// 4. calculateNextRun
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - calculateNextRun', () => {
  it('returns null when schedule is null', () => {
    expect(calculateNextRun(null)).toBeNull()
  })

  it('returns null when schedule is undefined', () => {
    expect(calculateNextRun(undefined)).toBeNull()
  })

  it('returns null when enabled is false', () => {
    expect(calculateNextRun({ enabled: false, intervalMinutes: 5 })).toBeNull()
  })

  it('returns null when enabled is missing', () => {
    expect(calculateNextRun({ intervalMinutes: 5 })).toBeNull()
  })

  it('returns null when interval is zero', () => {
    expect(calculateNextRun({ enabled: true, intervalMinutes: 0 })).toBeNull()
  })

  it('returns null when no interval fields are set', () => {
    expect(calculateNextRun({ enabled: true })).toBeNull()
  })

  it('returns a Date in the future for a valid schedule', () => {
    const before = Date.now()
    const result = calculateNextRun({ enabled: true, intervalMinutes: 30 })
    const after = Date.now()
    expect(result).not.toBeNull()
    expect(result!.getTime()).toBeGreaterThanOrEqual(before + 30 * 60 * 1000)
    expect(result!.getTime()).toBeLessThanOrEqual(after + 30 * 60 * 1000)
  })

  it('delegates to calculateNextRunWithStartTime when startTime is present', () => {
    const result = calculateNextRun({
      enabled: true,
      intervalHours: 24,
      startTime: '23:59',
    })
    expect(result).not.toBeNull()
    expect(result).toBeInstanceOf(Date)
  })

  it('returns correct interval for hour-based schedule', () => {
    const before = Date.now()
    const result = calculateNextRun({ enabled: true, intervalHours: 1 })
    const after = Date.now()
    expect(result!.getTime()).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)
    expect(result!.getTime()).toBeLessThanOrEqual(after + 60 * 60 * 1000)
  })

  it('returns correct interval for day-based schedule', () => {
    const before = Date.now()
    const result = calculateNextRun({ enabled: true, intervalDays: 1 })
    const after = Date.now()
    expect(result!.getTime()).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000)
    expect(result!.getTime()).toBeLessThanOrEqual(after + 24 * 60 * 60 * 1000)
  })

  it('handles combined interval fields', () => {
    const before = Date.now()
    const result = calculateNextRun({
      enabled: true,
      intervalDays: 1,
      intervalHours: 2,
      intervalMinutes: 30,
    })
    const after = Date.now()
    const expectedMs = 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000 + 30 * 60 * 1000
    expect(result!.getTime()).toBeGreaterThanOrEqual(before + expectedMs)
    expect(result!.getTime()).toBeLessThanOrEqual(after + expectedMs)
  })
})

// ---------------------------------------------------------------------------
// 5. calculateNextRunWithStartTime
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - calculateNextRunWithStartTime', () => {
  it('returns a future date when start time is later today', () => {
    // Use a time 1 hour from now
    const now = new Date()
    const futureHour = (now.getHours() + 1) % 24
    const hh = String(futureHour).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')

    const result = calculateNextRunWithStartTime(
      { startTime: `${hh}:${mm}`, intervalHours: 24 },
      now,
    )
    expect(result.getTime()).toBeGreaterThan(now.getTime())
  })

  it('advances to next interval when start time has already passed today', () => {
    // Set start time to 1 hour ago
    const now = new Date()
    const pastHour = (now.getHours() - 1 + 24) % 24
    const hh = String(pastHour).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')

    const result = calculateNextRunWithStartTime(
      { startTime: `${hh}:${mm}`, intervalHours: 24 },
      now,
    )
    // nextRun must be in the future
    expect(result.getTime()).toBeGreaterThan(now.getTime())
  })

  it('aligns exactly to startTime when it has not yet passed', () => {
    const now = new Date()
    now.setHours(10, 0, 0, 0)

    // startTime is 12:00
    const result = calculateNextRunWithStartTime(
      { startTime: '12:00', intervalHours: 24 },
      now,
    )
    expect(result.getHours()).toBe(12)
    expect(result.getMinutes()).toBe(0)
    expect(result.getSeconds()).toBe(0)
  })

  it('returns the same slot when now equals startTime exactly (diff is 0)', () => {
    const now = new Date()
    now.setHours(9, 0, 0, 0)

    // startTime == now, so nextRun <= now triggers, but diff=0 so ceil(0/interval)=0
    // nextRun stays at 09:00 (no intervals added)
    const result = calculateNextRunWithStartTime(
      { startTime: '09:00', intervalHours: 1 },
      now,
    )
    expect(result.getHours()).toBe(9)
    expect(result.getMinutes()).toBe(0)
  })

  it('calculateNextRunFrom advances strictly past now when now equals startTime exactly', () => {
    const now = new Date()
    now.setHours(9, 0, 0, 0)

    const result = workflowSchedulerService.calculateNextRunFrom(
      { enabled: true, startTime: '09:00', intervalHours: 1 },
      now,
    )
    expect(result).not.toBeNull()
    expect(result!.getTime()).toBe(now.getTime() + 60 * 60 * 1000)
  })

  it('calculateNextRunFrom returns null when no positive interval is configured', () => {
    const now = new Date()
    expect(workflowSchedulerService.calculateNextRunFrom({ enabled: true }, now)).toBeNull()
    expect(
      workflowSchedulerService.calculateNextRunFrom(
        { enabled: true, startTime: '09:00', intervalMinutes: 0 },
        now,
      ),
    ).toBeNull()
  })

  it('works with a short interval of 1 minute', () => {
    const now = new Date()
    now.setHours(8, 30, 15, 0)

    const result = calculateNextRunWithStartTime(
      { startTime: '08:00', intervalMinutes: 15 },
      now,
    )
    // 08:00 + ceil((8:30:15 - 08:00) / 15min) intervals
    // diff = 30m15s = 1815000ms, interval = 900000ms
    // intervalsToSkip = ceil(1815000/900000) = ceil(2.016) = 3
    // nextRun = 08:00 + 3*15min = 08:45
    expect(result.getHours()).toBe(8)
    expect(result.getMinutes()).toBe(45)
  })

  it('handles midnight start time', () => {
    const now = new Date()
    now.setHours(14, 0, 0, 0)

    const result = calculateNextRunWithStartTime(
      { startTime: '00:00', intervalHours: 24 },
      now,
    )
    // 00:00 today has passed, so advance 1 interval -> tomorrow 00:00
    expect(result.getHours()).toBe(0)
    expect(result.getMinutes()).toBe(0)
    expect(result.getDate()).toBe(now.getDate() + 1)
  })

  it('handles end-of-day start time at 23:59', () => {
    const now = new Date()
    now.setHours(22, 0, 0, 0)

    const result = calculateNextRunWithStartTime(
      { startTime: '23:59', intervalHours: 24 },
      now,
    )
    expect(result.getHours()).toBe(23)
    expect(result.getMinutes()).toBe(59)
  })

  it('handles multi-day intervals correctly', () => {
    const now = new Date()
    now.setHours(9, 0, 1, 0) // 1 second after start time

    const result = calculateNextRunWithStartTime(
      { startTime: '09:00', intervalDays: 7 },
      now,
    )
    // diff = 1000ms, interval = 7 days, ceil(1000 / interval) = 1
    // nextRun = 09:00 + 7 days
    const expectedDate = new Date(now.getTime())
    expectedDate.setDate(expectedDate.getDate() + 7)
    expect(result.getDate()).toBe(expectedDate.getDate())
    expect(result.getHours()).toBe(9)
  })

  it('preserves seconds and milliseconds as 0', () => {
    const now = new Date()
    now.setHours(10, 30, 45, 123)

    const futureHour = (now.getHours() + 2) % 24
    const hh = String(futureHour).padStart(2, '0')

    const result = calculateNextRunWithStartTime(
      { startTime: `${hh}:30`, intervalHours: 24 },
      now,
    )
    expect(result.getSeconds()).toBe(0)
    expect(result.getMilliseconds()).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 6. Integration-style: parseActionData + schedule logic combined
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - parseActionData + schedule integration', () => {
  it('extracts schedule from a JSON action string and calculates next run', () => {
    const action = JSON.stringify({
      schedule: { enabled: true, intervalMinutes: 60 },
    })
    const parsed = parseActionData(action)
    const result = calculateNextRun(parsed.schedule)
    expect(result).not.toBeNull()
    expect(result).toBeInstanceOf(Date)
  })

  it('returns null next run for action with disabled schedule', () => {
    const action = JSON.stringify({
      schedule: { enabled: false, intervalMinutes: 60 },
    })
    const parsed = parseActionData(action)
    expect(calculateNextRun(parsed.schedule)).toBeNull()
  })

  it('returns null next run for action missing schedule entirely', () => {
    const action = JSON.stringify({ contactIds: ['123'], message: 'hello' })
    const parsed = parseActionData(action)
    expect(calculateNextRun(parsed.schedule)).toBeNull()
  })

  it('handles malformed action JSON gracefully', () => {
    const parsed = parseActionData('{bad json}')
    expect(parsed).toEqual({})
    expect(calculateNextRun(parsed.schedule)).toBeNull()
  })

  it('handles action that is already an object (not string)', () => {
    const actionObj = { schedule: { enabled: true, intervalHours: 4 } }
    const parsed = parseActionData(actionObj)
    const result = calculateNextRun(parsed.schedule)
    expect(result).not.toBeNull()
  })

  it('computes interval for combined days+hours+minutes schedule', () => {
    const schedule = { enabled: true, intervalDays: 1, intervalHours: 2, intervalMinutes: 30 }
    const interval = getIntervalMilliseconds(schedule)
    const expected = 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000 + 30 * 60 * 1000
    expect(interval).toBe(expected)

    const nextRun = calculateNextRun(schedule)
    expect(nextRun).not.toBeNull()
    // The nextRun should be roughly now + expected
    const now = Date.now()
    expect(nextRun!.getTime()).toBeGreaterThanOrEqual(now)
    expect(nextRun!.getTime()).toBeLessThanOrEqual(now + expected + 10) // 10ms tolerance
  })
})

// ---------------------------------------------------------------------------
// 7. Edge cases with startTime alignment
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - startTime edge cases', () => {
  it('handles single-digit hour in startTime', () => {
    const now = new Date()
    now.setHours(5, 0, 0, 0)

    const result = calculateNextRunWithStartTime(
      { startTime: '9:30', intervalHours: 12 },
      now,
    )
    expect(result.getHours()).toBe(9)
    expect(result.getMinutes()).toBe(30)
  })

  it('handles startTime exactly at current hour + 1 minute', () => {
    const now = new Date()
    now.setHours(10, 29, 0, 0)

    const nextMinute = String(now.getMinutes() + 1).padStart(2, '0')
    const hh = String(now.getHours()).padStart(2, '0')

    const result = calculateNextRunWithStartTime(
      { startTime: `${hh}:${nextMinute}`, intervalHours: 24 },
      now,
    )
    expect(result.getTime()).toBeGreaterThan(now.getTime())
    expect(result.getMinutes()).toBe(now.getMinutes() + 1)
  })

  it('handles very large interval that spans months', () => {
    const now = new Date('2025-01-15T09:00:01')

    const result = calculateNextRunWithStartTime(
      { startTime: '09:00', intervalDays: 30 },
      now,
    )
    // Function aligns to startTime (strips seconds), so diff is 30 days - 1 second
    const expected = new Date('2025-02-14T09:00:00')
    expect(result.getTime()).toBe(expected.getTime())
  })
})

// ---------------------------------------------------------------------------
// 8. isCacheValid with realistic 5-minute cache window
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - isCacheValid realistic cache window', () => {
  const FIVE_MINUTES = 5 * 60 * 1000

  afterEach(() => {
    workflowSchedulerService.clearCache()
  })

  it('returns true for a cache set 4 minutes ago', () => {
    const ts = Date.now() - 4 * 60 * 1000
    expect(isCacheValid(ts, FIVE_MINUTES)).toBe(true)
  })

  it('returns false for a cache set 5 minutes ago', () => {
    const ts = Date.now() - 5 * 60 * 1000
    expect(isCacheValid(ts, FIVE_MINUTES)).toBe(false)
  })

  it('returns false for a cache set 10 minutes ago', () => {
    const ts = Date.now() - 10 * 60 * 1000
    expect(isCacheValid(ts, FIVE_MINUTES)).toBe(false)
  })

  it('returns true for a cache set just now', () => {
    expect(isCacheValid(Date.now(), FIVE_MINUTES)).toBe(true)
  })

  it('returns false when cacheTimestamp is 0', () => {
    expect(isCacheValid(0, FIVE_MINUTES)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 9. Run outcome: executeWorkflow reports failures as a non-zero code
// ---------------------------------------------------------------------------
describe('workflowSchedulerService - run outcome recording', () => {
  let dbCounter = 0

  const runWith = async (result: unknown) => {
    const { default: scheduler } = await import('../../src/services/workflowSchedulerService')
    const { workflowService } = await import('../../src/services/workflowService')
    const { hybridDataProvider } = await import('../../src/services/dataProviders/hybridProvider')
    const { useLocalDataProvider } = await import('../../src/services/dataProvider')
    const { authService } = await import('../../src/services/authService')
    const { websocketService } = await import('../../src/services/websocketService')
    const { initializeDatabase, getDatabaseForUser } = await import('../../src/utils/database')
    const { resetFlowAccessPrompts } = await import('../../src/pages/Workflows/utils/workflowAccess')

    useLocalDataProvider()
    resetFlowAccessPrompts()
    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined)
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {})
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(false)

    dbCounter += 1
    const dbUserId = `wf-sched-outcome-${Date.now()}-${dbCounter}`
    await initializeDatabase(dbUserId, { skipDefaults: true })

    authService._applyAuthenticatedSession({
      user: {
        id: 1,
        externalId: '1@c.us',
        email: 'user1@example.com',
        displayName: 'User 1',
        phone: '650000001',
        locale: 'en',
        role: 'member',
      },
      tenant: { id: 10, code: 'tenant-10', name: 'Workspace 10' },
      token: 'jwt-outcome-test',
      refreshToken: 'refresh-outcome-test',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      permissions: {
        pages: { dashboard: true, contacts: true, workflow: true, settings: true },
        operations: { 'workflow:create': true, 'workflow:update': true, 'workflow:delete': true },
      },
      subscription: {
        tenantId: 10,
        planCode: 'pro',
        effectivePlanCode: 'pro',
        planName: 'Pro',
        status: 'active',
        billingInterval: 'month',
        seatLimit: 1,
        seatsUsed: 1,
        aiCreditsLimit: 2000,
        aiCreditsUsed: 0,
        aiCreditsRemaining: 2000,
        storageLimitMb: 2048,
        periodKey: '2026-12',
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
        hasStripeCustomer: true,
        features: { cloud_sync: true, cloud_media: true, bulk_campaigns: true, ai: true, plugins_webhooks: false, team_portal: true },
        pages: { dashboard: true, contacts: true, 'bulk-message': true, 'message-templates': true, workflow: true, credentials: false, plugins: false, settings: true },
        operations: { 'workflow:create': true, 'workflow:update': true, 'workflow:delete': true },
        emailVerificationRequired: false,
      },
    })

    const scheduledFlow = {
      id: 'flow-scheduled',
      name: 'Synthetic scheduled flow',
      action: JSON.stringify({
        customMessage: 'Hi',
        schedule: {
          enabled: true,
          intervalMinutes: 5,
          failureCount: 0,
          nextRunAt: new Date(Date.now() - 60_000).toISOString(),
        },
      }),
      checked: 1,
      icon: '',
      label: 'frontend',
      description: '',
      isDefault: false,
      priority: 1,
    }
    await getDatabaseForUser(dbUserId).actions.put(scheduledFlow)

    vi.spyOn(workflowService, 'executeWorkflow').mockResolvedValue(result as any)
    const update = vi.spyOn(hybridDataProvider.actions, 'update')
    await scheduler.executeWorkflow(scheduledFlow)

    const stored = await getDatabaseForUser(dbUserId).actions.get('flow-scheduled')
    expect(update).toHaveBeenCalledTimes(1)
    return JSON.parse(String(stored?.action)).schedule
  }

  afterEach(async () => {
    const { default: scheduler } = await import('../../src/services/workflowSchedulerService')
    const { authService } = await import('../../src/services/authService')
    const { closeAllDatabases } = await import('../../src/utils/database')
    const { resetFlowAccessPrompts } = await import('../../src/pages/Workflows/utils/workflowAccess')
    scheduler.stop()
    authService.logout()
    authService.cleanup()
    resetFlowAccessPrompts()
    await closeAllDatabases()
    vi.restoreAllMocks()
  })

  it('records a refused run (non-zero code) as a failure, not a success', async () => {
    const schedule = await runWith({ code: -1, message: 'WORKFLOW_INTEGRATION_ACCESS_DENIED', data: null })
    expect(schedule.failureCount).toBe(1)
    expect(schedule.lastError).toBe('WORKFLOW_INTEGRATION_ACCESS_DENIED')
    expect(schedule.runCount).toBe(1)
  })

  it('records a missing result as a failure', async () => {
    const schedule = await runWith(undefined)
    expect(schedule.failureCount).toBe(1)
    expect(schedule.lastError).toBeTruthy()
    expect(schedule.runCount).toBe(1)
  })

  it('records code 0 as a success', async () => {
    const schedule = await runWith({ code: 0, message: 'sent', data: null })
    expect(schedule.failureCount).toBe(0)
    expect(schedule.lastError).toBeNull()
    expect(schedule.runCount).toBe(1)
  })
})
