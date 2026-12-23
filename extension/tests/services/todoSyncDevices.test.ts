import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'
import { resetModuleSyncTime, getModuleByKey } from '../../src/services/syncTimeManager'

/** The rules of cloud_todo_service.go with its own clock. Other devices write to it directly. */
class Cloud {
  /** How far the clock of this device is ahead of the server, in ms. */
  ahead = 0
  rows = new Map<string, any>()
  requests: string[] = []
  before: ((method: string, path: string) => unknown) | null = null
  after: ((method: string, path: string) => unknown) | null = null

  now() { return Date.now() - this.ahead }
  write(id: string, fields: any, version: number, editedAt = this.now()) {
    const row = { ...this.rows.get(id), id, deleted: false, ...fields, version, updatedAt: new Date(editedAt).toISOString(), written: this.now() }
    this.rows.set(id, row)
    return row
  }
  /** Another device or the admin portal. */
  elsewhere(id: string, fields: any, editedAt?: number) { return this.write(id, fields, (this.rows.get(id)?.version ?? 0) + 1, editedAt) }

  async answer(path: string, options: any = {}): Promise<any> {
    const method = options.method ?? 'GET'
    this.requests.push(`${method} ${path.split('?')[0]}`)
    await this.before?.(method, path)
    const data = JSON.parse(JSON.stringify(this.handle(method, new URL(path, 'http://x'), options.body && JSON.parse(JSON.stringify(options.body)))))
    await this.after?.(method, path)
    return { code: 0, data }
  }
  handle(method: string, url: URL, body: any): any {
    const id = decodeURIComponent(url.pathname.split('/')[3] ?? '')
    if (url.pathname === '/user/sync/todos' && method === 'GET') {
      const since = url.searchParams.get('since')
      return { serverTime: new Date(this.now()).toISOString(), todos: [...this.rows.values()].filter(row => since ? row.written >= Date.parse(since) : !row.deleted) }
    }
    if (url.pathname === '/user/sync/todos') {
      const synced: any[] = [], conflicts: any[] = []
      for (const { id, payload, updatedAt, version } of body.todos) {
        const row = this.rows.get(id)
        if (row && row.version === version && !row.deleted && row.updatedAt === updatedAt) synced.push(row)
        else if (row && (version <= row.version || (row.deleted && Date.parse(updatedAt) <= Date.parse(row.updatedAt)))) conflicts.push(row)
        else synced.push(this.write(id, payload, version, Date.parse(updatedAt)))
      }
      return { synced, conflicts }
    }
    if (url.pathname.startsWith('/user/todos')) {
      const key = id || body.id
      const row = this.rows.get(key)
      if (method === 'DELETE') return row && !row.deleted ? this.elsewhere(key, { deleted: true }) : {}
      return row?.deleted ? row : this.write(key, body, row ? Math.max(row.version + 1, body.version ?? 0) : 1)
    }
    return {}
  }
}

const start = Date.parse('2026-12-23T01:00:00Z')
const minute = 60_000
const at = (minutes: number) => vi.setSystemTime(start + minutes * minute)
const todo = (id = 'a') => db.todos.get(id)
const sync = async () => expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
const plan = (fields = {}) => hybridDataProvider.todos.create({ id: 'a', title: 'Send quote', completed: false, contactIds: ['1@c.us'], ...fields } as any)

let cloud: Cloud
let user: string
let databases = 0

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  at(0)
  await initializeDatabase(`todo-devices-${databases++}`)
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await syncQueue.clearQueue()
  hybridDataProvider.setOnlineStatus(true)
  hybridDataProvider.setSyncEnabled(true)
  user = '1'
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: user }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  cloud = new Cloud()
  vi.spyOn(apiClient, 'request').mockImplementation(((path: string, options: any) => cloud.answer(path, options)) as any)
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
afterAll(() => closeAllDatabases())

describe('one to-do on several devices (#243)', () => {
  // The clock of this device is right, three or thirty minutes ahead, or behind.
  describe.each([0, 3, 30, -3])('with a clock %i minutes ahead of the server', ahead => {
    beforeEach(() => { cloud.ahead = ahead * minute })

    it('a deletion after a normal edit here removes the to-do and does not bring it back', async () => {
      await sync()
      at(1)
      await plan()
      await hybridDataProvider.todos.update('a', { title: 'Edited here' } as any)
      expect(cloud.rows.get('a')).toMatchObject({ title: 'Edited here', version: 2 })
      at(2)
      cloud.elsewhere('a', { deleted: true })
      at(3)
      await sync()
      expect(await todo()).toBeUndefined()
      expect(cloud.rows.get('a').deleted).toBe(true)
    })

    it('an edit here after the deletion brings the to-do back', async () => {
      await plan()
      await sync()
      at(1)
      cloud.elsewhere('a', { deleted: true })
      at(1.1)
      await hybridDataProvider.todos.update('a', { title: 'Still needed' } as any)
      expect(cloud.rows.get('a').deleted).toBe(true)
      await sync()
      expect(await todo()).toMatchObject({ title: 'Still needed' })
      expect(cloud.rows.get('a')).toMatchObject({ title: 'Still needed', deleted: false })
    })

    it('an edit here before the deletion that did not reach the cloud does not', async () => {
      await plan()
      await sync()
      at(1)
      cloud.before = () => { throw new Error('offline') }
      await hybridDataProvider.todos.update('a', { title: 'Too early' } as any)
      cloud.before = null
      at(2)
      cloud.elsewhere('a', { deleted: true })
      at(3)
      await sync()
      expect(await todo()).toBeUndefined()
      expect(cloud.rows.get('a').deleted).toBe(true)
    })

    it('gets every later change', async () => {
      await plan()
      await sync()
      for (const minutes of [2, 20, 40]) {
        at(minutes)
        cloud.elsewhere('a', { title: `Edit ${minutes}` })
        at(minutes + 1)
        await sync()
        expect(await todo()).toMatchObject({ title: `Edit ${minutes}` })
      }
    })
  })

  it('takes an edit from a device with a slow clock and does not push the old text over it', async () => {
    await plan()
    await sync()
    at(5)
    cloud.elsewhere('a', { title: 'Slow clock' }, start - 10 * minute)
    at(6)
    await sync()
    expect(await todo()).toMatchObject({ title: 'Slow clock' })
    expect(cloud.rows.get('a')).toMatchObject({ title: 'Slow clock', version: 2 })
  })

  it('keeps the later of two edits that reach the same version during the sync', async () => {
    await plan()
    await sync()
    at(1)
    cloud.elsewhere('a', { deleted: true })
    at(2)
    await db.todos.update('a', { title: 'Edited here' })
    let once = true
    cloud.before = (method) => {
      // Between the pull and the push the version of the cloud grows to the one this device is about to send.
      if (method === 'POST' && once) { once = false; cloud.elsewhere('a', { deleted: true }, Date.now() - minute / 2) }
    }
    await sync()
    expect(await todo()).toMatchObject({ title: 'Edited here' })
    expect(cloud.rows.get('a')).toMatchObject({ title: 'Edited here', deleted: false })
  })

  it('an edit during its own upload is not taken as synced', async () => {
    await plan()
    at(1)
    let once = true
    cloud.after = async method => {
      if (method === 'PATCH' && once) { once = false; at(1.01); await db.todos.update('a', { title: 'Second' }) }
    }
    await hybridDataProvider.todos.update('a', { title: 'First' } as any)
    at(2)
    await sync()
    expect(cloud.rows.get('a')).toMatchObject({ title: 'Second' })
    expect(await todo()).toMatchObject({ title: 'Second' })
  })

  it('does not push a to-do again that the cloud has', async () => {
    await plan()
    await sync()
    cloud.requests = []
    at(1)
    await sync()
    expect(cloud.requests).toEqual(['GET /user/sync/todos'])
  })

  describe.each(['GET', 'POST'])('deleted here while the %s of a sync is on its way', method => {
    it.each(['reaches', 'does not reach'])('stays deleted when the deletion %s the cloud', async reaches => {
      await plan()
      await sync()
      at(1)
      if (method === 'POST') await db.todos.update('a', { title: 'Edited' })
      else cloud.elsewhere('a', { title: 'Edited elsewhere' })
      at(2)
      let once = true
      cloud.before = current => { if (current === 'DELETE' && reaches !== 'reaches') throw new Error('offline') }
      cloud.after = async (current, path) => {
        if (current === method && path.startsWith('/user/sync/todos') && once) {
          once = false
          at(2.1)
          await hybridDataProvider.todos.delete('a')
        }
      }
      await todoSyncManager.performSync()
      expect(await todo()).toBeUndefined()
      at(3)
      await sync()
      expect(await todo()).toBeUndefined()
    })
  })

  it('finds a deletion after the sync time was reset', async () => {
    await plan()
    await sync()
    cloud.elsewhere('a', { deleted: true })
    at(1)
    await resetModuleSyncTime(getModuleByKey('todos')!)
    await sync()
    expect(await todo()).toBeUndefined()
  })

  it('each account on the number continues from its own last sync and keeps its to-dos to itself', async () => {
    await plan()
    await sync()
    const first = cloud
    cloud = new Cloud()
    user = '2'
    at(10)
    await db.todos.update('a', { title: 'Edited under the other account' })
    await sync()
    expect(cloud.rows.size).toBe(0)
    const second = cloud
    cloud = first
    cloud.rows.set('a', { ...cloud.rows.get('a'), deleted: true, version: 5, written: start + 5 * minute, updatedAt: new Date(start + 11 * minute).toISOString() })
    user = '1'
    at(20)
    await sync()
    expect(await todo()).toBeUndefined()
    expect(second.rows.size).toBe(0)
  })

  it('a second call joins the running sync, and the next account waits for it', async () => {
    const [first, second] = await Promise.all([todoSyncManager.performSync(), todoSyncManager.performSync()])
    expect([first.status, second.status]).toEqual(['succeeded', 'succeeded'])
    expect(cloud.requests).toEqual(['GET /user/sync/todos'])
    const running = todoSyncManager.performSync()
    user = '2'
    const next = todoSyncManager.performSync()
    expect(await running).toEqual({ status: 'failed' })
    expect(await next).toEqual({ status: 'succeeded' })
  })
})
