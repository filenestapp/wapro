import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { websocketService } from '../../src/services/websocketService'
import { billingService } from '../../src/services/billingService'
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

  signals: AbortSignal[] = []

  async answer(path: string, options: any = {}): Promise<any> {
    const method = options.method ?? 'GET'
    this.signals.push(options.signal)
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
let tenant: number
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
  tenant = 10
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: user, userAuth: { tenant: { id: tenant } } }) as any)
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
      if (method === 'POST' && once) { once = false; at(1.01); await db.todos.update('a', { title: 'Second' }) }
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
      let deletion: Promise<void> | undefined
      cloud.before = current => { if (current === 'DELETE' && reaches !== 'reaches') throw new Error('offline') }
      cloud.after = async (current, path) => {
        if (current === method && path.startsWith('/user/sync/todos') && once) {
          once = false
          at(2.1)
          // The deletion waits for a request that writes the same to-do.
          deletion = hybridDataProvider.todos.delete('a')
          await vi.waitFor(async () => expect(await todo()).toBeUndefined())
          if (method === 'GET') await deletion
        }
      }
      await todoSyncManager.performSync()
      await deletion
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

  it('a second call joins the running sync', async () => {
    const [first, second] = await Promise.all([todoSyncManager.performSync(), todoSyncManager.performSync()])
    expect([first.status, second.status]).toEqual(['succeeded', 'succeeded'])
    expect(cloud.requests).toEqual(['GET /user/sync/todos'])
  })

  describe('an edit made here without a connection', () => {
    const offlineEdit = async (fields: any) => {
      hybridDataProvider.setOnlineStatus(false)
      await hybridDataProvider.todos.update('a', fields)
    }
    const reconnect = async () => {
      hybridDataProvider.setOnlineStatus(true)
      await syncQueue.processQueue()
      await sync()
    }

    it.each([
      { title: 'Sent already', completed: true },
      { dueDate: '2026-12-25T01:00:00.000Z' },
      { autoExecute: true, executionConfig: { type: 'message', deviceId: 'laptop' } },
    ])('does not undo a later change of another device: %j', async change => {
      await plan({ autoExecute: true, dueDate: new Date(start + 5 * minute), executionConfig: { type: 'message' } })
      await sync()
      at(1)
      await offlineEdit({ title: 'Offline' })
      at(2)
      cloud.elsewhere('a', change)
      at(3)
      await reconnect()
      expect(cloud.rows.get('a')).toMatchObject(change)
      expect(JSON.parse(JSON.stringify(await todo()))).toMatchObject(change)
    })

    it('reaches the cloud when it is the last change, and nothing waits in the queue', async () => {
      await plan()
      await sync()
      at(1)
      cloud.elsewhere('a', { title: 'Earlier' })
      at(2)
      await offlineEdit({ title: 'Offline' })
      expect(await db.syncQueue.count()).toBe(0)
      at(3)
      await reconnect()
      expect(cloud.rows.get('a')).toMatchObject({ title: 'Offline' })
    })
  })

  it('an upload that arrives late does not undo a change that came first', async () => {
    await plan()
    await sync()
    at(1)
    let once = true
    cloud.before = method => {
      if (method === 'POST' && once) { once = false; at(2); cloud.elsewhere('a', { completed: true }) }
    }
    await hybridDataProvider.todos.update('a', { title: 'Late' } as any)
    expect(cloud.rows.get('a')).toMatchObject({ completed: true, title: 'Send quote' })
    expect(await todo()).toMatchObject({ completed: true, title: 'Send quote' })
  })

  it('tries a failed upload again', async () => {
    await plan()
    await sync()
    at(1)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    cloud.before = () => { throw new Error('down') }
    await hybridDataProvider.todos.update('a', { title: 'Again' } as any)
    cloud.before = null
    const [retry] = timers.mock.calls.find(([, delay]) => delay === 30_000)!
    await (retry as any)()
    expect(cloud.rows.get('a')).toMatchObject({ title: 'Again' })
  })

  it('a deletion is stored before it is sent, and removed when the cloud has it', async () => {
    await plan()
    await sync()
    let queued: any[] = []
    cloud.before = async method => { if (method === 'DELETE') queued = await db.syncQueue.toArray() }
    await hybridDataProvider.todos.delete('a')
    expect(queued).toMatchObject([{ entityId: 'a', entityType: 'todo', operationType: 'delete', payload: { id: 'a', user: '1' } }])
    expect(await db.syncQueue.count()).toBe(0)
    expect(cloud.rows.get('a').deleted).toBe(true)
  })

  it('a deletion does not overtake the creation', async () => {
    await sync()
    let release = () => {}
    cloud.before = method => method === 'POST' ? new Promise<void>(resolve => { release = resolve }) : undefined
    const creation = plan()
    await vi.waitFor(() => expect(cloud.requests).toContain('POST /user/sync/todos'))
    const deletion = hybridDataProvider.todos.delete('a')
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    await Promise.all([creation, deletion])
    expect(cloud.rows.get('a').deleted).toBe(true)
    await sync()
    expect(await todo()).toBeUndefined()
  })

  describe('over WebSocket, where an error answer does not throw', () => {
    const refusals = [
      { status: 500, body: { code: 500, message: 'Internal error' } },
      { status: 402, body: { code: 'UPGRADE_REQUIRED', feature: 'cloud_sync', message: 'Upgrade' } },
      { status: 403, body: { code: 'EMAIL_VERIFICATION_REQUIRED', message: 'Verify' } },
    ]
    const paywall = vi.fn()
    let refused: { method: string; body: any } | null

    beforeEach(async () => {
      await plan()
      await sync()
      at(1)
      refused = null
      paywall.mockClear()
      window.addEventListener('billing:paywall-required', paywall)
      vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null as any)
      vi.spyOn(todoSyncManager, 'syncSoon')
      vi.mocked(apiClient.request).mockRestore()
      vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
      vi.spyOn(websocketService, 'request').mockImplementation((async (action: string, params: any) => {
        const [method, path] = action.split(/:(.*)/)
        if (refused?.method === method) throw new Error(JSON.stringify(refused.body))
        const { body, ...query } = params
        const search = new URLSearchParams(query).toString()
        return { success: true, data: await cloud.answer(search ? `${path}?${search}` : path, { method, body }) }
      }) as any)
    })
    afterEach(() => {
      window.removeEventListener('billing:paywall-required', paywall)
      hybridDataProvider.setSyncEnabled(false)
    })

    it('syncs, uploads and deletes', async () => {
      await sync()
      await hybridDataProvider.todos.update('a', { title: 'Over WebSocket' } as any)
      expect(cloud.rows.get('a')).toMatchObject({ title: 'Over WebSocket' })
      await hybridDataProvider.todos.delete('a')
      expect(cloud.rows.get('a').deleted).toBe(true)
      expect(await db.syncQueue.count()).toBe(0)
    })

    it.each(refusals)('$status for a pull', async ({ status, body }) => {
      refused = { method: 'GET', body }
      expect(await todoSyncManager.performSync()).toEqual({ status: status === 402 ? 'skipped' : 'failed' })
      // Only a change that the user makes opens the upgrade window, also when it asks for the first answer.
      expect(paywall).not.toHaveBeenCalled()
      ;(todoSyncManager as any).clock = null
      await hybridDataProvider.todos.update('a', { title: 'Refused' } as any)
      expect(paywall).toHaveBeenCalledTimes(status === 402 ? 1 : 0)
    })

    it.each(refusals)('$status for an upload', async ({ status, body }) => {
      refused = { method: 'POST', body }
      await hybridDataProvider.todos.update('a', { title: 'Refused' } as any)
      // The plan is read again after 402, and anything else is tried later.
      expect(billingService.getSubscription).toHaveBeenCalledTimes(status === 402 ? 1 : 0)
      expect(todoSyncManager.syncSoon).toHaveBeenCalledTimes(status === 402 ? 0 : 1)
      expect(paywall).toHaveBeenCalledTimes(status === 402 ? 1 : 0)
      refused = null
      await sync()
      expect(cloud.rows.get('a')).toMatchObject({ title: 'Refused' })
    })

    it.each(refusals)('$status for a deletion', async ({ status, body }) => {
      refused = { method: 'DELETE', body }
      await hybridDataProvider.todos.delete('a')
      expect(await db.syncQueue.count()).toBe(status === 402 ? 0 : 1)
      if (status === 402) return
      await sync()
      expect(await todo()).toBeUndefined()
      refused = null
      await syncQueue.processQueue()
      expect(cloud.rows.get('a').deleted).toBe(true)
      expect(await db.syncQueue.count()).toBe(0)
    })
  })

  describe('a deletion that waits in the queue', () => {
    beforeEach(async () => {
      await plan()
      await sync()
      hybridDataProvider.setOnlineStatus(false)
      await hybridDataProvider.todos.delete('a')
      expect(await db.syncQueue.count()).toBe(1)
    })

    it('is sent after its user moved to another workspace', async () => {
      tenant = 20
      hybridDataProvider.setOnlineStatus(true)
      await syncQueue.processQueue()
      await vi.waitFor(async () => expect(await db.syncQueue.count()).toBe(0))
      expect(cloud.rows.get('a').deleted).toBe(true)
    })

    it('does not touch another user, and is not tried or written for them', async () => {
      user = '2'
      cloud = new Cloud()
      cloud.elsewhere('a', { title: 'Of the second user' })
      const write = vi.spyOn(db.syncQueue, 'update')
      hybridDataProvider.setOnlineStatus(true)
      await syncQueue.processQueue()
      await sync()
      expect(await todo()).toMatchObject({ title: 'Of the second user' })
      await expect(todoSyncManager.sendDeletion('a', '1')).rejects.toThrow('another user')
      expect(cloud.requests).not.toContain('DELETE /user/todos/a')
      expect(write).not.toHaveBeenCalled()
      expect((await db.syncQueue.toArray())[0].retryCount).toBe(0)
    })
  })

  describe('a to-do deleted while nothing can be sent (#265)', () => {
    const turnedOn = (value: boolean) => db.settings.put({ key: 'cloudSyncEnabled', value } as any)
    const signOut = async () => { user = '0'; tenant = 0; vi.mocked(authService.isAuthenticated).mockReturnValue(false) }
    const signIn = async (as = '1') => { user = as; tenant = 10; vi.mocked(authService.isAuthenticated).mockReturnValue(true) }
    const restart = async () => {
      (syncQueue as any).queue = []
      ;(syncQueue as any).loaded = new WeakSet()
      await syncQueue.rebuildOperationsFromDatabase()
    }
    const cases = [
      { name: 'signed out', stop: signOut, resume: () => signIn() },
      { name: 'with Cloud Sync off', stop: () => turnedOn(false), resume: () => turnedOn(true) },
    ]

    describe.each(cases)('$name', ({ stop, resume }) => {
      it.each(['', ' after a restart'])('is deleted in the cloud later%s, and does not come back before', async again => {
        await plan()
        await sync()
        await stop()
        cloud.requests = []
        await hybridDataProvider.todos.delete('a')
        expect(await todo()).toBeUndefined()
        await syncQueue.processQueue()
        if (again) await restart()
        expect(cloud.requests).toEqual([])
        expect(await db.syncQueue.count()).toBe(1)

        await resume()
        // The sync asks before the deletion is sent, also for all to-dos.
        await resetModuleSyncTime(getModuleByKey('todos')!)
        await sync()
        expect(await todo()).toBeUndefined()
        await syncQueue.processQueue()
        expect(cloud.rows.get('a').deleted).toBe(true)
        expect(await db.syncQueue.count()).toBe(0)
        await sync()
        expect(await todo()).toBeUndefined()
      })

      it('leaves no note when the cloud never had it', async () => {
        await stop()
        await plan()
        await hybridDataProvider.todos.delete('a')
        expect(await todo()).toBeUndefined()
        expect(await db.syncQueue.count()).toBe(0)
      })

      it('is deleted in the cloud also when the answer to its upload was lost', async () => {
        cloud.after = method => { if (method === 'POST') throw new Error('lost') }
        await plan()
        cloud.after = null
        expect(await todo()).not.toHaveProperty('syncedBy')
        await stop()
        await hybridDataProvider.todos.delete('a')
        await resume()
        await syncQueue.processQueue()
        expect(cloud.rows.get('a').deleted).toBe(true)
      })
    })

    it('waits for its own user when another one signs in', async () => {
      await plan()
      await sync()
      await signOut()
      await hybridDataProvider.todos.delete('a')
      const first = cloud
      cloud = new Cloud()
      cloud.elsewhere('a', { title: 'Of the second user' })
      await signIn('2')
      await restart()
      await sync()
      expect(await todo()).toMatchObject({ title: 'Of the second user' })
      expect(cloud.requests).not.toContain('DELETE /user/todos/a')
      expect(await db.syncQueue.count()).toBe(1)
      const second = cloud
      cloud = first
      await signIn()
      await syncQueue.processQueue()
      expect(first.rows.get('a').deleted).toBe(true)
      expect(second.rows.get('a').deleted).toBe(false)
      expect(await db.syncQueue.count()).toBe(0)
    })

    // The first user made it, but it did not reach the cloud. The second one takes it over.
    describe('sent for two users of this number', () => {
      let first: Cloud
      beforeEach(async () => {
        first = cloud
        cloud.before = method => { if (method === 'POST') throw new Error('offline') }
        await plan()
        expect(await todo()).toMatchObject({ sentBy: '10:1' })
        await signOut()
        cloud = new Cloud()
        await signIn('2')
      })
      const expectDeletedForSecond = async () => {
        await syncQueue.processQueue()
        expect(cloud.rows.get('a').deleted).toBe(true)
        expect(first.requests).not.toContain('DELETE /user/todos/a')
        expect(await db.syncQueue.count()).toBe(0)
        await sync()
        expect(await todo()).toBeUndefined()
      }

      it('it is deleted for the second one when the answer to that upload was lost', async () => {
        cloud.after = method => { if (method === 'POST') throw new Error('lost') }
        expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
        cloud.after = null
        expect(await todo()).toMatchObject({ sentBy: '10:2' })
        await hybridDataProvider.todos.delete('a')
        await expectDeletedForSecond()
      })

      it('it is deleted for the second one during that upload', async () => {
        let deletion: Promise<void> | undefined
        cloud.after = async method => {
          if (method !== 'POST' || deletion) return
          deletion = hybridDataProvider.todos.delete('a')
          await vi.waitUntil(async () => !(await todo()))
        }
        await todoSyncManager.performSync()
        await deletion
        await expectDeletedForSecond()
      })
    })

    it('deleted by another user of this number, it is deleted for its own user', async () => {
      await plan()
      await sync()
      const first = cloud
      cloud = new Cloud()
      await signIn('2')
      await hybridDataProvider.todos.delete('a')
      expect(await todo()).toBeUndefined()
      expect(cloud.requests).toEqual([])
      cloud = first
      await signIn()
      await syncQueue.processQueue()
      expect(first.rows.get('a').deleted).toBe(true)
    })
  })

  describe('while sync is turned off in this panel', () => {
    it('an edit does not start a sync', async () => {
      hybridDataProvider.setSyncEnabled(false)
      const later = vi.spyOn(todoSyncManager, 'syncSoon')
      await plan()
      expect(later).not.toHaveBeenCalled()
      expect(cloud.requests).toEqual([])
    })

    it('a planned retry is cancelled, also one that is running', async () => {
      await plan()
      await sync()
      at(1)
      const timers = vi.spyOn(globalThis, 'setTimeout')
      const cleared = vi.spyOn(globalThis, 'clearTimeout')
      cloud.before = () => { throw new Error('down') }
      await hybridDataProvider.todos.update('a', { title: 'Later' } as any)
      const planned = () => timers.mock.calls.flatMap(([run, delay], index) => delay === 30_000 || delay === 60_000 && String(run).includes('retryTimer') ? [index] : [])
      const [index] = planned()
      const running = (timers.mock.calls[index][0] as any)()
      hybridDataProvider.setSyncEnabled(false)
      await running
      expect(planned()).toEqual([index])

      hybridDataProvider.setSyncEnabled(true)
      await hybridDataProvider.todos.update('a', { title: 'Later still' } as any)
      const timer = timers.mock.results[planned()[1]].value
      hybridDataProvider.setSyncEnabled(false)
      expect(cleared).toHaveBeenCalledWith(timer)
    })
  })

  describe('another account or workspace', () => {
    it('never uploads a to-do of another account, also after an edit', async () => {
      await plan()
      await sync()
      const first = cloud
      cloud = new Cloud()
      user = '2'
      await sync()
      await hybridDataProvider.todos.update('a', { title: 'Edited by the second' } as any)
      await sync()
      expect(cloud.rows.size).toBe(0)
      expect(first.rows.get('a')).toMatchObject({ title: 'Send quote' })
    })

    it('does not store an answer after the switch', async () => {
      await sync()
      cloud.after = () => { user = '2' }
      await plan()
      expect(await todo()).not.toHaveProperty('syncedBy')
    })

    it('a workspace of the same user asks anew, from its own position', async () => {
      expect(await todoSyncManager.isUpToDate()).toBe('synced')
      cloud.requests = []
      expect(await todoSyncManager.isUpToDate()).toBe('synced')
      expect(cloud.requests).toEqual([])
      tenant = 20
      expect(await todoSyncManager.isUpToDate()).toBe('synced')
      expect(cloud.requests).toEqual(['GET /user/sync/todos'])
      expect(Object.keys((await db.settings.get('cloudTodosLastSync') as any).cursors)).toEqual(['10:1', '20:1'])
    })

    it('takes over a to-do that the cloud answers in the new workspace', async () => {
      await plan()
      await sync()
      tenant = 20
      at(1)
      await sync()
      await hybridDataProvider.todos.update('a', { title: 'In the new workspace' } as any)
      expect(cloud.rows.get('a')).toMatchObject({ title: 'In the new workspace' })
    })

    it('does not wait for a request of the account that was left, and stops it', async () => {
      cloud.before = () => new Promise(() => {})
      const left = todoSyncManager.performSync()
      await vi.waitFor(() => expect(cloud.signals).toHaveLength(1))
      cloud.before = null
      user = '2'
      expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
      expect(await left).toEqual({ status: 'failed' })
      expect(cloud.signals.map(signal => signal.aborted)).toEqual([true, false])
    })
  })

  describe('a slow answer does not change the known clock', () => {
    /** 40 seconds pass while the request is on its way, or while the answer is. */
    const slow = (when: 'before' | 'after') => {
      cloud[when] = (method: string) => { if (method === 'GET') vi.setSystemTime(Date.now() + 40_000) }
    }

    it('and an edit ten seconds before the deletion does not bring the to-do back', async () => {
      await plan()
      await sync()
      at(1)
      await db.todos.update('a', { title: 'Too early' })
      vi.setSystemTime(Date.now() + 10_000)
      cloud.elsewhere('a', { deleted: true })
      slow('before')
      await sync()
      expect(await todo()).toBeUndefined()
      expect(cloud.rows.get('a').deleted).toBe(true)
    })

    it('and an edit ten seconds after the deletion is kept', async () => {
      await plan()
      await sync()
      at(1)
      cloud.elsewhere('a', { deleted: true })
      vi.setSystemTime(Date.now() + 10_000)
      await db.todos.update('a', { title: 'Still needed' })
      slow('after')
      await sync()
      expect(await todo()).toMatchObject({ title: 'Still needed' })
    })

    it('but a changed clock is noticed', async () => {
      await plan()
      await sync()
      at(1)
      cloud.elsewhere('a', { deleted: true })
      // The clock of the device is set ten minutes ahead, then the user edits.
      cloud.ahead = 10 * minute
      vi.setSystemTime(Date.now() + 11 * minute)
      await db.todos.update('a', { title: 'Still needed' })
      slow('after')
      await sync()
      expect(await todo()).toMatchObject({ title: 'Still needed' })
      await db.todos.update('a', { title: 'Edited' })
      cloud.elsewhere('a', { deleted: true }, cloud.now() + minute)
      cloud.after = null
      await sync()
      expect(await todo()).toBeUndefined()
    })
  })

  it('has the latest to-dos when only the push fails, and continues from the new position', async () => {
    await plan()
    await sync()
    at(1)
    await db.todos.update('a', { title: 'Does not arrive' })
    cloud.elsewhere('b', { title: 'New' })
    cloud.before = method => { if (method === 'POST') throw new Error('down') }
    expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
    expect(await todoSyncManager.isUpToDate()).toBe('synced')
    expect(await todo('b')).toMatchObject({ title: 'New' })
    expect((await db.settings.get('cloudTodosLastSync') as any).cursors['10:1']).toBe(new Date(start + minute).toISOString())
    cloud.before = null
    at(2)
    await sync()
    expect(cloud.rows.get('a')).toMatchObject({ title: 'Does not arrive' })
  })
})
