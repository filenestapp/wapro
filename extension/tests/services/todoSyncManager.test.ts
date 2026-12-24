import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
// The real database, because its table hooks change times and versions.
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
import { todoService } from '../../src/services/todoService'
import { useLocalDataProvider } from '../../src/services/dataProvider'
import { deviceId, runsHere } from '../../src/services/todoDevice'
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'

const request = vi.spyOn(apiClient, 'request')

const early = new Date('2026-12-20T01:00:00Z')
const late = new Date('2026-12-21T01:00:00Z')
const latest = new Date('2026-12-22T01:00:00Z')
const planned = {
  id: 'a', title: 'Send quote', completed: false, contactIds: ['1@c.us'], dueDate: new Date('2026-12-24T01:00:00Z'),
  autoExecute: true, executionConfig: { type: 'message' }, messageId: 'm1', createdAt: early, updatedAt: early, version: 1,
}
// The flat form that GET /user/sync/todos answers.
const remote = (part = {}) => ({ ...planned, createdAt: undefined, dueDate: planned.dueDate.toISOString(),
  executed: false, executedAt: null, executionError: '', updatedAt: late.toISOString(), version: 2, source: 'client', deleted: false, ...part })
let pulled: any[]
let pushed: any // The answer to a push. Without one, the cloud accepts everything.
const lastSync = async () => (await db.settings.get('cloudTodosLastSync'))?.value
const todo = (id = 'a') => db.todos.get(id)
/** Put a row in exactly this state, past the hooks. */
const given = async (row: any) => {
  await db.todos.put({ ...row, version: -1, updatedAt: new Date(0) })
  await db.todos.put(row)
  expect(await todo(row.id)).toEqual(row)
}
const pushes = () => request.mock.calls.filter(([, options]: any) => options?.method === 'POST')
  .map(([, options]: any) => JSON.parse(JSON.stringify(options.body.todos)))

beforeEach(async () => {
  await initializeDatabase('todo-sync-test')
  await db.todos.clear()
  await db.settings.clear()
  pulled = []
  pushed = undefined
  request.mockReset().mockImplementation(async (_path: string, options?: any) =>
    ({ code: 0, data: options?.method === 'POST'
      ? pushed ?? { synced: JSON.parse(JSON.stringify(options.body.todos)), conflicts: [] }
      : { todos: pulled, serverTime: new Date().toISOString() } }) as any)
})
afterAll(() => closeAllDatabases())

describe('to-do sync', () => {
  it('pushes every field, null for no date, and leaves out what it does not know', async () => {
    await given({ ...planned, executed: true, executedAt: late, executionError: 'offline' })
    await given({ id: 'b', title: 'Old', completed: false, contactIds: [], createdAt: early, updatedAt: early, version: 1 })
    expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
    const [[a, b]] = pushes()
    expect(a.payload).toEqual({
      title: 'Send quote', completed: false, contactIds: ['1@c.us'], dueDate: '2026-12-24T01:00:00.000Z', autoExecute: true,
      executionConfig: { type: 'message', deviceId: deviceId() }, messageId: 'm1', executed: true, executedAt: late.toISOString(), executionError: 'offline' })
    expect(b.payload).toEqual({ title: 'Old', completed: false, contactIds: [], dueDate: null })
  })

  it('stores a new pulled to-do with the cloud times and version, once', async () => {
    pulled = [remote()]
    const before = Date.now()
    expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
    const stored = await todo()
    expect(stored).toMatchObject({ ...planned, createdAt: late, updatedAt: late, version: 2, executed: false,
      executionConfig: { type: 'message', deviceId: 'other' } })
    expect(Date.parse(await lastSync())).toBeGreaterThanOrEqual(before)
    await todoSyncManager.performSync()
    expect(await todo()).toEqual(stored)
  })

  it('applies a newer version with a cleared date and keeps the creation time', async () => {
    await given(planned)
    pulled = [remote({ title: 'New title', dueDate: null })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'New title', createdAt: early, updatedAt: late, version: 2 })
    expect((await todo())!.dueDate).toBeUndefined()
  })

  it('reads the nested form of a push answer', async () => {
    await given(planned)
    const { id, version, updatedAt, deleted, source, ...payload } = remote({ title: 'Cloud title' })
    pushed = { synced: [], conflicts: [{ id, version, updatedAt, deleted, source, payload }] }
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Cloud title', autoExecute: true, messageId: 'm1', version: 2 })
  })

  it('keeps an execution and completion of this device', async () => {
    await given({ ...planned, completed: true, executed: true, executedAt: early, executionError: 'offline' })
    pulled = [remote({ title: 'Edited elsewhere' })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Edited elsewhere', completed: true, executed: true, executedAt: early, executionError: 'offline' })
    // The cloud learns about the execution.
    expect(pushes()[0][0]).toMatchObject({ version: 3, payload: { title: 'Edited elsewhere', completed: true, executed: true } })
  })

  it.each([0, 2])('keeps a newer edit of this device at version %i, takes the execution and pushes it above the cloud', async version => {
    await given({ ...planned, title: 'Edited here', version, updatedAt: latest })
    pulled = [remote({ executed: true, executedAt: late.toISOString() })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Edited here', executed: true, executedAt: late, version: 3 })
    expect(pushes()).toHaveLength(1)
    expect(pushes()[0][0]).toMatchObject({ version: 3, payload: { title: 'Edited here', executed: true } })
    pulled = [remote({ title: 'Edited here', version: 3, updatedAt: latest.toISOString(), executed: true, executedAt: late.toISOString() })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ version: 3 })
    expect(pushes()).toHaveLength(1)
  })

  it('takes a later edit of another device that has the same version', async () => {
    await given({ ...planned, version: 2 })
    pulled = [remote({ title: 'Edited elsewhere' })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Edited elsewhere', version: 2, updatedAt: late })
  })

  it('ignores an older version', async () => {
    const synced = { ...planned, version: 5, syncedTime: early.getTime(), syncedVersion: 5, syncedBy: '0:0' }
    await given(synced)
    pulled = [remote({ title: 'Older' })]
    await todoSyncManager.performSync()
    expect(await todo()).toEqual(synced)
  })

  describe('automatic execution runs on one device', () => {
    const config = (id?: string) => ({ type: 'message', customMessage: 'Hello', ...(id && { deviceId: id }) }) as any
    const pull = async (part: any) => {
      pulled = [remote(part)]
      await todoSyncManager.performSync()
      return (await todo())!
    }

    it('does not run a to-do that another device planned, also from an older version', async () => {
      expect(runsHere(await pull({ executionConfig: config('laptop') }))).toBe(false)
      await db.todos.clear()
      expect(runsHere(await pull({ version: 3, executionConfig: config() }))).toBe(false)
    })

    it('keeps running a to-do of this device after an edit elsewhere', async () => {
      await given({ ...planned, executionConfig: config() })
      expect(runsHere(await pull({ title: 'Older client', executionConfig: config() }))).toBe(true)
      expect(runsHere(await pull({ title: 'New device', version: 3, updatedAt: latest.toISOString(), executionConfig: config('other') }))).toBe(true)
    })

    it('stops when another device takes the plan over', async () => {
      await given({ ...planned, executionConfig: config(deviceId()) })
      expect(runsHere(await pull({ executionConfig: config('laptop') }))).toBe(false)
    })

    it('leaves the plan of another device alone unless its settings change', async () => {
      useLocalDataProvider()
      await given({ ...planned, executionConfig: config('laptop') })
      await todoService.update('a', { title: 'New title', autoExecute: true, executionConfig: config() })
      expect((await todo())!.executionConfig!.deviceId).toBe('laptop')
      await todoService.update('a', { autoExecute: true, executionConfig: { ...config(), customMessage: 'Changed' } })
      expect(runsHere((await todo())!)).toBe(true)
    })

    it('takes a plan over when it is turned off and on again', async () => {
      useLocalDataProvider()
      await given({ ...planned, executionConfig: config('laptop') })
      await todoService.update('a', { autoExecute: false, executionConfig: null as any })
      await todoService.update('a', { autoExecute: true, executionConfig: config() })
      expect((await todo())!.executionConfig!.deviceId).toBe(deviceId())
      expect((await todoService.create({ title: 'New', autoExecute: true, executionConfig: config() } as any)).executionConfig!.deviceId).toBe(deviceId())
    })
  })

  it('pushes again when a push also meets a change, and gives up after three more', async () => {
    await given({ ...planned, title: 'Edited here', updatedAt: latest })
    let conflicts = 1
    let cloud = 4
    request.mockImplementation((async (_path: string, options?: any) => ({ code: 0, data: options?.method === 'POST'
      ? { synced: [], conflicts: conflicts-- > 0 ? [remote({ version: cloud++ })] : [] }
      : { todos: [remote({ version: cloud++ })], serverTime: new Date().toISOString() } })) as any)
    expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
    expect(pushes()).toHaveLength(2)
    conflicts = 9
    await db.settings.clear()
    expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
    expect(pushes()).toHaveLength(6)
    expect(await todo()).toMatchObject({ title: 'Edited here' })
  })

  it('stops when the workspace changes during the sync', async () => {
    request.mockImplementation((async (_path: string, options?: any) => {
      await initializeDatabase('todo-sync-other')
      return { code: 0, data: options?.method === 'POST' ? { synced: [] } : { todos: [remote()], serverTime: new Date().toISOString() } }
    }) as any)
    expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
    expect(await db.todos.count()).toBe(0)
    expect(await lastSync()).toBeUndefined()
  })

  it('leaves the last sync time alone when the pull fails', async () => {
    request.mockRejectedValue(new Error('offline'))
    expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
    expect(await lastSync()).toBeUndefined()
  })

  it('does not send a to-do that the server cannot store again until it changes', async () => {
    await given({ ...planned, id: 'empty', title: '' })
    await given(planned)
    request.mockImplementation((async (_path: string, options?: any) => ({ code: 0, data: options?.method === 'POST'
      ? { synced: options.body.todos.filter((row: any) => row.payload.title), conflicts: null,
        skipped: options.body.todos.filter((row: any) => !row.payload.title).map((row: any) => row.id) }
      : { todos: [], serverTime: new Date().toISOString() } })) as any)
    expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
    expect(pushes()).toHaveLength(1)
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(1)
    expect(await todo('empty')).toMatchObject({ id: 'empty', title: '' })

    await db.todos.update('empty', { title: 'Call back' })
    await todoSyncManager.performSync()
    expect(pushes().slice(1).map(rows => rows.map((row: any) => row.id))).toEqual([['empty']])
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(2)
  })

  it('sends a skipped to-do again once another device has stored it', async () => {
    const edited = { ...planned, title: '', completed: true, updatedAt: latest, version: 3 }
    await given(edited)
    pushed = { synced: null, conflicts: null, skipped: ['a'] }
    await todoSyncManager.performSync()
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(1)

    pulled = [remote({ version: 1 })]
    pushed = undefined
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(2)
    expect(pushes()[1]).toMatchObject([{ id: 'a', version: 3, payload: { completed: true } }])
  })

  it('sends a to-do again that the answer does not mention', async () => {
    await given(planned)
    pushed = { synced: null, conflicts: null }
    await todoSyncManager.performSync()
    pushed = { synced: null, conflicts: null, skipped: [] }
    await todoSyncManager.performSync()
    pushed = undefined
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(3)
    await todoSyncManager.performSync()
    expect(pushes()).toHaveLength(3)
  })

  it('cancels a running request when another account signs in, and gives every request a time limit', async () => {
    const state = authService.getState()
    let userId = 1
    const signedIn = vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId }) as any)
    try {
      let signal: AbortSignal | undefined
      request.mockImplementation(((_path: string, options: any) => { signal = options.signal; return new Promise(() => undefined) }) as any)
      const result = todoSyncManager.performSync()
      await vi.waitFor(() => expect(signal).toBeDefined())
      expect(request.mock.calls[0][1]).toMatchObject({ timeout: 60_000 })
      window.dispatchEvent(new CustomEvent('auth:session-changed'))
      expect(signal!.aborted).toBe(false)
      userId = 2
      window.dispatchEvent(new CustomEvent('auth:session-changed'))
      expect(signal!.aborted).toBe(true)
      expect(await result).toEqual({ status: 'failed' })
    } finally {
      signedIn.mockRestore()
    }
  })
})
