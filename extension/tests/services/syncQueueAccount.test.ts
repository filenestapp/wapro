import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStartupManager } from '../../src/services/appStartupManager'
import { APIError, apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { billingService } from '../../src/services/billingService'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'
import { closeAllDatabases, db, getCurrentDatabase, initializeDatabase } from '../../src/utils/database'

const HOME = '15550000005@c.us'
let user: number
let tenant: number
/** What reached the cloud, with the account that sent it. */
let stored: Array<{ account: string; id: string }>
let connected: boolean
let during: ((method: string) => unknown) | null

const account = () => `${tenant}:${user}`
const use = async (nextTenant: number, nextUser: number, database = HOME) => {
  tenant = nextTenant
  user = nextUser
  await initializeDatabase(database, { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
}
const restart = async () => {
  (syncQueue as any).queue = []
  await (appStartupManager as any).rebuildSyncQueue()
}

beforeEach(async () => {
  stored = []; connected = false; during = null
  await use(10, 1)
  hybridDataProvider.setOnlineStatus(true)
  hybridDataProvider.setSyncEnabled(true)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: user, isOnline: true, userAuth: { tenant: { id: tenant }, user: { id: user, externalId: getCurrentDatabase().name.replace('WAProDatabase-', '') } } }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any)
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    const sender = account()
    await during?.(method)
    if (!connected) throw new Error('No connection')
    if (method === 'GET') {
      if (stored.some(row => row.account === sender && path.endsWith(`/${encodeURIComponent(row.id)}`))) return { code: 0, data: {} }
      throw new APIError('Not found', 404, 404, null, false)
    }
    stored.push({ account: sender, id: body.id })
    return { code: 0, data: body }
  }) as any)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const database of ['15550000006@c.us', HOME]) {
    await initializeDatabase(database, { skipDefaults: true })
    await syncQueue.clearQueue()
    await Promise.all([db.plugins.clear(), db.actions.clear(), db.contacts.clear()])
  }
})
afterAll(() => closeAllDatabases())

const kinds: Record<string, () => Promise<unknown>> = {
  plugin: () => hybridDataProvider.plugins.create({ id: 'x1', name: 'One', actionId: 'act-1', scope: 'all', position: 'below-name' }),
  action: () => hybridDataProvider.actions.create({ id: 'x1', name: 'One', action: '{}', label: 'frontend', description: '' }),
  contact: () => hybridDataProvider.contacts.create({ id: 'x1', contactInfo: { id: 'x1', name: 'One' } }),
}
const others: Record<string, () => Promise<void>> = {
  'another user': () => use(10, 2),
  'another workspace': () => use(20, 1),
  'another database': () => use(10, 1, '15550000006@c.us'),
  'another user with another database': () => use(20, 2, '15550000006@c.us'),
}
/** Change the account while a save waits for the setting of Cloud Sync. */
const whileChecking = (leave: () => Promise<void>) => {
  const read = db.settings.get.bind(db.settings)
  vi.spyOn(db.settings, 'get').mockImplementationOnce((async (key: any) => {
    const row = await read(key)
    await leave()
    return row
  }) as any)
}
const mine = [{ account: '10:1', id: 'x1' }]

describe.each(Object.entries(kinds))('a %s that waits in the queue', (_kind, create) => {
  for (const [name, leave] of Object.entries(others)) {
    it(`is not sent for ${name}, and once after the return`, async () => {
      await create()
      connected = true
      await leave()
      // More often than a failed item is tried.
      for (let i = 0; i < 4; i++) await syncQueue.processQueue()
      expect(stored).toEqual([])
      await use(10, 1)
      expect((await db.syncQueue.toArray()).map(item => item.retryCount)).toEqual([0])
      await syncQueue.processQueue()
      await syncQueue.processQueue()
      expect(stored).toEqual(mine)
      expect(await db.syncQueue.count()).toBe(0)
      expect(syncQueue.getQueueSize()).toBe(0)
    })

    it(`is not sent for ${name} after a restart, and once after the return`, async () => {
      await create()
      connected = true
      await leave()
      await restart()
      await syncQueue.processQueue()
      expect(stored).toEqual([])
      await use(10, 1)
      await restart()
      // The start runs it again after a reconnection.
      await (appStartupManager as any).rebuildSyncQueue()
      expect(stored).toEqual(mine)
      expect(await db.syncQueue.count()).toBe(0)
    })

    it(`belongs to the account that made it when the first request fails after the change to ${name}`, async () => {
      during = async () => { during = null; await leave() }
      await create()
      connected = true
      await syncQueue.processQueue()
      expect(stored).toEqual([])
      await use(10, 1)
      await syncQueue.processQueue()
      expect(stored).toEqual(mine)
    })
  }

  it('is sent once when a rebuild finds it while it is in memory', async () => {
    await create()
    await (appStartupManager as any).rebuildSyncQueue()
    expect(syncQueue.getQueueSize()).toBe(1)
    connected = true
    await syncQueue.processQueue()
    expect(stored).toEqual(mine)
  })

  it.each(Object.entries(others))('belongs to the account that made it when %s comes while the plan is checked', async (_name, leave) => {
    connected = true
    whileChecking(leave)
    await create()
    expect(stored).toEqual([])
    await syncQueue.processQueue()
    expect(stored).toEqual([])
    await use(10, 1)
    await syncQueue.processQueue()
    expect(stored).toEqual(mine)
  })

  it('is not kept when nobody was ever signed in', async () => {
    await db.settings.delete('lastAccount')
    tenant = 0
    user = 0
    await create()
    expect(syncQueue.getQueueSize()).toBe(0)
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each([undefined, '0:0'])('is not sent with the account %s', async none => {
    await create()
    await db.syncQueue.toCollection().modify(item => { item.account = none })
    connected = true
    await restart()
    expect(stored).toEqual([])
    expect(await db.syncQueue.count()).toBe(0)
  })
})

describe.each(['plugin', 'action'])('a %s', kind => {
  it.each(Object.entries(others))('is not created for %s when the change comes while the cloud is asked for it', async (_name, leave) => {
    await kinds[kind]()
    connected = true
    during = async method => { if (method === 'GET') { during = null; await leave() } }
    await syncQueue.processQueue()
    expect(stored).toEqual([])
    await use(10, 1)
    expect((await db.syncQueue.toArray()).map(item => item.retryCount)).toEqual([0])
    await syncQueue.processQueue()
    expect(stored).toEqual(mine)
  })
})

it.each(['plugin', 'action'])('a %s stays in the queue when the answer that it exists comes after a change of the user', async kind => {
  await kinds[kind]()
  connected = true
  stored = [{ account: '10:1', id: 'x1' }]
  during = async () => { during = null; await use(10, 2) }
  await syncQueue.processQueue()
  expect(syncQueue.getQueueSize()).toBe(1)
  await use(10, 1)
  await syncQueue.processQueue()
  expect(syncQueue.getQueueSize()).toBe(0)
  expect(stored).toEqual(mine)
})

it('an item that is being sent is not added again by a rebuild that also finds an unusable one', async () => {
  await db.syncQueue.add({ id: '0', operationType: 'unknown', entityType: 'unknown', timestamp: 1, retryCount: 0, account: '10:1' })
  await kinds.contact()
  connected = true
  let answer!: () => void
  during = () => new Promise<void>(resolve => { answer = resolve })
  const sending = syncQueue.processQueue()
  await vi.waitFor(() => expect(answer).toBeDefined())
  during = null
  // The item is sent and removed while the rebuild deletes the unusable one.
  const remove = db.syncQueue.delete.bind(db.syncQueue)
  const finish = async () => { answer(); await sending }
  vi.spyOn(db.syncQueue, 'delete').mockImplementation(((id: string) => id === '0' ? finish().then(() => remove(id)) : remove(id)) as any)
  const removeAll = db.syncQueue.bulkDelete.bind(db.syncQueue)
  vi.spyOn(db.syncQueue, 'bulkDelete').mockImplementation(((ids: string[]) => finish().then(() => removeAll(ids))) as any)
  await (appStartupManager as any).rebuildSyncQueue()
  await syncQueue.processQueue()
  expect(stored).toEqual(mine)
  expect(await db.syncQueue.count()).toBe(0)
  expect(syncQueue.getQueueSize()).toBe(0)
})

it('an item of a closed database does not keep the others from being removed', async () => {
  await kinds.contact()
  await kinds.plugin()
  connected = true
  const remove = db.syncQueue.delete.bind(db.syncQueue)
  vi.spyOn(db.syncQueue, 'delete').mockRejectedValueOnce(new Error('Database has been closed')).mockImplementation(remove as any)
  await syncQueue.processQueue()
  expect((await db.syncQueue.toArray()).map(item => item.entityType)).toEqual(['contact'])
})

it('a to-do is deleted in the cloud for the user who deleted it', async () => {
  const deletions: string[] = []
  vi.spyOn(todoSyncManager, 'sendDeletion').mockImplementation(async (_id, owner) => {
    if (owner !== String(user)) throw new Error('The deletion belongs to another user')
    deletions.push(owner)
  })
  await db.todos.put({ id: 't1', title: 'One', completed: false } as any)
  whileChecking(() => use(10, 2))
  await hybridDataProvider.todos.delete('t1')
  await syncQueue.processQueue()
  expect(deletions).toEqual([])
  await use(10, 1)
  await syncQueue.processQueue()
  expect(deletions).toEqual(['1'])
  expect(await db.syncQueue.count()).toBe(0)
})

it('the rest of the queue stops when the account changes', async () => {
  await kinds.contact()
  await kinds.plugin()
  connected = true
  during = async () => { during = null; await use(10, 2) }
  await syncQueue.processQueue()
  expect(stored).toHaveLength(1)
  expect(stored[0].account).toBe('10:1')
  expect(syncQueue.getQueueSize()).toBe(1)
})
