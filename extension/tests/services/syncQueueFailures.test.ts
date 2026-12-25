import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStartupManager } from '../../src/services/appStartupManager'
import { APIError, apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { billingService } from '../../src/services/billingService'
import { hybridDataProvider as data } from '../../src/services/dataProviders/hybridProvider'
import { syncQueue } from '../../src/services/dataProviders/syncQueue'
import { actionSyncManager } from '../../src/services/sync/actionSyncManager'
import { aiAnalysisReportSyncManager } from '../../src/services/sync/aiAnalysisReportSyncManager'
import { aiPromptSyncManager } from '../../src/services/sync/aiPromptSyncManager'
import { callLogSyncManager } from '../../src/services/sync/callLogSyncManager'
import { contactSyncManager } from '../../src/services/sync/contactSyncManager'
import { customTagSyncManager } from '../../src/services/sync/customTagSyncManager'
import { knowledgeSyncManager } from '../../src/services/sync/knowledgeSyncManager'
import { mediaSyncManager } from '../../src/services/sync/mediaSyncManager'
import { messageSyncManager } from '../../src/services/sync/messageSyncManager'
import { pluginSyncManager } from '../../src/services/sync/pluginSyncManager'
import { syncUserSettings } from '../../src/services/sync/settingsSyncManager'
import { timeBasedReplySyncManager } from '../../src/services/sync/timeBasedReplySyncManager'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }))

/** What the cloud holds, and the writes that it accepted. */
let rows: Map<string, any>
let written: Array<{ request: string; body: any }>
/** Every write that was tried. */
let tried: string[]
let failure: (() => never) | null
/** Two workspaces of one user with the same WhatsApp number, so with the same database. */
let tenant: number
/** The periodic syncs run: their routes answer with the rows, and take nothing. */
let syncing: boolean

const fail = {
  network: () => { throw new APIError('Failed to fetch', 0, 'NETWORK_ERROR', null, false) },
  'server error': () => { throw new APIError('Internal error', 503, 503, null, false) },
  refusal: () => { throw new APIError('Invalid content', 400, 400, null, false) },
}
const restart = async () => {
  (syncQueue as any).queue = []
  ;(syncQueue as any).loaded = new WeakSet()
  await (appStartupManager as any).rebuildSyncQueue()
}
const settle = () => vi.waitFor(() => expect((syncQueue as any).processing).toBeFalsy())

beforeEach(async () => {
  rows = new Map(); written = []; tried = []; failure = null; tenant = 10; syncing = false
  await initializeDatabase('15550000007@c.us', { skipDefaults: true })
  await Promise.all(db.tables.map(table => table.clear()))
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await syncQueue.clearQueue()
  data.setOnlineStatus(true)
  data.setSyncEnabled(true)
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: 1, isOnline: true, userAuth: { tenant: { id: tenant } } }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any)
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, { method = 'GET', body }: any = {}) => {
    const id = decodeURIComponent(path.split('?')[0].split('/')[3] ?? '')
    if (method !== 'GET') tried.push(`${method} ${path}`)
    failure?.()
    const listed = syncing && /^\/user\/(sync\/.+|settings|timebased-replies)$/.exec(path.split('?')[0])
    if (listed && method === 'POST') return { code: 0, data: { synced: [], conflicts: [] } }
    if (listed && method === 'GET') {
      // Nothing here changed since an earlier sync. The times of the syncs are settings in the cloud.
      const items = path.includes('since=') ? [] : [...rows].filter(([id]) => !id.endsWith('LastSync')).map(([id, row]) => ({ ...row, id, key: id, version: 5, updatedAt: '2026-01-01T00:00:00Z', payload: row }))
      return { code: 0, data: new Proxy({}, { get: () => items }) }
    }
    if (method === 'GET') {
      if (path === '/user/custom-tags') return { code: 0, data: { data: [...rows.values()] } }
      if (!rows.has(id)) throw new APIError('Not found', 404, 404, null, false)
      return { code: 0, data: { data: rows.get(id) } }
    }
    // These routes answer like this when the record is missing.
    if (/^\/user\/(custom-tags|media-tags)\/./.test(path) && !rows.has(id)) throw new APIError('Internal error', 500, 500, null, false)
    if ((method === 'PATCH' || (method === 'DELETE' && path.startsWith('/user/media/'))) && !rows.has(id)) throw new APIError('Not found', 404, 404, null, false)
    if (method === 'DELETE') rows.delete(id)
    else if (body?.id ?? id) rows.set(body?.id ?? id, { ...rows.get(body?.id ?? id), ...body })
    const sent = body === undefined ? undefined : JSON.parse(JSON.stringify(body))
    written.push({ request: `${method} ${path}`, body: sent })
    return { code: 0, data: { ...sent, data: sent, setting: { key: id, ...sent } } }
  }) as any)
})
afterEach(async () => {
  await settle()
  vi.restoreAllMocks()
  await syncQueue.clearQueue()
})
afterAll(() => closeAllDatabases())

const record: Record<string, any> = {
  contacts: { contactInfo: { id: 'x1', name: 'One' }, customData: {} },
  knowledge: { title: 'One', answer: 'A', answerType: 'text', tags: ['t'] },
  messages: { template: 'One', content: 'A' },
  campaigns: { name: 'One', contactIds: ['c1'], status: 'draft' },
  timeBasedReplies: { name: 'One', startTime: '09:00', endTime: '10:00', message: 'A', daysOfWeek: [1], enabled: true },
  actions: { name: 'One', action: '{}', label: 'frontend', description: 'D' },
  customTags: { name: 'One', color: '#111111' },
  aiAnalysisReports: { title: 'One', promptId: 'p', promptName: 'P', promptType: 'custom', contacts: [], messageCount: 0, results: [], status: 'completed' },
  aiPrompts: { name: 'One', content: 'A', type: 'custom', isActive: true },
  media: { name: 'One', originalName: 'One', type: 'image', size: 1, mimeType: 'image/png', url: 'https://example.com/a.png', tags: [] },
  mediaTags: { name: 'One', color: '#111111' },
  plugins: { name: 'One', actionId: 'a1', scope: 'all', position: 'below-name' },
}
const change: Record<string, any> = {
  contacts: { notes: 'Edited' }, messages: { content: 'Edited' }, knowledge: { title: 'Edited' }, aiAnalysisReports: { title: 'Edited' },
}
const provider = (type: string) => (data as any)[type]
const create = (type: string, id = 'x1') => provider(type).create({ id, ...structuredClone(record[type]) })
/** The bulk change of custom tags only stores tags that this device has already. */
const importOne = async (type: string, id = 'x1') => {
  const row = { id, ...structuredClone(record[type]) }
  if (type === 'customTags') await db.customTags.put({ ...row })
  return provider(type).bulkUpsert([row])
}
const update = (type: string, id = 'x1') => provider(type).update(id, change[type] ?? { name: 'Edited' })

const writes: Array<[string, string, () => Promise<unknown>]> = Object.keys(record).flatMap(type => [
  [type, 'create', () => create(type)],
  [type, 'update', () => update(type)],
  [type, 'delete', () => provider(type).delete('x1')],
] as Array<[string, string, () => Promise<unknown>]>)
writes.push(
  ['campaigns', 'start', () => data.campaigns.start('x1')],
  ['campaigns', 'pause', () => data.campaigns.pause('x1')],
  ['campaigns', 'resume', () => data.campaigns.resume('x1')],
  ['campaigns', 'cancel', () => data.campaigns.cancel('x1')],
  ['plugins', 'toggle', () => data.plugins.toggle('x1', false)],
  ['media', 'incrementUsageCount', () => data.media.incrementUsageCount('x1')],
  ['mediaTags', 'incrementUsage', () => data.mediaTags.incrementUsage('x1')],
  ['mediaTags', 'upsert of a new tag', () => data.mediaTags.upsert('x1', record.mediaTags)],
  ['mediaTags', 'upsert', () => data.mediaTags.upsert('x1', { ...record.mediaTags, name: 'Edited' })],
  ['settings', 'set', () => data.settings.set('theme', 'dark')],
  ['settings', 'delete', () => data.settings.delete('theme')],
  ['callLogs', 'bulkUpsert', () => data.callLogs.bulkUpsert([{ id: 'x1', peerJid: 'c1', callType: 'voice', timestamp: new Date(1000), updatedAt: new Date() }] as any)],
  ...['knowledge', 'messages', 'campaigns', 'timeBasedReplies', 'actions', 'customTags', 'aiAnalysisReports', 'aiPrompts', 'plugins']
    .map(type => [type, 'bulkUpsert', () => importOne(type)] as [string, string, () => Promise<unknown>]),
  ['settings', 'bulkUpsert', () => data.settings.bulkUpsert([{ key: 'theme', value: 'dark' }])],
)
const isNew = (operation: string) => ['create', 'bulkUpsert', 'upsert of a new tag'].includes(operation)
const timeless = (requests: typeof written) => JSON.parse(JSON.stringify(requests, (key, value) => /At$|^version$/.test(key) ? undefined
  : key === 'request' ? value.replace(/deletedAgoMs=\d+/, 'deletedAgoMs') : value))

describe.each(writes)('%s %s', (type, operation, write) => {
  /** A record that is in the cloud already, and the write that is under test. */
  const prepare = async () => {
    await Promise.all(db.tables.filter(({ name }) => name !== 'settings' && name !== 'syncQueue').map(table => table.clear()))
    rows.clear()
    if (record[type] && !isNew(operation)) await create(type)
    if (type === 'settings' && operation === 'delete') await data.settings.set('theme', 'dark')
    written = []; tried = []
  }

  it.each(['network', 'server error'] as const)('arrives once, as when it is sent at once, after a long %s failure and a restart', async kind => {
    await prepare()
    await write()
    const expected = timeless(written)
    expect(expected.length).toBeGreaterThan(0)

    await prepare()
    failure = fail[kind]
    await write()
    for (let i = 0; i < 6; i++) await syncQueue.processQueue()
    expect(await db.syncQueue.count()).toBe(1)
    await restart()
    expect(await db.syncQueue.count()).toBe(1)
    failure = null
    await restart()
    await syncQueue.processQueue()
    // The stored record can also have default values.
    expect(written).toHaveLength(expected.length)
    expect(timeless(written)).toMatchObject(expected)
    expect(await db.syncQueue.count()).toBe(0)
    expect(syncQueue.getQueueSize()).toBe(0)
  })

  it('is kept after a refusal, shown, and only sent again when asked, also after a restart', async () => {
    await prepare()
    failure = fail.refusal
    await write()
    const once = tried.length
    await syncQueue.processQueue()
    await restart()
    await syncQueue.processQueue()
    expect(tried).toHaveLength(once)
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [{ module: type, count: 1 }] })
    failure = null
    await syncQueue.retryRefused()
    expect(written.length).toBeGreaterThan(0)
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] })
    expect(await db.syncQueue.count()).toBe(0)
  })
})

describe('the order of changes of one record', () => {
  it('joins edits made during an outage and sends the last state', async () => {
    await create('plugins')
    written = []
    failure = fail.network
    await data.plugins.update('x1', { name: 'A', icon: 'one' })
    await data.plugins.update('x1', { name: 'B' })
    await settle()
    expect(await db.syncQueue.count()).toBe(1)
    failure = null
    await restart()
    expect(written).toHaveLength(1)
    expect(written[0].body).toMatchObject({ name: 'B', icon: 'one' })
  })

  it('does not let an older edit replace a newer one after the connection is back', async () => {
    await create('plugins')
    failure = fail.network
    await data.plugins.update('x1', { name: 'Old' })
    failure = null
    await data.plugins.update('x1', { name: 'New' })
    await settle()
    await syncQueue.processQueue()
    expect(rows.get('x1').name).toBe('New')
    expect(await db.syncQueue.count()).toBe(0)
  })

  it('does not hold up other records', async () => {
    await create('plugins')
    failure = fail.network
    await update('plugins')
    failure = null
    written = []
    await create('plugins', 'x2')
    expect(written.map(({ request }) => request)).toEqual(['POST /user/plugins'])
  })

  it('needs only the deletion of a record that never arrived', async () => {
    failure = fail.network
    for (const type of ['plugins', 'customTags', 'media', 'mediaTags']) {
      await create(type)
      await update(type)
      await settle() // a change that is being sent at the moment is not removed
      await provider(type).delete('x1')
    }
    await settle()
    expect((await db.syncQueue.toArray()).map(item => item.operationType)).toEqual(['delete', 'delete', 'delete', 'delete'])
    failure = null
    await restart()
    await syncQueue.processQueue()
    // The cloud never had them.
    expect(await db.syncQueue.count()).toBe(0)
    expect(rows.size).toBe(0)
  })

  it('sends a change after those from before a restart, also when the clock was set back', async () => {
    await create('plugins')
    failure = fail.network
    await update('plugins')
    await db.syncQueue.toCollection().modify(item => { item.timestamp += 3_600_000 })
    await restart()
    await data.plugins.delete('x1')
    expect((await db.syncQueue.toArray()).map(item => item.operationType)).toEqual(['delete'])
  })

  it.each([
    ['plugins', 'offline', ['delete']],
    ['plugins', 'with Cloud Sync off', []],
    ['media', 'with Cloud Sync off', ['delete']],
  ])('replaces what waits for %s with a deletion that is the first change after a start %s, also when the clock was set back', async (type, state, left) => {
    await create(type)
    failure = fail.network
    await update(type)
    await settle()
    await db.syncQueue.toCollection().modify(item => { item.timestamp += 3_600_000 })
    Object.assign(syncQueue as any, { queue: [], loaded: new WeakSet(), lastTimestamp: 0 }) // nothing has loaded the queue yet
    if (state === 'offline') data.setOnlineStatus(false)
    else await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
    await provider(type).delete('x1')
    const saved = await db.syncQueue.toArray()
    expect(saved.map(item => item.operationType)).toEqual(left)
    // Saved with the time that counts, for the next start.
    expect(saved.map(item => item.timestamp)).toEqual((syncQueue as any).queue.map((item: any) => item.timestamp))
  })

  it.each(['fails', 'arrives'])('keeps a record that was created again before the request that deletes the former one %s', async end => {
    await create('plugins')
    let finish: (() => void) | undefined
    const cloud = vi.mocked(apiClient.request).getMockImplementation()!
    vi.mocked(apiClient.request).mockImplementationOnce((async (path: string, options: any) => {
      await new Promise<void>(resolve => { finish = resolve })
      if (end === 'fails') fail.network()
      return cloud(path, options)
    }) as any)
    const deleting = data.plugins.delete('x1')
    await vi.waitFor(() => expect(finish).toBeDefined())
    data.setOnlineStatus(false)
    await create('plugins')
    finish!()
    await deleting
    data.setOnlineStatus(true)
    await settle()
    await syncQueue.processQueue()
    expect(await db.syncQueue.count()).toBe(0)
    expect(rows.has('x1')).toBe(true)
  })

  it('sends a refused change again with the correction of the user', async () => {
    await create('plugins')
    failure = fail.refusal
    await data.plugins.update('x1', { name: 'Wrong', icon: 'one' })
    failure = null
    written = []
    await data.plugins.update('x1', { name: 'Right' })
    await settle()
    expect(rows.get('x1')).toMatchObject({ name: 'Right', icon: 'one' })
    expect((await syncQueue.getUnsynced()).refused).toEqual([])
  })

  it.each(Object.keys(record))('sends a refused new record of %s as the user corrected it', async type => {
    failure = fail.refusal
    await create(type)
    await restart()
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    failure = null
    // Only the corrected content is accepted.
    request.mockImplementation((async (path: string, options: any) => {
      if (options?.method === 'POST' && !JSON.stringify(options.body).includes('Edited')) fail.refusal()
      return answer(path, options)
    }) as any)
    await update(type)
    await settle()
    await syncQueue.processQueue()
    expect(JSON.stringify(rows.get('x1'))).toContain('Edited')
    expect((await syncQueue.getUnsynced()).refused).toEqual([])
    expect(await db.syncQueue.count()).toBe(0)
  })

  it('a deletion that arrives removes the refused change', async () => {
    await create('plugins')
    failure = fail.refusal
    await update('plugins')
    failure = null
    await data.plugins.delete('x1')
    expect(rows.size).toBe(0)
    expect(await db.syncQueue.count()).toBe(0)
  })

  it('a change of many records that keeps failing does not hold up a deletion for ever', async () => {
    await create('messages')
    failure = fail['server error']
    await data.messages.bulkUpsert([{ id: 'x2', ...record.messages }])
    await data.messages.delete('x1')
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    failure = null
    request.mockImplementation((async (path: string, options: any) => {
      if (options?.method !== 'DELETE') throw new APIError('Internal error', 500, 500, null, false)
      return answer(path, options)
    }) as any)
    for (let i = 0; i < 4; i++) await syncQueue.processQueue()
    expect(rows.has('x1')).toBe(false)
    expect((await db.syncQueue.toArray()).map(item => item.operationType)).toEqual(['bulkUpsert'])
  })
})

describe('a change of many records that arrives late', () => {
  const bulkTypes = ['knowledge', 'messages', 'campaigns', 'timeBasedReplies', 'actions', 'customTags', 'plugins']
  /** Only these requests fail. */
  const failing = (kind: keyof typeof fail, matches: (path: string, options: any) => boolean) => {
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    request.mockImplementation((async (path: string, options: any = {}) => {
      if ((options.method ?? 'GET') !== 'GET' && matches(path, options)) fail[kind]()
      return answer(path, options)
    }) as any)
    return () => { request.mockImplementation(answer) }
  }
  /** The plugin route takes the records in a list. */
  const newest = (id: string) => {
    const seen = written.flatMap(({ request, body }) => body?.plugins ?? (request.startsWith('DELETE') && request.endsWith(`/${id}`) ? [{ id, deleted: true }] : [{ id: decodeURIComponent(request.split('/')[3] ?? ''), ...body }]))
    return seen.filter(row => row.id === id).at(-1)
  }

  it.each(bulkTypes)('A: does not replace a later edit, behind an edit of %s that keeps failing', async type => {
    await create(type)
    const restore = failing('server error', path => path.endsWith('/x1'))
    await update(type)
    await importOne(type, 'x2')
    await update(type, 'x2')
    for (let i = 0; i < 5; i++) await syncQueue.processQueue(i % 2 === 0)
    restore()
    await syncQueue.processQueue()
    expect(JSON.stringify(newest('x2'))).toContain('Edited')
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(bulkTypes)('B: does not bring back a deleted record, behind an edit of %s that keeps failing', async type => {
    await create(type)
    const restore = failing('server error', path => path.endsWith('/x1'))
    await update(type)
    await importOne(type, 'x2')
    await provider(type).delete('x2')
    for (let i = 0; i < 5; i++) await syncQueue.processQueue(i % 2 === 0)
    restore()
    await syncQueue.processQueue()
    expect(newest('x2') ?? { deleted: true }).toMatchObject({ deleted: true })
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(bulkTypes.flatMap(type => [[type, 'edit'], [type, 'deletion']]))('C: keeps an %s %s that went past it after three failures', async (type, what) => {
    await create(type)
    await create(type, 'x2')
    const restore = failing('server error', (_path, { method, body }) => method !== 'DELETE' && !JSON.stringify(body).includes('Edited'))
    await importOne(type, 'x2')
    for (let i = 0; i < 4; i++) await syncQueue.processQueue()
    if (what === 'edit') await update(type, 'x2')
    else await provider(type).delete('x2')
    await settle()
    // The later change has arrived, the first one has not.
    if (what === 'edit') expect(JSON.stringify(newest('x2'))).toContain('Edited')
    else expect(newest('x2')).toMatchObject({ deleted: true })
    restore()
    await syncQueue.processQueue()
    await syncQueue.processQueue()
    if (what === 'edit') expect(JSON.stringify(newest('x2'))).toContain('Edited')
    else expect(newest('x2')).toMatchObject({ deleted: true })
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(bulkTypes)('D: does not replace a later edit of %s when it was refused and is sent again', async type => {
    failure = fail.refusal
    await importOne(type, 'x2')
    failure = null
    await update(type, 'x2')
    await settle()
    await syncQueue.retryRefused()
    expect(JSON.stringify(newest('x2'))).toContain('Edited')
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(bulkTypes)('D: is not replaced by a refused edit of %s that is sent again', async type => {
    await create(type, 'x2')
    failure = fail.refusal
    await update(type, 'x2')
    failure = null
    await provider(type).bulkUpsert([{ id: 'x2', ...structuredClone(record[type]), ...(change[type] ? Object.fromEntries(Object.keys(change[type]).map(key => [key, 'Imported'])) : { name: 'Imported' }), version: 99 }])
    await settle()
    await syncQueue.retryRefused()
    expect(JSON.stringify(newest('x2'))).toContain('Imported')
    expect(await db.syncQueue.count()).toBe(0)
  })

  it('leaves out contacts and call logs that were deleted meanwhile', async () => {
    failure = fail.network
    await data.contacts.syncWhatsAppContacts([{ id: 'c1', name: 'One' }, { id: 'c2', name: 'Two' }])
    await vi.waitFor(async () => expect(await db.syncQueue.count()).toBe(1))
    await data.callLogs.bulkUpsert([{ id: 'l1', peerJid: 'c1', timestamp: 1 }, { id: 'l2', peerJid: 'c1', timestamp: 1 }] as any)
    await vi.waitFor(async () => expect(await db.syncQueue.count()).toBe(2))
    await db.contacts.delete('c1')
    await db.callLogs.delete('l1')
    failure = null
    await restart()
    expect(written.map(({ body }) => (body.contacts ?? body.logs).map((row: any) => row.id))).toEqual([['c2'], ['l2']])
  })

  it('that failed three times does not delay others until its next try', async () => {
    await create('messages')
    const restore = failing('server error', (_path, options) => options.method === 'POST' || _path.endsWith('/x2'))
    await importOne('messages', 'x2')
    for (let i = 0; i < 4; i++) await syncQueue.processQueue()
    await update('messages')
    await settle()
    expect(rows.get('x1').content).toBe('Edited')
    restore()
  })
})

describe('a change of the workspace while a change is being sent', () => {
  /** The workspace changes with the answer to this request. Returns the workspaces that sent a write. */
  const leaveDuring = (count: number) => {
    const senders: number[] = []
    let requests = 0
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    request.mockImplementation((async (path: string, options: any = {}) => {
      if ((options.method ?? 'GET') !== 'GET') senders.push(tenant)
      requests++
      try { return await answer(path, options) } finally { if (requests === count) tenant = 20 }
    }) as any)
    return { senders, reached: () => requests >= count, end: () => { request.mockImplementation(answer) } }
  }

  it.each(writes)('sends nothing of %s %s to the other workspace, and the rest after the return', async (type, operation, write) => {
    for (let count = 1; count < 5; count++) {
      tenant = 10
      rows.clear()
      if (type === 'settings') await db.settings.delete('theme')
      else await db.table(type === 'knowledge' ? 'knowledgeEntries' : type).clear()
      if (record[type] && !isNew(operation)) await create(type)
      failure = fail.network
      await write()
      failure = null
      const change = leaveDuring(count)
      await syncQueue.processQueue()
      await syncQueue.processQueue()
      expect(change.senders.filter(sender => sender !== 10)).toEqual([])
      const reached = change.reached()
      change.end()
      tenant = 10
      await syncQueue.processQueue()
      expect(await db.syncQueue.count()).toBe(0)
      if (operation === 'delete' && type !== 'settings') expect(rows.has('x1')).toBe(false)
      if (!reached) return
    }
  })

  const many = ['knowledge', 'messages', 'campaigns', 'timeBasedReplies', 'actions', 'customTags']
  const three = async (type: string) => {
    const list = ['a', 'b', 'c'].map(id => ({ id, ...structuredClone(record[type]) }))
    if (type === 'customTags') await db.customTags.bulkPut(structuredClone(list))
    return provider(type).bulkUpsert(list)
  }

  it.each(many.flatMap(type => [[type, 'at once'], [type, 'from the queue']]))('stops an import of %s that is sent %s, and goes on after the return', async (type, when) => {
    if (when === 'from the queue') {
      failure = fail.network
      await three(type)
      failure = null
    }
    const change = leaveDuring(2)
    await (when === 'at once' ? three(type) : syncQueue.processQueue())
    await settle()
    expect(tenant).toBe(20)
    expect(change.senders.filter(sender => sender !== 10)).toEqual([])
    expect(rows.size).toBeLessThan(3)
    change.end()
    expect(await db.syncQueue.count()).toBe(1)
    tenant = 10
    await syncQueue.processQueue()
    expect([...rows.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(many.flatMap(type => [[type, 'at once'], [type, 'from the queue']]))('an import of %s that is sent %s goes on after a refused record and counts only that one', async (type, when) => {
    if (when === 'from the queue') {
      failure = fail.network
      await three(type)
      failure = null
    }
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    request.mockImplementation((async (path: string, options: any = {}) => {
      if (options.method === 'POST' && options.body.id === 'b') fail.refusal()
      return answer(path, options)
    }) as any)
    await (when === 'at once' ? three(type) : syncQueue.processQueue())
    expect([...rows.keys()].sort()).toEqual(['a', 'c'])
    const left = { waiting: 0, refused: [{ module: type, count: 1 }] }
    expect(await syncQueue.getUnsynced()).toEqual(left)
    await restart()
    expect(await syncQueue.getUnsynced()).toEqual(left)
    request.mockImplementation(answer)
    written = []
    await syncQueue.retryRefused()
    expect(rows.has('b')).toBe(true)
    expect(written).toHaveLength(1)
    expect(await db.syncQueue.count()).toBe(0)
  })

  it.each(['a refusal', 'a change of the workspace', 'an outage'])('imports three flows without an ID once each, also with %s', async what => {
    const flows = ['One', 'Two', 'Three'].map(name => ({ ...record.actions, name }))
    const request = vi.mocked(apiClient.request)
    const answer = request.getMockImplementation()!
    if (what === 'a refusal') {
      request.mockImplementation((async (path: string, options: any = {}) => {
        if (options.method === 'POST' && options.body.name === 'Two') fail.refusal()
        return answer(path, options)
      }) as any)
    } else if (what === 'an outage') failure = fail.network
    else leaveDuring(4)
    await data.actions.bulkUpsert(flows)
    await settle()
    expect(rows.size).toBeLessThan(3)
    request.mockImplementation(answer)
    failure = null
    tenant = 10
    await restart()
    await syncQueue.retryRefused()
    const names = (list: any[]) => list.map(({ name }) => name).sort()
    expect(names(await db.actions.toArray())).toEqual(['One', 'Three', 'Two'])
    expect(names([...rows.values()])).toEqual(['One', 'Three', 'Two'])
    expect(written.filter(({ request }) => request.startsWith('POST'))).toHaveLength(3)
    expect(await db.syncQueue.count()).toBe(0)
  })

  it('does not send a change when the workspace changes while the queue is read', async () => {
    await create('plugins')
    failure = fail.network
    await data.plugins.delete('x1')
    failure = null
    tried = []
    const read = db.syncQueue.get.bind(db.syncQueue)
    vi.spyOn(db.syncQueue, 'get').mockImplementationOnce((async (id: any) => {
      const row = await read(id)
      tenant = 20
      return row
    }) as any)
    await syncQueue.processQueue()
    expect(tried).toEqual([])
    expect(await db.syncQueue.count()).toBe(1)
  })
})

describe('a sync while the cloud still has a record that was deleted here', () => {
  const managers: Record<string, () => Promise<{ status: string }>> = {
    contacts: () => contactSyncManager.performSync(),
    knowledge: () => knowledgeSyncManager.performSync(),
    messages: () => messageSyncManager.performSync(),
    timeBasedReplies: () => timeBasedReplySyncManager.performSync(),
    actions: () => actionSyncManager.performSync(),
    customTags: () => customTagSyncManager.performSync(),
    aiAnalysisReports: () => aiAnalysisReportSyncManager.performSync(),
    aiPrompts: () => aiPromptSyncManager.performSync(),
    media: () => mediaSyncManager.performSync(),
    mediaTags: () => mediaSyncManager.performSync(),
    plugins: () => pluginSyncManager.performSync(),
    callLogs: () => callLogSyncManager.performSync(),
    settings: () => syncUserSettings(),
  }
  const id = (type: string) => type === 'settings' ? 'theme' : 'x1'
  const here = (type: string) => db.table(type === 'knowledge' ? 'knowledgeEntries' : type).get(id(type))
  const sync = async (type: string) => {
    syncing = true
    expect((await managers[type]()).status).toBe('succeeded')
    syncing = false
  }
  const prepare = async (type: string) => {
    if (type === 'settings') await data.settings.set('theme', 'dark')
    else if (type === 'callLogs') await data.callLogs.bulkUpsert([{ id: 'x1', remote: 'c1', timestamp: new Date(1000), updatedAt: new Date() }] as any)
    else await create(type)
    // A bulk request has all records in one.
    if (type === 'callLogs') { rows.set('x1', { remote: 'c1', timestamp: 1000 }) }
    expect(await here(type)).toBeTruthy()
    expect(rows.has(id(type))).toBe(true)
  }
  const remove = (type: string) => provider(type).delete(id(type))

  it.each(Object.keys(managers))('does not add %s again while the deletion waits', async type => {
    await prepare(type)
    failure = fail.network
    await remove(type)
    failure = null
    await sync(type)
    expect(await here(type)).toBeUndefined()
    await syncQueue.processQueue()
    expect(rows.has(id(type))).toBe(false)
    expect(await here(type)).toBeUndefined()
  })

  it.each(Object.keys(managers))('does not add %s again after a refused deletion, until the user gives the deletion up', async type => {
    await prepare(type)
    failure = fail.refusal
    await remove(type)
    failure = null
    await sync(type)
    await sync(type)
    expect(await here(type)).toBeUndefined()
    await syncQueue.dismissRefused()
    await sync(type)
    expect(await here(type)).toBeTruthy()
  })

  it.each(Object.keys(managers))('does not add %s again when the deletion arrives between the question and the answer', async type => {
    for (const waited of [false, true]) {
      await db.settings.where('key').startsWith('cloud').filter(({ key }) => key !== 'cloudSyncEnabled').delete()
      await prepare(type)
      if (waited) {
        failure = fail.network
        await remove(type)
        failure = null
      }
      const request = vi.mocked(apiClient.request)
      const answer = request.getMockImplementation()!
      let reads = 0
      request.mockImplementation((async (path: string, options: any = {}) => {
        const result = await answer(path, options)
        if ((options.method ?? 'GET') === 'GET' && (type === 'media' ? /^\/user\/sync\/media(\?|$)/ : /^\/user\/(sync|settings$|timebased-replies$)/).test(path) && !reads++) {
          await (waited ? syncQueue.processQueue() : remove(type))
        }
        return result
      }) as any)
      await sync(type)
      request.mockImplementation(answer)
      expect(reads).toBeGreaterThan(0)
      expect(rows.has(id(type))).toBe(false)
      expect(await db.syncQueue.count()).toBe(0)
      expect(await here(type)).toBeUndefined()
    }
  })

  it('a plugin keeps its actions, also when they were changed while the cloud could not be reached', async () => {
    failure = fail.network
    await data.plugins.create({ id: 'x1', ...record.plugins, syncActionId: 's1' })
    failure = null
    await syncQueue.processQueue()
    expect(rows.get('x1')).toMatchObject({ actionId: 'a1', syncActionId: 's1' })
    failure = fail.network
    await data.plugins.update('x1', { actionId: 'a2', syncActionId: '' })
    failure = null
    await restart()
    expect(rows.get('x1')).toMatchObject({ actionId: 'a2', syncActionId: '' })
    failure = fail.refusal
    await remove('plugins')
    failure = null
    await syncQueue.dismissRefused()
    await sync('plugins')
    expect(await here('plugins')).toMatchObject({ actionId: 'a2', syncActionId: '' })
  })

  it('a deletion that waits in one workspace does not hide the record of another one', async () => {
    await prepare('contacts')
    failure = fail.network
    await remove('contacts')
    failure = null
    tenant = 20
    await sync('contacts')
    expect(await here('contacts')).toBeTruthy()
  })

  it.each(Object.keys(record))('a deletion of %s that the cloud does not have ends the refused changes', async type => {
    failure = fail.refusal
    await create(type)
    failure = null
    expect((await syncQueue.getUnsynced()).refused).toEqual([{ module: type, count: 1 }])
    failure = () => { throw new APIError('Not found', 404, 404, null, false) }
    await remove(type)
    failure = null
    expect(await syncQueue.getUnsynced()).toEqual({ waiting: 0, refused: [] })
    expect(await db.syncQueue.count()).toBe(0)
  })
})

describe('the pauses', () => {
  it('grow up to five minutes, and a reconnection does not wait for them', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    failure = fail.network
    await create('plugins')
    tried = []
    const lookups = vi.mocked(apiClient.request)
    const pauses: number[] = []
    for (let i = 0; i < 6; i++) {
      lookups.mockClear()
      let waited = 0
      while (!lookups.mock.calls.length && waited < 900) {
        await syncQueue.processQueue(true)
        if (lookups.mock.calls.length) break
        now += 30_000; waited += 30
      }
      pauses.push(waited)
    }
    expect(pauses).toEqual([0, 30, 60, 120, 240, 300])
    expect((await syncQueue.getUnsynced()).waiting).toBe(1)
    failure = null
    data.setOnlineStatus(false)
    data.setOnlineStatus(true)
    await settle()
    expect(rows.has('x1')).toBe(true)
  })
})

it('a dismissed change is not sent any more', async () => {
  failure = fail.refusal
  await create('plugins')
  await syncQueue.dismissRefused()
  failure = null
  await restart()
  expect(written).toEqual([])
  expect(await db.plugins.get('x1')).toBeTruthy()
})

it('refused changes of another user are not shown and not sent', async () => {
  failure = fail.refusal
  await create('plugins')
  const state = authService.getState()
  vi.mocked(authService.getState).mockImplementation(() => ({ ...state, userId: 2 }) as any)
  failure = null
  expect((await syncQueue.getUnsynced()).refused).toEqual([])
  await syncQueue.retryRefused()
  await syncQueue.dismissRefused()
  expect(written).toEqual([])
  expect(await db.syncQueue.count()).toBe(1)
})

it('a change that another tab has sent is not sent again', async () => {
  failure = fail.network
  await create('plugins')
  await db.syncQueue.clear()
  failure = null
  await syncQueue.processQueue()
  expect(written).toEqual([])
  expect(syncQueue.getQueueSize()).toBe(0)
})

it('a file deleted while cloud sync is turned off frees its storage once it is on again', async () => {
  await create('media')
  await create('mediaTags')
  written = []
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
  await data.mediaTags.delete('x1')
  await data.media.delete('x1')
  await syncQueue.processQueue()
  await restart()
  expect(tried.filter(request => request.startsWith('DELETE'))).toEqual([])
  expect((await syncQueue.getUnsynced()).waiting).toBe(0)
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  await syncQueue.processQueue()
  expect(written.map(({ request }) => request)).toEqual([expect.stringMatching(/^DELETE \/user\/media\/x1\?deletedAgoMs=\d+$/)])
  expect(syncQueue.getQueueSize()).toBe(0)
})

it('the new link of a file reaches the cloud', async () => {
  await create('media')
  written = []
  await data.media.update('x1', { url: 'https://example.com/b.png' })
  await data.media.update('x1', { name: 'Edited' })
  expect(written.map(({ body }) => body.url)).toEqual(['https://example.com/b.png', undefined])
})

const answerWithTwoEntries = () => {
  vi.mocked(apiClient.request).mockImplementation((async (path: string) => ({ code: 0, data: path.startsWith('/user/sync/media?') || path === '/user/sync/media'
    ? { media: ['m1', 'other-device'].map(id => ({ id, name: 'photo.jpg', type: 'image', size: 4, url: 'https://example.com/m1', mimeType: 'image/jpeg', version: 1, updatedAt: '2026-01-01T00:00:00Z' })) }
    : {} })) as any)
}

it('a file that the server added to the media library is listed here', async () => {
  answerWithTwoEntries()
  await mediaSyncManager.performSync()
  // Two devices listed it. It is shown once.
  expect(await db.media.toArray()).toEqual([expect.objectContaining({ id: 'm1', name: 'photo.jpg', url: 'https://example.com/m1' })])
})

it('a file whose deletion waits is not listed again under the entry of another device', async () => {
  await db.media.add({ id: 'other-device', name: 'photo.jpg', type: 'image', size: 4, url: 'https://example.com/m1', mimeType: 'image/jpeg', tags: [], version: 1, createdAt: new Date(), updatedAt: new Date() } as any)
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
  await data.media.delete('other-device')
  answerWithTwoEntries()
  await mediaSyncManager.performSync() // the answer still has both entries
  expect(await db.media.count()).toBe(0)
})
