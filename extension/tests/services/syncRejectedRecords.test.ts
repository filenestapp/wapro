import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APIError, apiClient } from '../../src/services/apiClient'
import { actionSyncManager } from '../../src/services/sync/actionSyncManager'
import { pluginSyncManager } from '../../src/services/sync/pluginSyncManager'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

const before = new Date('2026-12-20T00:00:00Z')
const changed = new Date('2026-12-21T00:00:00Z')
let uploads: any[]
let onUpload: () => any

const kinds = [
  { name: 'actions', manager: actionSyncManager, key: 'cloudActionsLastSync',
    row: { action: '', checked: 0, label: '', description: '', icon: '' } },
  { name: 'plugins', manager: pluginSyncManager, key: 'cloudPluginsLastSync',
    row: { icon: '', actionId: 'act', scope: 'all', position: 'below-name', enabled: true } },
]

beforeEach(async () => {
  await initializeDatabase('15550000009@c.us', { skipDefaults: true })
  uploads = []
})
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all([db.settings.clear(), db.table('actions').clear(), db.table('plugins').clear()])
})
afterAll(() => closeAllDatabases())

describe.each(kinds)('$name', ({ name, manager, key, row }) => {
  const position = async () => (await db.settings.get(manager['storageKey']))?.value
  beforeEach(async () => {
    expect(manager['storageKey']).toBe(key)
    vi.spyOn(apiClient, 'request').mockImplementation(async (_path: string, options: any) => {
      if (options?.method === 'POST') {
        uploads.push(options.body[name])
        return { data: onUpload() } as any
      }
      return { data: { [name]: [{ ...row, id: 'cloud', name: 'From the cloud', version: 1, updatedAt: changed.toISOString() }] } } as any
    })
    await db.settings.put({ key, value: before.toISOString() } as any)
    await db.table(name).bulkPut(['good', 'bad'].map(id => ({ ...row, id, name: id, version: 2, createdAt: before, updatedAt: changed })))
  })

  it('reads the cloud after a refused upload, and sends the records again', async () => {
    onUpload = () => { throw new APIError('Invalid content', 400, 400, null, false) }
    expect((await manager.performSync()).status).toBe('failed')
    expect(await db.table(name).get('cloud')).toMatchObject({ name: 'From the cloud' })
    expect(await position()).toBe(before.toISOString())
  })

  it('keeps a rejected record as not uploaded until it is corrected', async () => {
    onUpload = () => ({ synced: [], conflicts: [], rejected: ['bad'] })
    expect((await manager.performSync()).status).toBe('failed')
    expect(await db.table(name).get('cloud')).toBeTruthy()
    expect(await db.table(name).get('bad')).toMatchObject({ name: 'bad', version: 2 })
    expect(await position()).toBe(before.toISOString())

    onUpload = () => ({ synced: [], conflicts: [], rejected: [] })
    expect((await manager.performSync()).status).toBe('succeeded')
    expect(uploads[1].map((item: any) => item.id)).toContain('bad')
    expect(await position()).not.toBe(before.toISOString())
  })
})
