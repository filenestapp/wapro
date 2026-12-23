import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/services/apiClient'
import { settingService } from '../../src/services/settingService'
// The real database, because its table hooks change times and versions.
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'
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
let pushed: any
vi.spyOn(settingService, 'setSetting').mockImplementation((async (key: string, value: string) => {
  await db.settings.put({ key, value } as any)
}) as any)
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
  pushed = { synced: [], conflicts: [] }
  request.mockReset().mockImplementation(async (_path: string, options?: any) =>
    ({ code: 0, data: options?.method === 'POST' ? pushed : { todos: pulled } }) as any)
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
      executionConfig: { type: 'message' }, messageId: 'm1', executed: true, executedAt: late.toISOString(), executionError: 'offline' })
    expect(b.payload).toEqual({ title: 'Old', completed: false, contactIds: [], dueDate: null })
  })

  it('stores a new pulled to-do with the cloud times and version, once', async () => {
    pulled = [remote()]
    const before = Date.now()
    expect(await todoSyncManager.performSync()).toEqual({ status: 'succeeded' })
    const stored = await todo()
    expect(stored).toMatchObject({ ...planned, createdAt: late, updatedAt: late, version: 2, executed: false })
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
  })

  it.each([0, 2])('keeps a newer edit of this device at version %i, takes the execution and pushes it above the cloud', async version => {
    await given({ ...planned, title: 'Edited here', version, updatedAt: latest })
    pulled = [remote({ executed: true, executedAt: late.toISOString() })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Edited here', executed: true, executedAt: late, updatedAt: latest, version: 3 })
    expect(pushes()).toHaveLength(2)
    expect(pushes()[1][0]).toMatchObject({ version: 3, payload: { title: 'Edited here', executed: true } })
    pulled = [remote({ title: 'Edited here', version: 3, updatedAt: latest.toISOString(), executed: true, executedAt: late.toISOString() })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ version: 3 })
    expect(pushes()).toHaveLength(2)
  })

  it('takes a later edit of another device that has the same version', async () => {
    await given({ ...planned, version: 2 })
    pulled = [remote({ title: 'Edited elsewhere' })]
    await todoSyncManager.performSync()
    expect(await todo()).toMatchObject({ title: 'Edited elsewhere', version: 2, updatedAt: late })
  })

  it('ignores an older version, and deletes only what is not newer here', async () => {
    await given({ ...planned, version: 5 })
    pulled = [remote({ title: 'Older' })]
    await todoSyncManager.performSync()
    pulled = [remote({ deleted: true })]
    await todoSyncManager.performSync()
    expect(await todo()).toEqual({ ...planned, version: 5 })
    pulled = [remote({ deleted: true, version: 5 })]
    await todoSyncManager.performSync()
    expect(await todo()).toBeUndefined()
  })

  it('leaves the last sync time alone when the pull fails', async () => {
    request.mockRejectedValue(new Error('offline'))
    expect(await todoSyncManager.performSync()).toEqual({ status: 'failed' })
    expect(await lastSync()).toBeUndefined()
  })
})
