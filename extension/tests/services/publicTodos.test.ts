import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStartupManager } from '../../src/services/appStartupManager'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'
import { deviceId } from '../../src/services/todoDevice'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

let config: { enabled: boolean; updatedAt: string; tasks: any[] }
/** The to-dos of the user in the cloud. */
let rows: Map<string, any>
let pushed: any[]
let now: number
let cloud: 'on' | 'fails' | 'silent'
let beforePush: (() => void) | undefined
/** How far the clock of this device is ahead of the server, in ms. */
let ahead = 0
let databases = 0

const shared = (fields = {}, updatedAt = 'first') => {
  config = { enabled: true, updatedAt, tasks: [{ id: 'follow-up', title: 'Follow up', completed: false, ...fields }] }
}
/** As at every start (forced), or as every ten minutes. */
const apply = async (force = true) => expect(await (appStartupManager as any).syncPublicConfig(force)).toBe(true)
const sync = async () => expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
const todo = () => db.todos.get('follow-up')
const later = () => { now += 60_000; vi.setSystemTime(now) }

beforeEach(async () => {
  now = Date.parse('2026-12-24T09:00:00Z')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  localStorage.clear()
  await initializeDatabase(`public-todos-${databases++}`, { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  rows = new Map()
  pushed = []
  cloud = 'on'
  beforePush = undefined
  ahead = 0
  ;(todoSyncManager as any).answered = null
  hybridDataProvider.setOnlineStatus(true)
  hybridDataProvider.setSyncEnabled(true)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: '1', userAuth: { token: 't', tenant: { id: 10 }, user: { id: 1 } } }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  Object.assign((appStartupManager as any).state, { authStatus: 'online', networkStatus: 'online' })
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    if (path === '/user/sync/public-config') return { data: JSON.parse(JSON.stringify(config)) }
    if (cloud === 'fails') throw new Error('unavailable')
    if (cloud === 'silent') return new Promise(() => {})
    if (method === 'POST') { beforePush?.(); beforePush = undefined }
    if (method === 'GET') return { data: { serverTime: new Date(Date.now() - ahead).toISOString(), todos: [...rows.values()] } }
    const synced = [], conflicts = []
    for (const { id, payload, updatedAt, version } of JSON.parse(JSON.stringify(body)).todos) {
      pushed.push({ id, ...payload })
      const row = rows.get(id)
      if (row && version <= row.version) { conflicts.push(row); continue }
      rows.set(id, { ...row, id, ...payload, updatedAt, version, deleted: false })
      synced.push(rows.get(id))
    }
    return { data: { synced, conflicts } }
  }) as any)
  shared()
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
afterAll(() => closeAllDatabases())

it('adds a shared to-do as the settings have it', async () => {
  shared({ completed: true })
  await apply()
  expect(await todo()).toMatchObject({ title: 'Follow up', completed: true })
})

describe('a completed to-do', () => {
  beforeEach(async () => {
    await apply()
    await sync()
    later()
    await hybridDataProvider.todos.update('follow-up', { completed: true } as any)
    expect(rows.get('follow-up')).toMatchObject({ completed: true })
    later()
  })

  it('stays completed after a restart, here and in the cloud', async () => {
    await apply()
    expect(await todo()).toMatchObject({ completed: true })
    await sync()
    expect(rows.get('follow-up')).toMatchObject({ completed: true })
  })

  it.each([false, true])('takes the new content and stays completed, also when the settings say %s', async completed => {
    shared({ title: 'Follow up this week', dueDate: '2026-12-31T00:00:00.000Z', completed }, 'second')
    await apply(false)
    expect(await todo()).toMatchObject({ title: 'Follow up this week', completed: true, dueDate: new Date('2026-12-31T00:00:00Z') })
    await sync()
    expect(rows.get('follow-up')).toMatchObject({ title: 'Follow up this week', completed: true })
  })
})

it('a restart is no edit, so a completion on another device is taken over', async () => {
  shared({ dueDate: '2026-12-31', contactIds: ['1@c.us'], autoExecute: true, executionConfig: { type: 'message', customMessage: 'Hi' } })
  await apply()
  await sync()
  const row = rows.get('follow-up')
  // Another device, before this one starts again. The cloud keeps the fields of the plan in another order.
  rows.set('follow-up', { ...row, completed: true, version: row.version + 1, updatedAt: new Date(now + 30_000).toISOString(),
    executionConfig: Object.fromEntries(Object.entries(row.executionConfig).reverse()) })
  later()
  pushed = []
  await apply()
  await sync()
  expect(pushed).toEqual([])
  expect(await todo()).toMatchObject({ completed: true })
  await apply()
  await sync()
  expect(pushed).toEqual([])
})

it('an executed to-do is not due again, and another device keeps its plan', async () => {
  const plan = { type: 'message', customMessage: 'Hi' }
  shared({ autoExecute: true, executionConfig: plan, executed: false })
  await apply()
  const executedAt = new Date(now)
  await db.todos.update('follow-up', { executed: true, executedAt, executionConfig: { ...plan, deviceId: 'elsewhere' } } as any)
  await apply()
  expect(await todo()).toMatchObject({ executed: true, executedAt, executionConfig: { ...plan, deviceId: 'elsewhere' } })
  shared({ autoExecute: true, executionConfig: { ...plan, customMessage: 'Hello' }, executed: false }, 'second')
  await apply(false)
  expect(await todo()).toMatchObject({ executed: true, executedAt, executionConfig: { type: 'message', customMessage: 'Hello', deviceId: 'elsewhere' } })
})

describe('a to-do that the user completed on another device', () => {
  const completeElsewhere = (at = now) => {
    const row = rows.get('follow-up')
    rows.set('follow-up', { ...row, completed: true, version: row.version + 1, updatedAt: new Date(at).toISOString() })
  }
  const expectBoth = async (fields: object) => {
    expect(await todo()).toMatchObject(fields)
    expect(rows.get('follow-up')).toMatchObject(fields)
  }

  beforeEach(async () => {
    await apply()
    await sync()
    later()
  })

  it.each([true, false])('stays completed when the settings changed after that (at a start: %s)', async force => {
    completeElsewhere()
    later()
    shared({ title: 'Follow up this week' }, 'second')
    await apply(force)
    expect(await todo()).toMatchObject({ title: 'Follow up this week', completed: true })
    await sync()
    await expectBoth({ title: 'Follow up this week', completed: true })
  })

  it('stays completed when the settings were applied several times before the sync', async () => {
    completeElsewhere()
    later()
    cloud = 'fails'
    for (const title of ['Second', 'Third', 'Fourth']) {
      shared({ title }, title)
      await apply(false)
      later()
    }
    expect(await todo()).toMatchObject({ title: 'Fourth', completed: false })
    cloud = 'on'
    await sync()
    // What the user did counts at once, and the new content comes with the next start.
    await expectBoth({ completed: true })
    await apply()
    await sync()
    await expectBoth({ title: 'Fourth', completed: true })
  })

  it('stays completed when that happens between the pull and the push', async () => {
    cloud = 'fails'
    for (const title of ['Second', 'Third']) {
      shared({ title }, title)
      await apply(false)
      later()
    }
    cloud = 'on'
    beforePush = () => completeElsewhere(now - 30_000)
    await sync()
    // The later edit wins as a whole. The next start brings the content again.
    await expectBoth({ title: 'Follow up', completed: true })
    later()
    await apply()
    await sync()
    await expectBoth({ title: 'Third', completed: true })
  })

  it('can be opened again here, also after the settings were applied', async () => {
    completeElsewhere()
    await sync()
    later()
    cloud = 'fails'
    shared({ title: 'Second' }, 'second')
    await apply(false)
    later()
    await db.todos.update('follow-up', { completed: false })
    later()
    shared({ title: 'Third' }, 'third')
    await apply(false)
    cloud = 'on'
    await sync()
    await expectBoth({ title: 'Third', completed: false })
  })

  it('is not opened by an edit from before, that the settings changed later', async () => {
    cloud = 'fails'
    await db.todos.update('follow-up', { contactIds: ['1@c.us'] })
    later()
    completeElsewhere()
    later()
    shared({ title: 'Second' }, 'second')
    await apply(false)
    cloud = 'on'
    await sync()
    await expectBoth({ completed: true })
  })

  it('stays completed on a device that got it from the settings only', async () => {
    completeElsewhere()
    await initializeDatabase(`public-todos-${databases++}`, { skipDefaults: true })
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
    later()
    cloud = 'fails'
    await apply()
    expect(await todo()).toMatchObject({ completed: false })
    cloud = 'on'
    await sync()
    await expectBoth({ completed: true })
  })
})

it('applies the settings when the cloud does not answer', async () => {
  // Only a new start fakes more than before.
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(now)
  cloud = 'silent'
  let applied: boolean | undefined
  void (appStartupManager as any).syncPublicConfig(true).then((result: boolean) => { applied = result })
  for (let second = 0; second < 20; second++) {
    await vi.advanceTimersByTimeAsync(1_000)
    // The database works without the timers.
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve))
  }
  expect(applied).toBe(true)
  expect(await todo()).toMatchObject({ title: 'Follow up' })
  // The request ends too, so the next sync can start.
  await vi.advanceTimersByTimeAsync(60_000)
})

it('does not ask the cloud without cloud sync in the plan', async () => {
  vi.spyOn(todoSyncManager, 'isUpToDate').mockResolvedValue('off')
  const run = vi.spyOn(todoSyncManager, 'performSync')
  await apply()
  expect(await todo()).toMatchObject({ title: 'Follow up' })
  expect(run).not.toHaveBeenCalled()
})

it('stops when the account changes while it waits', async () => {
  vi.spyOn(todoSyncManager, 'isUpToDate').mockImplementation(async () => {
    vi.spyOn(authService, 'getState').mockReturnValue({ userId: '2', userAuth: { token: 't', tenant: { id: 11 }, user: { id: 2 } } } as any)
    return 'failed'
  })
  expect(await (appStartupManager as any).syncPublicConfig(true)).toBe(false)
  expect(await db.todos.count()).toBe(0)
})

it.each(['soon', '2026-12-31'])('a date that cannot be read is no date and changes nothing again (before: %s)', async before => {
  shared({ dueDate: before })
  await apply()
  await sync()
  later()
  shared({ dueDate: 'someday' }, 'second')
  await apply(false)
  await sync()
  expect((await todo())!.dueDate).toBeUndefined()
  pushed = []
  for (let start = 0; start < 2; start++) {
    later()
    await apply()
    await sync()
  }
  expect(pushed).toEqual([])
})

describe('a plan that another device runs', () => {
  const plan = { type: 'message', customMessage: 'Hi' }
  const runsOn = (id: string) => {
    const row = rows.get('follow-up')
    rows.set('follow-up', { ...row, version: row.version + 1, updatedAt: new Date(now).toISOString(), executionConfig: { ...row.executionConfig, deviceId: id } })
  }
  const expectBoth = async (fields: object) => {
    expect(await todo()).toMatchObject(fields)
    expect(rows.get('follow-up')).toMatchObject(fields)
  }

  beforeEach(async () => {
    shared({ autoExecute: true, executionConfig: plan })
    await apply()
    await sync()
    expect(rows.get('follow-up').executionConfig.deviceId).toBe(deviceId())
    later()
  })

  it('stays there when a new device gets it from the settings before its first sync', async () => {
    runsOn('elsewhere')
    await initializeDatabase(`public-todos-${databases++}`, { skipDefaults: true })
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
    later()
    cloud = 'fails'
    await apply()
    cloud = 'on'
    await sync()
    await expectBoth({ autoExecute: true, executionConfig: { ...plan, deviceId: 'elsewhere' } })
  })

  it('stays there when the user moved it and the settings changed here before the sync', async () => {
    runsOn('elsewhere')
    later()
    cloud = 'fails'
    shared({ title: 'New title', autoExecute: true, executionConfig: { ...plan, customMessage: 'Hello' } }, 'second')
    await apply(false)
    cloud = 'on'
    await sync()
    await expectBoth({ executionConfig: { deviceId: 'elsewhere' } })
    await apply()
    await sync()
    await expectBoth({ title: 'New title', executionConfig: { type: 'message', customMessage: 'Hello', deviceId: 'elsewhere' } })
  })

  it('stays here when this device runs it', async () => {
    cloud = 'fails'
    shared({ title: 'New title', autoExecute: true, executionConfig: plan }, 'second')
    await apply(false)
    cloud = 'on'
    await sync()
    await expectBoth({ title: 'New title', executionConfig: { ...plan, deviceId: deviceId() } })
  })
})

describe('the due date of the settings', () => {
  beforeEach(async () => {
    shared({ dueDate: '2026-12-31T09:00:00Z' })
    await apply()
    await sync()
    expect((await todo())!.dueDate).toEqual(new Date('2026-12-31T09:00:00Z'))
    later()
  })

  it('is cleared with null, also in the cloud', async () => {
    shared({ dueDate: null }, 'second')
    await apply(false)
    await sync()
    expect((await todo())!.dueDate).toBeUndefined()
    expect(rows.get('follow-up').dueDate).toBeFalsy()
  })

  it('stays when the settings do not have the field', async () => {
    shared({ title: 'New title' }, 'second')
    await apply(false)
    await sync()
    expect(await todo()).toMatchObject({ title: 'New title', dueDate: new Date('2026-12-31T09:00:00Z') })
  })
})

it('spaces around the title change nothing', async () => {
  shared({ title: ' Follow up ' })
  await apply()
  await sync()
  expect(rows.get('follow-up')).toMatchObject({ title: 'Follow up' })
  pushed = []
  later()
  await apply()
  await sync()
  expect(pushed).toEqual([])
})

describe('what the user did on one device and the administrator changed', () => {
  // Each device has its own database and clock. Both use the same cloud.
  type Device = { name: string; ahead: number }
  const use = async ({ name, ahead: clock }: Device) => {
    ahead = clock
    vi.setSystemTime(now + ahead)
    ;(todoSyncManager as any).answered = null
    ;(todoSyncManager as any).clock = null
    await initializeDatabase(name, { skipDefaults: true })
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  }
  const wait = () => { now += 60_000; vi.setSystemTime(now + ahead) }
  const start = async () => { await apply(); await sync() }
  const offline = (off: boolean) => { cloud = off ? 'fails' : 'on' }

  const cases = [false, true].flatMap(completed => [false, true].flatMap(userOffline => ['admin', 'user'].flatMap(first =>
    ['the other device', 'this device', 'a new device'].flatMap(applies => [0, 30, -30].map(minutes => ({ completed, userOffline, first, applies, minutes }))))))

  it.each(cases)('completed $completed, offline $userOffline, first $first, applied by $applies, clock $minutes', async ({ completed, userOffline, first, applies, minutes }) => {
    const run = databases++
    const a: Device = { name: `matrix-a-${run}`, ahead: minutes * 60_000 }
    const b: Device = { name: `matrix-b-${run}`, ahead: -minutes * 60_000 }
    const c: Device = { name: `matrix-c-${run}`, ahead: minutes * 60_000 }
    shared({ completed: false })
    await use(b)
    await start()
    if (!completed) {
      // It is open again after it was completed.
      wait()
      await hybridDataProvider.todos.update('follow-up', { completed: true } as any)
      await sync()
    }
    await use(a)
    await start()
    expect(await todo()).toMatchObject({ completed: !completed })

    const userChanges = async () => {
      wait()
      await use(b)
      // This device knows the time of the server from before.
      await sync()
      offline(userOffline)
      await hybridDataProvider.todos.update('follow-up', { completed } as any)
      offline(false)
    }
    const adminChanges = async () => {
      wait()
      shared({ title: 'New title', completed: false }, 'second')
      if (applies === 'this device') return
      await use(applies === 'a new device' ? c : a)
      // The first sync fails here, so the device does not know what the user did.
      offline(true)
      await apply()
      offline(false)
      await sync()
    }
    const both = first === 'admin' ? [adminChanges, userChanges] : [userChanges, adminChanges]
    for (const change of both) await change()

    // The device of the user sends what it did, and it counts from now on.
    wait()
    await use(b)
    await sync()
    expect(await todo()).toMatchObject({ completed })
    expect(rows.get('follow-up')).toMatchObject({ completed })
    // Two starts of each device bring everything everywhere.
    for (const device of [a, b, c, a, b, c]) {
      wait()
      await use(device)
      await start()
      expect(await todo()).toMatchObject({ completed })
    }
    pushed = []
    for (const device of [a, b, c]) {
      wait()
      await use(device)
      await start()
      expect(await todo()).toMatchObject({ title: 'New title', completed })
    }
    expect(rows.get('follow-up')).toMatchObject({ title: 'New title', completed })
    expect(pushed).toEqual([])
  })
})

it('has the present time as its creation on a device that gets it from the cloud', async () => {
  await apply()
  await sync()
  await initializeDatabase(`public-todos-${databases++}`, { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await sync()
  expect((await todo())!.createdAt).toEqual(new Date(now))
})

it('takes the to-do of another workspace after the first sync there failed', async () => {
  await apply()
  await sync()
  // This workspace has the same shared to-do, which the user completed there.
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userAuth: { token: 't', tenant: { id: 11 }, user: { id: 1 } } }) as any)
  rows.set('follow-up', { ...rows.get('follow-up'), completed: true, version: 1, updatedAt: new Date(now - 30_000).toISOString() })
  shared({ title: 'New title' }, 'second')
  cloud = 'fails'
  await apply()
  cloud = 'on'
  await sync()
  expect(await todo()).toMatchObject({ completed: true })
  await apply()
  await sync()
  expect(await todo()).toMatchObject({ title: 'New title', completed: true })
  expect(rows.get('follow-up')).toMatchObject({ title: 'New title', completed: true })
})
