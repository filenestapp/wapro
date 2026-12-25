import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStartupManager } from '../../src/services/appStartupManager'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { hybridDataProvider as user } from '../../src/services/dataProviders/hybridProvider'
import { actionSyncManager } from '../../src/services/sync/actionSyncManager'
import { knowledgeSyncManager } from '../../src/services/sync/knowledgeSyncManager'
import { messageSyncManager } from '../../src/services/sync/messageSyncManager'
import { pluginSyncManager } from '../../src/services/sync/pluginSyncManager'
import { planSettingsSync, syncUserSettings } from '../../src/services/sync/settingsSyncManager'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

const schedule = { enabled: true, type: 'interval', intervalHours: 1 }
let config: any
// The settings of the user in the cloud, or null when it does not answer.
let settings: Map<string, any> | null
let tenant: number
let userId: string
let databases = 0

const newDevice = async () => {
  await initializeDatabase(`shared-content-${databases++}`, { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
}
const apply = async () => expect(await (appStartupManager as any).syncPublicConfig(true)).toBe(true)
const flow = async () => {
  const { action, ...row } = (await db.actions.get('f'))!
  return { ...row, action: typeof action === 'string' ? JSON.parse(action) : action }
}
const isThere = async () => Promise.all([db.messages.get('m'), db.actions.get('f'), db.plugins.get('p'), db.todos.get('t')].map(async row => !!(await row)))
const turnOff = async () => {
  await user.messages.update('m', { isActive: false })
  await user.actions.update('f', { action: { actionId: 'act_1', contextCount: 0, schedule: { ...schedule, enabled: false, intervalHours: 0 } } })
  await user.plugins.toggle('p', false)
}
const expectOff = async () => {
  expect((await db.messages.get('m'))!.isActive).toBe(false)
  expect((await flow()).action.schedule.enabled).toBe(false)
  expect((await db.plugins.get('p'))!.enabled).toBe(false)
}

beforeEach(async () => {
  localStorage.clear()
  tenant = 10
  userId = '1'
  await newDevice()
  // Not online, so the edits of the user stay here.
  user.setOnlineStatus(false)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId, userAuth: { token: 't', tenant: { id: tenant }, user: { id: Number(userId) } } }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockImplementation(() => userId !== '0')
  Object.assign((appStartupManager as any).state, { authStatus: 'online', networkStatus: 'online' })
  vi.spyOn(todoSyncManager, 'isUpToDate').mockResolvedValue('off')
  for (const manager of [messageSyncManager, actionSyncManager, pluginSyncManager, knowledgeSyncManager]) vi.spyOn(manager, 'syncAll').mockResolvedValue({ status: 'skipped' })
  settings = new Map()
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    if (settings && path.startsWith('/user/settings')) {
      const key = decodeURIComponent(path.split('/')[3] ?? '')
      if (method === 'PUT') settings.set(key, { key, value: body.value, updatedAt: new Date().toISOString() })
      return { data: method === 'PUT' ? { setting: settings.get(key) } : { settings: [...settings.values()] } }
    }
    if (path !== '/user/sync/public-config') throw new Error('unavailable')
    return { data: JSON.parse(JSON.stringify(config)) }
  }) as any)
  config = {
    enabled: true, updatedAt: 'first',
    messageTemplates: [{ id: 'm', template: 'Hi', content: 'Hello' }],
    tasks: [{ id: 't', title: 'Follow up' }],
    flows: [{ id: 'f', name: 'Flow', action: { actionId: 'act_1', contextCount: 0, schedule } }],
    plugins: [{ id: 'p', name: 'CRM', actionId: 'act_1' }],
  }
  await apply()
  expect(await isThere()).toEqual([true, true, true, true])
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => closeAllDatabases())

describe('what the user turned off', () => {
  beforeEach(turnOff)

  it('stays off after a restart', async () => {
    await apply()
    await apply()
    await expectOff()
  })

  it('takes new content and stays off', async () => {
    config.messageTemplates[0].content = 'Good morning'
    config.flows[0].action = { actionId: 'act_2', contextCount: 0, schedule: { ...schedule, intervalHours: 2 } }
    config.plugins[0].name = 'New CRM'
    await apply()
    await expectOff()
    expect(await db.messages.get('m')).toMatchObject({ content: 'Good morning' })
    expect((await flow()).action).toMatchObject({ actionId: 'act_2' })
    expect(await db.plugins.get('p')).toMatchObject({ name: 'New CRM' })
  })

  it('stays off when an administrator turns it off and on again', async () => {
    const [template, plugin] = [config.messageTemplates[0], config.plugins[0]]
    Object.assign(template, { isActive: false })
    Object.assign(plugin, { enabled: false })
    config.flows[0].action.schedule = { ...schedule, enabled: false }
    await apply()
    template.isActive = plugin.enabled = true
    config.flows[0].action.schedule = schedule
    await apply()
    await expectOff()
  })

  it('stays off on a device that got it from the cloud', async () => {
    const rows = [(await db.messages.get('m'))!, (await db.actions.get('f'))!, (await db.plugins.get('p'))!] as const
    await newDevice()
    await db.messages.put(rows[0])
    await db.actions.put(rows[1])
    await db.plugins.put(rows[2])
    await apply()
    await apply()
    await expectOff()
  })

  it('can be turned on again', async () => {
    await user.plugins.toggle('p', true)
    await apply()
    expect(await db.plugins.get('p')).toMatchObject({ enabled: true })
  })
})

it('an administrator can turn off and on what the user did not touch', async () => {
  for (const on of [false, true]) {
    config.messageTemplates[0].isActive = config.plugins[0].enabled = on
    config.flows[0].action.schedule = { ...schedule, enabled: on }
    await apply()
    expect([(await db.messages.get('m'))!.isActive, (await flow()).action.schedule.enabled, (await db.plugins.get('p'))!.enabled]).toEqual([on, on, on])
  }
})

it('a Flow that the user turned from background to manual stays manual', async () => {
  config.flows = [{ id: 'b', name: 'Flow', action: { actionId: 'act_1' }, label: 'backend' }]
  await apply()
  await user.actions.update('b', { label: 'frontend' })
  await apply()
  expect(await db.actions.get('b')).toMatchObject({ label: 'frontend' })
})

it('a Flow keeps when it runs next, also after the scheduler wrote it', async () => {
  const { action } = await flow()
  const runs = { nextRunAt: '2026-12-24T12:00:00.000Z', runCount: 3 }
  await db.actions.update('f', { action: JSON.stringify({ ...action, schedule: { ...action.schedule, ...runs } }) })
  config.flows[0].name = 'New name'
  await apply()
  expect(await flow()).toMatchObject({ name: 'New name', action: { schedule: { ...schedule, ...runs } } })
})

describe('the choice of the user on several devices', () => {
  const states = async () => [(await db.messages.get('m'))!.isActive, (await flow()).action.schedule?.enabled ?? false, (await db.plugins.get('p'))!.enabled]
  const share = async (on: boolean) => {
    config.messageTemplates[0].isActive = config.plugins[0].enabled = on
    config.flows[0].action.schedule = { ...schedule, enabled: on }
    await apply()
  }
  const rows = async () => [(await db.messages.get('m'))!, (await db.actions.get('f'))!, (await db.plugins.get('p'))!] as const
  const receive = async (from: Awaited<ReturnType<typeof rows>>) => {
    await db.messages.put(from[0])
    await db.actions.put(from[1])
    await db.plugins.put(from[2])
  }
  const turnOn = async () => {
    await user.messages.update('m', { isActive: true })
    await user.actions.update('f', { action: { actionId: 'act_1', contextCount: 0, schedule } })
    await user.plugins.toggle('p', true)
  }
  const on = [true, true, true], off = [false, false, false]

  it('off by an administrator, on by the user, on by an administrator, then off by the user stays off', async () => {
    await share(false)
    await turnOn()
    await apply()
    expect(await states()).toEqual(on)
    await share(true)
    await turnOff()
    await apply()
    await apply()
    expect(await states()).toEqual(off)
  })

  it('a state that came from the cloud is not a choice, so an administrator can still change it', async () => {
    const shared = JSON.parse(JSON.stringify(config))
    await share(false)
    const sent = await rows()
    // A second device that knew the content as turned on.
    await newDevice()
    const current = config
    config = shared
    await apply()
    expect(await states()).toEqual(on)
    config = current
    await receive(sent)
    await apply()
    expect(await states()).toEqual(off)
    await share(true)
    expect(await states()).toEqual(on)
  })

  it('counts on a second device, also when only the setting arrived', async () => {
    user.setOnlineStatus(true)
    await turnOff()
    await newDevice()
    await apply()
    expect(await states()).toEqual(off)
    await share(false)
    await share(true)
    expect(await states()).toEqual(off)
  })

  it('an administrator does not turn anything on or off while the choices of the user are unknown', async () => {
    settings = null
    config.plugins[0].name = 'New CRM'
    await share(false)
    expect(await states()).toEqual(on)
    expect(await db.plugins.get('p')).toMatchObject({ name: 'New CRM' })
    settings = new Map()
    await apply()
    expect(await states()).toEqual(off)
  })

  it('ends when the user deletes the item, so it starts as shared when it is shared again', async () => {
    await turnOff()
    await user.messages.delete('m')
    await user.actions.delete('f')
    await user.plugins.delete('p')
    const before = config
    config = { ...config, messageTemplates: [], flows: [], plugins: [] }
    await apply()
    config = before
    await apply()
    expect(await states()).toEqual(on)
  })

  it('is only noted for shared content, and with a short key that is safe in an address', async () => {
    user.setOnlineStatus(true)
    const odd = `a/b?c#d 名${'x'.repeat(300)}`
    config.plugins.push({ id: odd, name: 'Odd ID', actionId: 'act_1' })
    await apply()
    await user.plugins.create({ id: 'own', name: 'Own', actionId: 'act_1', enabled: true } as any)
    await user.plugins.toggle('own', false)
    await user.plugins.toggle(odd, false)
    await user.plugins.update('p', { name: 'My CRM' })
    expect([...settings!.keys()]).toEqual([expect.stringMatching(/^sharedChoice:10:1:plugins:[\w]{1,20}$/)])
    await newDevice()
    await apply()
    expect(await db.plugins.get(odd)).toMatchObject({ enabled: false })
  })
})

it('an administrator can clear a field with null, and one that is missing stays', async () => {
  config.messageTemplates[0].workflowId = 'act_1'
  config.flows[0].description = 'Daily'
  config.plugins[0].syncActionId = 'act_2'
  await apply()
  delete config.messageTemplates[0].workflowId
  delete config.plugins[0].syncActionId
  await apply()
  expect(await db.messages.get('m')).toMatchObject({ workflowId: 'act_1' })
  expect(await db.plugins.get('p')).toMatchObject({ syncActionId: 'act_2' })
  config.messageTemplates[0].workflowId = config.flows[0].description = config.plugins[0].syncActionId = null
  await apply()
  expect((await db.messages.get('m'))!.workflowId).toBeFalsy()
  expect((await db.actions.get('f'))!.description).toBeFalsy()
  expect((await db.plugins.get('p'))!.syncActionId).toBeFalsy()
})

describe('when a shared Flow runs next', () => {
  const runs = { nextRunAt: '2026-12-24T12:00:00.000Z', runCount: 3 }
  const save = (changes: object) => user.actions.update('f', { action: { actionId: 'act_1', contextCount: 0, schedule: { ...schedule, ...runs, ...changes } } })
  const now = () => flow().then(({ action }) => action.schedule)

  it('stays after it was saved in the Flows page, which adds fields', async () => {
    await save({ intervalDays: 0, intervalMinutes: 0, timezone: 'Asia/Singapore', startTime: '' })
    await apply()
    await apply()
    expect(await now()).toMatchObject({ enabled: true, ...runs })
  })

  it.each([
    ['another interval', { intervalHours: 2 }],
    ['a start time', { startTime: '09:00' }],
  ])('is set again for %s', async (_name, change) => {
    await save({ intervalDays: 1 })
    config.flows[0].action.schedule = { ...schedule, ...change }
    await apply()
    const first = await now()
    expect(first).toMatchObject({ enabled: true, ...change, runCount: 3 })
    expect(first).not.toHaveProperty('intervalDays')
    expect(Date.parse(first.nextRunAt)).toBeGreaterThan(Date.now())
    await apply()
    expect(await now()).toEqual(first)
  })

  it('is set when the user turned it on elsewhere and the Flow did not arrive here yet', async () => {
    await turnOff()
    const [choice] = (await db.settings.toArray()).filter(({ key }) => key.startsWith('sharedChoice:') && key.includes(':actions:'))
    expect(choice.value).not.toBe('schedule')
    await db.settings.put({ ...choice, value: 'schedule' })
    await apply()
    expect((await now()).enabled).toBe(true)
    expect(Date.parse((await now()).nextRunAt)).toBeGreaterThan(Date.now())
  })

  it.each(['9am', '09', 900])('is left out when the start time is %o, and everything else still arrives', async startTime => {
    await user.actions.delete('f')
    config.flows.push({ id: 'g', name: 'Odd', action: { actionId: 'act_1', contextCount: 0, schedule: { ...schedule, startTime } } }, { id: 'h', name: 'Next', action: { actionId: 'act_1', contextCount: 0, schedule } })
    config.plugins.push({ id: 'q', name: 'After it', actionId: 'act_1' })
    await apply()
    expect(await db.plugins.get('q')).toBeTruthy()
    const plan = async (id: string) => { const { action } = (await db.actions.get(id))!; return (typeof action === 'string' ? JSON.parse(action) : action).schedule }
    expect((await plan('g')).nextRunAt).toBeUndefined()
    expect((await plan('h')).nextRunAt).toBeTruthy()
    const before = await db.actions.toArray()
    await apply()
    // The deleted one stays deleted, and nothing is written again.
    expect(await db.actions.toArray()).toEqual(before)
    expect(await db.actions.get('f')).toBeUndefined()
    // Also when it replaces a valid time, and it runs again when it is corrected.
    config.flows[2].action.schedule = { ...schedule, startTime }
    await apply()
    expect((await plan('h')).nextRunAt).toBeUndefined()
    config.flows[2].action.schedule = { ...schedule, startTime: '09:00' }
    await apply()
    expect(Date.parse((await plan('h')).nextRunAt)).toBeGreaterThan(Date.now())
  })

  it('keeps the claim of a run that is under way when the times change', async () => {
    await save({ lastClaimId: 'claim' })
    config.flows[0].action.schedule = { ...schedule, intervalHours: 2 }
    await apply()
    expect(await now()).toMatchObject({ intervalHours: 2, lastClaimId: 'claim' })
  })

  it('a late run counts only for the times it had, and only on this side', async () => {
    const marks = { lateRunAt: '2030-01-08T08:00:00.000Z', skippedRunAt: '2030-01-08T09:00:00.000Z' }
    await save(marks)
    config.flows[0].name = 'New name'
    config.flows[0].action.schedule = { ...schedule, lateRunAt: 'other', skippedRunAt: 'other' }
    await apply()
    expect(await now()).toMatchObject(marks)
    config.flows[0].action.schedule = { ...config.flows[0].action.schedule, intervalHours: 2 }
    await apply()
    expect(await now()).toMatchObject({ intervalHours: 2 })
    expect(await now()).not.toHaveProperty('lateRunAt')
    expect(await now()).not.toHaveProperty('skippedRunAt')
  })

  it('is set for a new one', async () => {
    expect(Date.parse((await now()).nextRunAt)).toBeGreaterThan(Date.now())
  })

  it.each([[{ ...schedule, enabled: false }], [undefined]])('is set again when an administrator turns it off and on (%o)', async off => {
    await save({})
    config.flows[0].action.schedule = off
    await apply()
    expect((await now()).enabled).toBe(false)
    config.flows[0].action.schedule = schedule
    await apply()
    expect((await now()).enabled).toBe(true)
    expect(Date.parse((await now()).nextRunAt)).toBeGreaterThan(Date.now())
  })
})

describe('content without an ID of its own', () => {
  it('is not added again, takes new content, and stays deleted', async () => {
    config.messageTemplates = [{ template: 'Hi', content: 'One' }, { template: 'Hi', content: 'Two' }]
    config.tasks = [{ title: 'Call' }]
    const templates = async () => (await db.messages.toArray()).filter(row => row.id !== 'm')
    const todos = async () => (await db.todos.toArray()).filter(row => row.id !== 't')
    await apply()
    await apply()
    expect((await templates()).map(row => row.content).sort()).toEqual(['One', 'Two'])
    expect(await todos()).toHaveLength(1)
    config.messageTemplates[1].content = 'Three'
    await apply()
    expect((await templates()).map(row => row.content).sort()).toEqual(['One', 'Three'])
    await user.messages.delete((await templates()).find(row => row.content === 'One')!.id!)
    await user.todos.delete((await todos())[0].id!)
    await apply()
    expect((await templates()).map(row => row.content)).toEqual(['Three'])
    expect(await todos()).toEqual([])
  })

  it('of two items with the same ID the first one counts, and nothing is written again', async () => {
    config.messageTemplates.push({ id: 'm', template: 'Hi', content: 'Second' })
    config.plugins.push({ id: 'p', name: 'Second', actionId: 'act_1' })
    config.tasks.push({ id: 't', title: 'Second' })
    const rows = () => Promise.all([db.messages.get('m'), db.plugins.get('p'), db.todos.get('t')])
    const before = await rows()
    await apply()
    expect(await rows()).toEqual(before)
    expect(before).toMatchObject([{ content: 'Hello' }, { name: 'CRM' }, { title: 'Follow up' }])
  })
})

describe('what the user deleted', () => {
  beforeEach(async () => {
    await user.messages.delete('m')
    await user.actions.delete('f')
    await user.plugins.delete('p')
    await user.todos.delete('t')
  })

  it('stays deleted, also with new content', async () => {
    await apply()
    expect(await isThere()).toEqual([false, false, false, false])
    config.messageTemplates[0].content = config.tasks[0].title = config.flows[0].name = config.plugins[0].name = 'New'
    await apply()
    expect(await isThere()).toEqual([false, false, false, false])
  })

  it('comes back when it is shared again', async () => {
    const before = config
    config = { ...config, messageTemplates: [], tasks: [], flows: [], plugins: [] }
    await apply()
    config = before
    await apply()
    expect(await isThere()).toEqual([true, true, true, true])
  })

  it('does not count for another workspace', async () => {
    tenant = 11
    await apply()
    expect(await isThere()).toEqual([true, true, true, true])
  })
})

it('writes nothing when nothing changed', async () => {
  const rows = () => Promise.all([db.messages.get('m'), db.actions.get('f'), db.plugins.get('p'), db.todos.get('t')])
  const before = await rows()
  const syncs = [messageSyncManager, actionSyncManager, pluginSyncManager].map(manager => vi.mocked(manager.syncAll).mock.calls.length)
  await apply()
  expect(await rows()).toEqual(before)
  expect([messageSyncManager, actionSyncManager, pluginSyncManager].map(manager => vi.mocked(manager.syncAll).mock.calls.length)).toEqual(syncs)
})

it('first takes over what the user did on another device', async () => {
  vi.mocked(pluginSyncManager.syncAll).mockImplementation(async () => {
    await db.plugins.update('p', { enabled: false })
    return { status: 'succeeded' }
  })
  vi.mocked(messageSyncManager.syncAll).mockImplementation(async () => {
    await db.messages.delete('m')
    return { status: 'succeeded' }
  })
  config.plugins[0].name = config.messageTemplates[0].content = 'New'
  await apply()
  expect(await db.plugins.get('p')).toMatchObject({ name: 'New', enabled: false })
  expect(await db.messages.get('m')).toBeUndefined()
})

it('a deletion on another device reaches a device that got the to-do from the settings only', async () => {
  // This device knows the to-do from the shared configuration, and the cloud has it as deleted.
  vi.mocked(apiClient.request).mockImplementation((async (path: string, { method = 'GET' }: any = {}) => {
    if (path === '/user/sync/public-config') return { data: JSON.parse(JSON.stringify(config)) }
    if (method === 'GET') return { data: { serverTime: new Date().toISOString(), todos: [] } }
    return { data: { synced: [], conflicts: [{ id: 't', title: 'Follow up', deleted: true, version: 2, updatedAt: new Date(Date.now() - 60_000).toISOString() }] } }
  }) as any)
  expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
  expect(await db.todos.get('t')).toBeUndefined()
  await apply()
  expect(await db.todos.get('t')).toBeUndefined()
})

describe('a to-do that is shared again after the user deleted it', () => {
  // The rules of cloud_todo_service.go.
  let stored: any
  const time = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
  const sync = async () => expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })

  beforeEach(async () => {
    stored = { id: 't', title: 'Follow up', deleted: true, version: 4, updatedAt: time(-30) }
    vi.mocked(apiClient.request).mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
      if (path === '/user/sync/public-config') return { data: JSON.parse(JSON.stringify(config)) }
      if (method === 'GET') return { data: { serverTime: time(0), todos: [] } }
      const item = body.todos.find((todo: any) => todo.id === 't')
      if (!item) return { data: { synced: [], conflicts: [] } }
      if (item.version <= stored.version || (stored.deleted && item.updatedAt <= stored.updatedAt)) return { data: { synced: [], conflicts: [stored] } }
      stored = { id: 't', ...item.payload, deleted: false, version: item.version, updatedAt: item.updatedAt }
      return { data: { synced: [stored], conflicts: [] } }
    }) as any)
    await user.todos.delete('t')
    const tasks = config.tasks
    config.tasks = []
    await apply()
    config.tasks = tasks
  })

  it('stays, and the cloud has it again', async () => {
    config.updatedAt = time(-10)
    await apply()
    await sync()
    await sync()
    expect(await db.todos.get('t')).toMatchObject({ title: 'Follow up' })
    expect(stored).toMatchObject({ title: 'Follow up', deleted: false })
    await apply()
    expect(await db.todos.get('t')).toMatchObject({ title: 'Follow up' })
  })

  it('is removed when the user deleted it on another device after that', async () => {
    config.updatedAt = time(-40)
    await apply()
    await sync()
    expect(await db.todos.get('t')).toBeUndefined()
    await apply()
    expect(await db.todos.get('t')).toBeUndefined()
    expect(stored.deleted).toBe(true)
  })
})

it('the notes of this device are not sent to the cloud', async () => {
  const setting = (await db.settings.get('sharedContent'))!
  expect(setting.value).toMatchObject({ given: { '10:1': { plugins: { p: 'on' } } } })
  expect(planSettingsSync([setting], []).toUpload).toEqual([])
})

describe('shared knowledge', () => {
  const titles = async () => (await db.knowledgeEntries.toArray()).map(entry => entry.title).sort()
  const entry = async (title: string) => (await db.knowledgeEntries.toArray()).find(row => row.title === title)!
  const share = async (...knowledgeBase: any[]) => { config.knowledgeBase = knowledgeBase; await apply() }
  const hours = { id: 'k', title: 'Hours', answer: '9-6' }

  beforeEach(() => share(hours))

  it('brings new content and a new title', async () => {
    await share({ ...hours, answer: '9-5' })
    expect(await entry('Hours')).toMatchObject({ id: 'k', answer: '9-5' })
    await share({ ...hours, title: 'Opening hours' })
    expect(await titles()).toEqual(['Opening hours'])
  })

  it('writes nothing when nothing changed', async () => {
    const before = await db.knowledgeEntries.toArray()
    const syncs = vi.mocked(knowledgeSyncManager.syncAll).mock.calls.length
    await apply()
    expect(await db.knowledgeEntries.toArray()).toEqual(before)
    expect(knowledgeSyncManager.syncAll).toHaveBeenCalledTimes(syncs)
  })

  it.each([
    ['nothing changed', hours],
    ['new content', { ...hours, answer: '9-5' }],
    ['a new title', { ...hours, title: 'Opening hours' }],
    ['a new ID', { ...hours, id: 'k2' }],
    ['no ID any more', { title: 'Hours', answer: '9-6' }],
  ])('stays deleted with %s', async (_name, item) => {
    await user.knowledge.delete('k')
    await share(item)
    expect(await titles()).toEqual([])
    await share({ ...item, answer: 'Changed again' })
    expect(await titles()).toEqual([])
  })

  it('stays deleted without an ID in the first start after it', async () => {
    await initializeDatabase(`shared-content-${databases++}`, { skipDefaults: true })
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
    await share({ title: 'Prices', answer: '10' })
    await user.knowledge.delete((await entry('Prices')).id!)
    await apply()
    expect(await titles()).toEqual([])
  })

  it.each([
    ['title', { id: 'k2', title: ' hours', answer: 'Second' }],
    ['ID', { id: 'k', title: 'Second', answer: 'Second' }],
  ])('of two entries with the same %s the first one counts, also after it was deleted', async (_name, second) => {
    await share(hours, second)
    const before = await db.knowledgeEntries.toArray()
    expect(before).toMatchObject([{ title: 'Hours', answer: '9-6' }])
    await apply()
    expect(await db.knowledgeEntries.toArray()).toEqual(before)
    await user.knowledge.delete('k')
    await apply()
    await apply()
    expect(await titles()).toEqual([])
  })

  it('stays deleted without an ID, when it gets one, and then with a new title', async () => {
    await share({ title: 'Prices', answer: '10' })
    await user.knowledge.delete((await entry('Prices')).id!)
    await share({ title: ' prices ', answer: '20' })
    await share({ id: 'new', title: 'Prices', answer: '20' })
    await share({ id: 'new', title: 'Price list', answer: '20' })
    expect(await titles()).not.toContain('Prices')
    expect(await titles()).not.toContain('Price list')
  })

  it('a new entry with the old title of a renamed one is an entry of its own', async () => {
    await share({ ...hours, title: 'Opening hours' }, { id: 'k2', title: 'Hours', answer: 'New' })
    expect(await entry('Opening hours')).toMatchObject({ id: 'k', answer: '9-6' })
    expect(await entry('Hours')).toMatchObject({ id: 'k2', answer: 'New' })
    const before = await db.knowledgeEntries.toArray()
    await apply()
    expect(await db.knowledgeEntries.toArray()).toEqual(before)
  })

  it('leaves an entry alone that the user wrote instead', async () => {
    await user.knowledge.delete('k')
    await user.knowledge.create({ title: 'Hours', answer: 'Ask me' } as any)
    await share({ ...hours, answer: '9-5' })
    expect(await db.knowledgeEntries.toArray()).toMatchObject([{ title: 'Hours', answer: 'Ask me' }])
  })

  it('leaves an entry alone that the user wrote instead of one without an ID', async () => {
    await share({ title: 'Prices', answer: '10' })
    await user.knowledge.delete((await entry('Prices')).id!)
    await user.knowledge.create({ title: 'Prices', answer: 'Ask me' } as any)
    await share({ title: 'Prices', answer: '12' })
    await share({ title: 'Prices', answer: '13' })
    expect((await db.knowledgeEntries.toArray()).filter(({ title }) => title === 'Prices')).toMatchObject([{ answer: 'Ask me' }])
  })

  it('adds one without an ID again next to the one that the user renamed, once and for every account', async () => {
    const both = async () => (await db.knowledgeEntries.toArray()).map(({ title }) => title).filter(title => title !== 'Hours').sort()
    await share({ title: 'Prices', answer: '10' })
    userId = '2'
    await apply()
    userId = '1'
    await user.knowledge.update((await entry('Prices')).id!, { title: 'My prices' } as any)
    userId = '2'
    await apply()
    expect(await both()).toEqual(['My prices', 'Prices'])
    userId = '1'
    await apply()
    await apply()
    expect(await both()).toEqual(['My prices', 'Prices'])
  })

  it('adds a new entry with the old title of a deleted one', async () => {
    await user.knowledge.delete('k')
    await share({ ...hours, title: 'Opening hours' }, { id: 'k2', title: 'Hours', answer: 'New' })
    expect(await titles()).toEqual(['Hours'])
    expect(await entry('Hours')).toMatchObject({ id: 'k2', answer: 'New' })
  })

  it('comes back when it is shared again', async () => {
    await user.knowledge.delete('k')
    await share()
    await share(hours)
    expect(await titles()).toEqual(['Hours'])
  })

  it('still takes over an entry of the user with the same title', async () => {
    await user.knowledge.create({ id: 'mine', title: 'Prices', answer: 'Mine' } as any)
    await share(hours, { id: 'p1', title: 'Prices', answer: '10' })
    expect(await entry('Prices')).toMatchObject({ id: 'mine', answer: '10' })
    await user.knowledge.delete('mine')
    await apply()
    expect(await titles()).toEqual(['Hours'])
  })

  it('first takes over a deletion on another device', async () => {
    vi.mocked(knowledgeSyncManager.syncAll).mockImplementation(async () => {
      await db.knowledgeEntries.delete('k')
      return { status: 'succeeded' }
    })
    await share({ ...hours, answer: '9-5' })
    expect(await titles()).toEqual([])
  })
})

describe('who decides, in every combination', () => {
  // Each device has its own database, and each account its own cloud settings. Rows reach the other device of an
  // account as with a sync, and the device sends its waiting settings when it is online again.
  const clouds = new Map<string, Map<string, any>>()
  const kinds = ['messages', 'actions', 'plugins'] as const
  const ids = { messages: 'm', actions: 'f', plugins: 'p' }
  let connected: boolean

  const use = async (device: string, account: string) => {
    userId = account
    if (!clouds.has(account)) clouds.set(account, new Map())
    settings = connected ? clouds.get(account)! : null
    await initializeDatabase(device, { skipDefaults: true })
    await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  }
  const goOffline = (off: boolean) => { connected = !off; settings = off ? null : clouds.get(userId)!; user.setOnlineStatus(!off) }
  const start = async () => { await apply(); await syncUserSettings().catch(() => undefined) }
  const rowsHere = async () => Object.fromEntries(await Promise.all(kinds.map(async kind => [kind, await (db as any)[kind].get(ids[kind])])))
  const carry = async (rows: Record<string, any>) => {
    for (const kind of kinds) {
      if (rows[kind]) await (db as any)[kind].put(rows[kind])
      else await (db as any)[kind].delete(ids[kind])
    }
  }
  const states = async () => {
    const { messages, actions, plugins } = await rowsHere()
    const plan = actions && (typeof actions.action === 'string' ? JSON.parse(actions.action) : actions.action).schedule
    // One that is on but has no time for its next run never runs.
    return [messages?.isActive, actions && (plan?.enabled ? !!plan.nextRunAt || 'never runs' : false), plugins?.enabled]
  }
  const share = (on: boolean) => {
    config.messageTemplates[0].isActive = config.plugins[0].enabled = on
    config.flows[0].action.schedule = { ...schedule, enabled: on }
  }
  const all = (value: unknown) => [value, value, value]
  const userTurns = async (on: boolean) => {
    await user.messages.update('m', { isActive: on })
    await user.actions.update('f', { action: { actionId: 'act_1', contextCount: 0, schedule: on ? { ...schedule, nextRunAt: '2026-12-24T12:00:00.000Z' } : { ...schedule, enabled: false, intervalHours: 0 } } })
    await user.plugins.toggle('p', on)
  }
  const userDeletes = async () => {
    await user.messages.delete('m')
    await user.actions.delete('f')
    await user.plugins.delete('p')
  }

  beforeEach(() => { clouds.clear(); connected = true; user.setOnlineStatus(true) })

  const cases = ['on', 'off', 'deleted'].flatMap(act => ['online', 'offline', 'signed out'].flatMap(when => [1, 2].flatMap(devices =>
    [1, 2].flatMap(accounts => ['admin', 'user'].map(first => ({ act, when, devices, accounts, first }))))))

  it.each(cases)('$act, $when, devices $devices, accounts $accounts, first $first', async ({ act, when, devices, accounts, first }) => {
    const run = databases++
    const [one, two] = [`who-one-${run}`, `who-two-${run}`]
    // What the user does differs from what the administrator had.
    const before = act !== 'on'
    share(before)
    await use(two, '1')
    if (devices === 2) await start()
    if (accounts === 2) { await use(one, '2'); await start() }
    await use(one, '1')
    await start()
    expect(await states()).toEqual(all(before))

    const acts = async () => {
      if (when === 'offline') goOffline(true)
      if (when === 'signed out') userId = '0'
      if (act === 'deleted') await userDeletes()
      else await userTurns(act === 'on')
      if (when === 'signed out') userId = '1'
      goOffline(false)
      await start()
    }
    const wanted = all(act === 'deleted' ? undefined : act === 'on')
    const expected = act === 'deleted' ? [undefined, undefined, undefined] : wanted
    const seen = async () => (await states()).map((state, index) => (act === 'deleted' && index === 1 ? state || undefined : state))
    // The administrator changes it to what the user has, and back.
    const admin = async () => { for (const on of [!before, before]) { share(on); await use(one, '1'); await start() } }
    for (const change of first === 'admin' ? [admin, acts] : [acts, admin]) await change()

    expect(await seen()).toEqual(expected)
    if (accounts === 2) {
      // The other account on this number has it as the administrator shares it, and does not change the first one.
      await use(one, '2')
      await start()
      expect(await states()).toEqual(all(before))
      await use(one, '1')
      await start()
      if (act !== 'deleted') expect(await seen()).toEqual(expected)
    }
    if (devices === 2 && accounts === 1) {
      const rows = await rowsHere()
      await use(two, '1')
      await carry(rows)
      await start()
      expect(await seen()).toEqual(expected)
      for (const on of [!before, before]) { share(on); await start(); expect(await seen()).toEqual(expected) }
    }
  })

  it.each([1, 2])('without a choice of the user the administrator decides, accounts %i', async accounts => {
    const [one, two] = [`admin-one-${databases}`, `admin-two-${databases++}`]
    for (const on of [true, false, true]) {
      share(on)
      for (const account of ['1', '2'].slice(0, accounts)) {
        await use(one, account)
        await start()
        expect(await states()).toEqual(all(on))
        const rows = await rowsHere()
        await use(two, account)
        await carry(rows)
        await start()
        expect(await states()).toEqual(all(on))
      }
    }
  })

  it.each([false, true])('a deletion counts only for the account that made it, also for to-dos and knowledge, offline %s', async offline => {
    config.knowledgeBase = [{ id: 'k', title: 'Hours', answer: '9-6' }, { title: 'Prices', answer: '10' }]
    const device = `delete-${databases++}`
    const count = async () => [await db.todos.count(), await db.knowledgeEntries.count(), ...(await states()).map(state => state !== undefined)]
    for (const account of ['1', '2']) { await use(device, account); await start() }
    // Also in a start without a connection, which does not apply anything.
    await closeAllDatabases()
    if (offline) goOffline(true)
    await use(device, '1')
    if (!offline) await start()
    await userDeletes()
    await user.todos.delete('t')
    for (const { id } of await db.knowledgeEntries.toArray()) await user.knowledge.delete(id!)
    goOffline(false)
    await start()
    expect((await count()).slice(0, 2)).toEqual([0, 0])
    await use(device, '2')
    await start()
    expect(await count()).toEqual([1, 2, true, true, true])
  })
})

it('deleting many items writes the notes once, and every account gets them again', async () => {
  await user.plugins.delete('p')
  config.plugins = Array.from({ length: 20 }, (_, index) => ({ id: `p${index}`, name: `Plugin ${index}`, actionId: 'act_1' }))
  await apply()
  userId = '2'
  await apply()
  userId = '1'
  await apply()
  const put = vi.spyOn(db.settings, 'put')
  await db.plugins.bulkDelete(config.plugins.map(({ id }: any) => id))
  await apply()
  expect(put.mock.calls.filter(([row]: any) => row.key === 'sharedContent')).toHaveLength(1)
  expect(await db.plugins.count()).toBe(0)
  userId = '2'
  await apply()
  expect(await db.plugins.count()).toBe(20)
})

describe('a sync that the user starts', () => {
  const sync = () => (appStartupManager as any).syncPublicConfig(true)

  it('brings the shared content to another WhatsApp number, and nothing that was deleted comes back', async () => {
    await user.messages.delete('m')
    await user.plugins.delete('p')
    expect(await sync()).toBe(true)
    expect(await isThere()).toEqual([false, true, false, true])
    await newDevice()
    expect(await sync()).toBe(true)
    expect(await isThere()).toEqual([true, true, true, true])
  })

  it('stops between two steps when the account changes', async () => {
    await newDevice()
    const knowledge = vi.spyOn(appStartupManager as any, 'upsertKnowledgeBase').mockImplementation(async () => { tenant = 11 })
    const done = vi.fn()
    window.addEventListener('sync:shared-content', done)
    localStorage.clear()
    expect(await sync()).toBe(false)
    window.removeEventListener('sync:shared-content', done)
    expect(knowledge).toHaveBeenCalledTimes(1)
    expect(await isThere()).toEqual([true, false, false, false])
    expect(done).not.toHaveBeenCalled()
    expect(localStorage).toHaveLength(0)
  })
})
