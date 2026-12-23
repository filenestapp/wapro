import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStartupManager } from '../../src/services/appStartupManager'
import { authService } from '../../src/services/authService'
import * as billing from '../../src/services/billingService'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import { websocketService } from '../../src/services/websocketService'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

/** The routes of the server. A plain POST stores a second row for the same ID. */
let rows: any[]
let lose: 'request' | 'answer' | null
let sent: string[]
const refuse = (code: number) => { throw new Error(JSON.stringify({ code, message: 'Refused' })) }

function answer(action: string, body: any): any {
  const [method, path] = action.split(':')
  const [, , kind, id] = path.split('?')[0].split('/')
  sent.push(`${method} ${path}`)
  if (kind === 'sync') refuse(500)
  if (method === 'POST') { rows.push({ version: 1, ...body }); return body }
  const row = rows.find(row => row.id === id) ?? refuse(404)
  if (method === 'PATCH') Object.assign(row, body)
  if (method === 'DELETE') row.deleted = true
  return row
}

beforeEach(async () => {
  rows = []; sent = []; lose = null
  await initializeDatabase('15550000004@c.us', { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await syncQueue.clearQueue()
  hybridDataProvider.setOnlineStatus(true)
  hybridDataProvider.setSyncEnabled(true)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: 1, isOnline: true }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(billing.billingService, 'getSubscription').mockResolvedValue({} as any)
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('no HTTP here'))
  vi.spyOn(websocketService, 'isConnected').mockReturnValue(true)
  vi.spyOn(websocketService, 'request').mockImplementation(async (action, params) => {
    const lost = lose
    lose = null
    if (lost === 'request') throw new Error('WebSocket disconnected')
    const data = answer(action, JSON.parse(JSON.stringify(params?.body ?? null)))
    if (lost === 'answer') throw new Error('WebSocket disconnected')
    return { success: true, data: { code: 0, data } } as any
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await syncQueue.clearQueue()
  await Promise.all([db.plugins.clear(), db.actions.clear()])
})
afterAll(() => closeAllDatabases())

const kinds = {
  plugin: () => hybridDataProvider.plugins.create({ id: 'x1', name: 'One', webhookUrl: 'https://example.com/hook', scope: 'all', position: 'below-name' }),
  // A flow needs no description.
  action: () => hybridDataProvider.actions.create({ id: 'x1', name: 'One', action: '{}', label: 'frontend', description: '' }),
}
const table = { plugin: () => hybridDataProvider.plugins, action: () => hybridDataProvider.actions }
describe.each(Object.entries(kinds))('a new %s is in the cloud once', (kind, create) => {
  const records = () => table[kind as keyof typeof table]()
  const retries = {
    'the queue': () => syncQueue.processQueue(),
    'the queue after a restart': async () => {
      (syncQueue as any).queue = []
      await (appStartupManager as any).rebuildSyncQueue()
    },
  }
  for (const [name, retry] of Object.entries(retries)) {
    it.each(['answer', 'request'] as const)(`when the %s was lost and ${name} sends it again`, async what => {
      lose = what
      await create()
      expect(syncQueue.getQueueSize()).toBe(1)
      expect(rows).toHaveLength(what === 'answer' ? 1 : 0)
      await retry()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: 'x1', name: 'One' })
      expect(syncQueue.getQueueSize()).toBe(0)
      expect(await db.syncQueue.count()).toBe(0)
    })
  }

  for (const [name, retry] of Object.entries(retries)) {
    it.each(['answer', 'request'] as const)(`with an edit made after the %s was lost and before ${name} sends it again`, async what => {
      lose = what
      await create()
      await records().update('x1', { name: 'Edited' })
      await retry()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: 'x1', name: 'Edited' })
    })

    it.each(['answer', 'request'] as const)(`and stays deleted when the %s was lost and it was deleted before ${name} sends it again`, async what => {
      lose = what
      await create()
      await records().delete('x1')
      await retry()
      expect(rows.filter(row => !row.deleted)).toEqual([])
      expect(syncQueue.getQueueSize()).toBe(0)
    })
  }

  it('and a newer version there is kept', async () => {
    lose = 'answer'
    await create()
    Object.assign(rows[0], { name: 'Edited', version: 2 })
    await syncQueue.processQueue()
    expect(rows).toMatchObject([{ name: 'Edited', version: 2 }])
  })
})
