import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import workflowSchedulerService from '../../src/services/workflowSchedulerService'
import { closeAllDatabases, db, getCurrentDatabase, initializeDatabase } from '../../src/utils/database'

// Weeks of simulated time, checked every minute that the computer is on and has a connection.
const zone = process.env.TZ
let databases = 0
beforeAll(() => { process.env.TZ = 'America/New_York' })
afterAll(async () => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
  vi.restoreAllMocks()
  await closeAllDatabases()
})
beforeEach(async () => {
  await initializeDatabase(`flow-late-runs-${databases++}`)
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
})

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
type Schedule = { startTime?: string; intervalDays?: number; intervalHours?: number }
type Plan = Record<string, any>

const stored = async (): Promise<Plan> => JSON.parse(String((await db.actions.get('f'))!.action)).schedule
const save = (schedule: Plan) => db.actions.put({ id: 'f', name: 'F', action: JSON.stringify({ customMessage: 'Hi', schedule }) } as any)

/** What the scheduler does when the Flow is due. */
async function check(now: Date, { success = true, refusedError = null as string | null } = {}) {
  const claim: any = await workflowSchedulerService.claimWorkflowRun(getCurrentDatabase(), 'f', now, { refusedError })
  if (claim.claimed && !refusedError) {
    await workflowSchedulerService.finalizeWorkflowRun(getCurrentDatabase(), 'f', claim.claimId, success, success ? null : 'Failed', null, success && claim.late)
  }
  return claim
}

async function simulate(schedule: Schedule, from: Date, days: number, isOn: (now: Date) => boolean) {
  const runs: Date[] = []
  const skipped: Date[] = []
  const due: Date[] = []
  await save({ enabled: true, ...schedule, nextRunAt: workflowSchedulerService.calculateNextRunFrom({ enabled: true, ...schedule }, from) })
  let next = new Date((await stored()).nextRunAt)
  due.push(next)
  const end = from.getTime() + days * DAY
  for (let time = from.getTime(); time < end; time += MINUTE) {
    if (time < next.getTime()) continue
    const now = new Date(time)
    if (!isOn(now)) continue
    const claim = await check(now)
    if (claim.claimed) runs.push(now)
    else skipped.push(next)
    next = new Date((await stored()).nextRunAt)
    expect(next.getTime()).toBeGreaterThan(time)
    due.push(next)
  }
  return { runs, skipped, due, end }
}

const between = (from: number, to: number) => (now: Date) => now.getHours() >= from && now.getHours() < to
const isWeekday = (now: Date) => now.getDay() !== 0 && now.getDay() !== 6
const online: Array<[string, (now: Date) => boolean]> = [
  ['always', () => true],
  ['from 9 to 17', between(9, 17)],
  ['from 8 to 9:30', now => now.getHours() === 8 || (now.getHours() === 9 && now.getMinutes() < 30)],
  ['from 10 to 17', between(10, 17)],
  ['from 20 to 24', between(20, 24)],
  ['only shortly after midnight', now => now.getHours() === 0 && now.getMinutes() < 20],
  ['at work', now => isWeekday(now) && between(9, 17)(now)],
  ['at the weekend', now => !isWeekday(now)],
  ['Sunday evening and Monday', now => (now.getDay() === 0 && now.getHours() >= 20) || now.getDay() === 1],
  ['on Thursday', now => now.getDay() === 4],
  ['every third day', now => now.getDate() % 3 === 0],
  ['not in the first ten days of a month', now => now.getDate() > 10],
  ['with gaps of 25 hours', now => Math.floor(now.getTime() / HOUR) % 26 === 0],
  ['with gaps of three hours', now => Math.floor(now.getTime() / HOUR) % 4 === 0],
]
const schedules: Array<[string, Schedule]> = [
  ...['00:00', '09:00', '18:00', '23:59'].map((startTime): [string, Schedule] => [`daily ${startTime}`, { startTime, intervalDays: 1 }]),
  ['daily, as 24 hours', { startTime: '09:00', intervalHours: 24 }],
  ['every two days', { startTime: '09:00', intervalDays: 2 }],
  ['every three days', { startTime: '18:00', intervalDays: 3 }],
  ['weekly', { startTime: '09:00', intervalDays: 7 }],
  ['every 30 days', { startTime: '09:00', intervalDays: 30 }],
]
// The clocks change on 10 March and on 3 November 2030.
const starts: Array<[string, Date]> = [['spring', new Date('2030-02-25T12:00:00-05:00')], ['autumn', new Date('2030-10-21T12:00:00-04:00')]]

describe.each(starts)('in %s', (_, from) => {
  describe.each(schedules)('a Flow that runs %s', (_name, schedule) => {
    it.each(online)('with a computer that is on %s', async (_on, isOn) => {
      const DAYS = (schedule.intervalDays ?? 0) >= 7 ? 100 : 42
      const { runs, skipped, due, end } = await simulate(schedule, from, DAYS, isOn)
      const days = schedule.intervalDays ?? 1
      const isClose = (run: Date, slot: Date) => slot.getTime() - run.getTime() < days * DAY / 2 && slot.toDateString() === run.toDateString()
      const [hours, minutes] = schedule.startTime!.split(':').map(Number)
      const slots: Date[] = []
      for (let slot = new Date(due[0]); slot.getTime() < end + 2 * days * DAY;) {
        slots.push(slot)
        slot = new Date(slot.getFullYear(), slot.getMonth(), slot.getDate() + days, hours, minutes)
      }
      const firstOn = (time: Date) => {
        for (let at = Math.ceil((time.getTime() - from.getTime()) / MINUTE) * MINUTE + from.getTime(); at < end; at += MINUTE) if (isOn(new Date(at))) return at
        return Infinity
      }

      // The regular days and the hour stay the same.
      const times = new Set(slots.map(Number))
      due.forEach(time => expect(times.has(time.getTime()), String(time)).toBe(true))

      // The first run is not left out.
      expect(runs[0]?.getTime() ?? Infinity).toBe(firstOn(slots[0]))
      for (let i = 0; i < runs.length; i += 1) {
        const later = slots.filter(slot => slot > runs[i])
        // Not twice shortly after each other.
        if (runs[i + 1]) expect(isClose(runs[i], runs[i + 1])).toBe(false)
        // After a run at most one time is left out, so it cannot stop to run.
        expect(runs[i + 1]?.getTime() ?? Infinity).toBeLessThanOrEqual(firstOn(later[1]))
        // Nothing is left out after a run on time, or if the late one was not on the same day.
        if (runs[i].getTime() - slots.filter(slot => slot <= runs[i]).at(-1)!.getTime() < MINUTE || !isClose(runs[i], new Date(firstOn(later[0])))) {
          expect(runs[i + 1]?.getTime() ?? Infinity).toBe(firstOn(later[0]))
        }
      }
      for (const slot of skipped) expect(runs.some(run => run < slot && isClose(run, slot))).toBe(true)
    })
  })
})

describe('a Flow that runs in less than a day', () => {
  it.each(online.slice(0, 5))('starts again at the start time every day, on %s', async (_, isOn) => {
    const schedule = { startTime: '09:00', intervalHours: 5 }
    const from = new Date(2030, 0, 7, 8, 0)
    const { runs, skipped } = await simulate(schedule, from, 7, isOn)
    // As it was before late runs were noticed.
    const expected: Date[] = []
    let next = new Date(2030, 0, 7, 9, 0)
    for (let time = from.getTime(); time < from.getTime() + 7 * DAY; time += MINUTE) {
      const now = new Date(time)
      if (now < next || !isOn(now)) continue
      expected.push(now)
      next = workflowSchedulerService.calculateNextRunFrom({ enabled: true, ...schedule }, now)!
    }
    expect(runs).toEqual(expected)
    expect(skipped).toEqual([])
  })
})

describe('the run after a late one', () => {
  const daily = { enabled: true, startTime: '09:00', intervalDays: 1 }
  const at = (day: number, hour: number, minute = 0) => new Date(2030, 0, day, hour, minute)

  it('is skipped and stored, and the one after it starts', async () => {
    await save({ ...daily, nextRunAt: at(7, 9) })
    expect(await check(at(8, 8))).toMatchObject({ claimed: true })
    expect(await stored()).toMatchObject({ lateRunAt: at(8, 8).toJSON(), nextRunAt: at(8, 9).toJSON() })
    expect(await check(at(8, 9))).toMatchObject({ claimed: false })
    const skipped = await stored()
    expect(skipped).toMatchObject({ skippedRunAt: at(8, 9).toJSON(), lastRunAt: at(8, 8).toJSON(), nextRunAt: at(9, 9).toJSON(), runCount: 1, failureCount: 0 })
    expect(skipped).not.toHaveProperty('lateRunAt')
    expect(await check(at(9, 9))).toMatchObject({ claimed: true })
    const after = await stored()
    expect(after).not.toHaveProperty('skippedRunAt')
    expect(after).not.toHaveProperty('lateRunAt')
  })

  it('is not skipped if the late one failed, was on time, or the plan refused it', async () => {
    await save({ ...daily, nextRunAt: at(7, 9) })
    await check(at(8, 8), { success: false })
    expect(await check(at(8, 9))).toMatchObject({ claimed: true })

    await save({ ...daily, nextRunAt: at(7, 9) })
    await check(at(8, 8), { refusedError: 'No plan' })
    expect(await check(at(8, 9))).toMatchObject({ claimed: true })

    await save({ ...daily, nextRunAt: at(7, 9) })
    await check(at(7, 9, 10))
    expect(await stored()).not.toHaveProperty('lateRunAt')
  })

  it('is not skipped the next morning after a late one in the evening if it runs every day', async () => {
    await save({ ...daily, nextRunAt: at(7, 9) })
    await check(at(7, 23))
    expect(await check(at(8, 9))).toMatchObject({ claimed: true })
  })

  it.each([[11, true], [30, true], [9, false]])('counts as late after %s minutes: %s', async (minutes, late) => {
    const early = { ...daily, startTime: '08:00' }
    await save({ ...early, nextRunAt: at(7, 8) })
    expect(await check(at(7, 8, minutes))).toMatchObject({ claimed: true, late })
    expect('lateRunAt' in await stored()).toBe(late)
    expect(await check(at(8, 8))).toMatchObject({ claimed: true, late: false })
  })

  it('is skipped in a weekly Flow only if the late one was on the same day', async () => {
    const weekly = { ...daily, intervalDays: 7 }
    await save({ ...weekly, nextRunAt: at(7, 9) })
    await check(at(10, 22))
    expect(await check(at(14, 9))).toMatchObject({ claimed: true })
    await save({ ...weekly, nextRunAt: at(7, 9) })
    await check(at(13, 20))
    expect(await check(at(14, 9))).toMatchObject({ claimed: true })
    await save({ ...weekly, nextRunAt: at(7, 9) })
    await check(at(14, 8))
    expect(await check(at(14, 9))).toMatchObject({ claimed: false })
    expect(await check(at(21, 9))).toMatchObject({ claimed: true })
  })

  it('is refused and not skipped without a plan', async () => {
    await save({ ...daily, lateRunAt: at(8, 8), nextRunAt: at(8, 9) })
    await check(at(8, 9), { refusedError: 'No plan' })
    expect(await stored()).toMatchObject({ lastError: 'No plan' })
    expect(await stored()).not.toHaveProperty('skippedRunAt')
  })

  it('counts from the time it was due if the interval is a day and a half', async () => {
    await save({ ...daily, intervalHours: 12, nextRunAt: at(7, 9) })
    await check(at(8, 8))
    expect(await stored()).toMatchObject({ nextRunAt: at(8, 21).toJSON() })
    await check(at(10, 12))
    expect(await stored()).toMatchObject({ nextRunAt: at(11, 21).toJSON() })
  })

  it('has a regular time when it is set up shortly before the clocks change', () => {
    expect(workflowSchedulerService.calculateNextRunFrom({ ...daily, intervalDays: 7 }, new Date(2030, 2, 5, 12, 0))).toEqual(new Date(2030, 2, 12, 9, 0))
    expect(workflowSchedulerService.calculateNextRunFrom(daily, new Date(2030, 2, 9, 9, 0))).toEqual(new Date(2030, 2, 10, 9, 0))
    // 02:30 does not exist on 10 March: the day after it is 02:30 again.
    const early = { ...daily, startTime: '02:30' }
    const moved = workflowSchedulerService.calculateNextRunAfter({ ...early, nextRunAt: new Date(2030, 2, 9, 2, 30) }, new Date(2030, 2, 9, 2, 31))!
    expect(moved).toEqual(new Date(2030, 2, 10, 3, 30))
    expect(workflowSchedulerService.calculateNextRunAfter({ ...early, nextRunAt: moved }, moved)).toEqual(new Date(2030, 2, 11, 2, 30))
  })
})
