import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ request: vi.fn(), settings: new Map<string, any>(), todos: new Map<string, any>() }))
vi.mock('../../src/services/apiClient', () => ({ apiClient: { request: mocks.request } }))
vi.mock('../../src/services/syncTimeManager', () => ({ getModuleByKey: () => undefined, isCloudSyncEnabled: async () => true }))
vi.mock('../../src/services/settingService', () => ({
  settingService: { setSetting: async (key: string, value: string) => { mocks.settings.set(key, { key, value }) } },
}))
vi.mock('../../src/utils/database', () => ({ db: {
  settings: { get: async (key: string) => mocks.settings.get(key) },
  todos: {
    toArray: async () => [...mocks.todos.values()],
    get: async (id: string) => mocks.todos.get(id),
    put: async (row: any) => { mocks.todos.set(row.id, row) },
    update: async (id: string, part: any) => { mocks.todos.set(id, { ...mocks.todos.get(id), ...part }) },
    delete: async (id: string) => { mocks.todos.delete(id) },
  },
} }))
import { todoSyncManager } from '../../src/services/sync/todoSyncManager'

const early = new Date('2026-12-20T01:00:00Z')
const late = new Date('2026-12-21T01:00:00Z')
const planned = {
  id: 'a', title: 'Send quote', completed: false, contactIds: ['1@c.us'], dueDate: new Date('2026-12-24T01:00:00Z'),
  autoExecute: true, executionConfig: { type: 'message' }, messageId: 'm1', createdAt: early, updatedAt: early, version: 1,
}
// The flat form that GET /user/sync/todos answers.
const remote = (part = {}) => ({ ...planned, createdAt: undefined, dueDate: planned.dueDate.toISOString(),
  executed: false, executedAt: null, executionError: '', updatedAt: late.toISOString(), version: 2, source: 'client', deleted: false, ...part })
let pulled: any[]
let pushed: any
const lastSync = () => mocks.settings.get('cloudTodosLastSync')?.value

beforeEach(() => {
  mocks.request.mockReset()
  mocks.settings.clear()
  mocks.todos.clear()
  pulled = []
  pushed = { synced: [], conflicts: [] }
  mocks.request.mockImplementation(async (_path: string, options?: any) => ({ data: options?.method === 'POST' ? pushed : { todos: pulled } }))
})

describe('to-do sync', () => {
  it('pushes every field, null for no date, and leaves out what it does not know', async () => {
    mocks.todos.set('a', { ...planned, executed: true, executedAt: late, executionError: 'offline' })
    mocks.todos.set('b', { id: 'b', title: 'Old', completed: false, contactIds: [], updatedAt: early })
    expect(await todoSyncManager.syncAll()).toEqual({ status: 'succeeded' })
    const { todos } = JSON.parse(JSON.stringify(mocks.request.mock.calls[0][1].body))
    expect(todos[0].payload).toEqual({
      title: 'Send quote', completed: false, contactIds: ['1@c.us'], dueDate: '2026-12-24T01:00:00.000Z', autoExecute: true,
      executionConfig: { type: 'message' }, messageId: 'm1', executed: true, executedAt: late.toISOString(), executionError: 'offline' })
    expect(todos[1].payload).toEqual({ title: 'Old', completed: false, contactIds: [], dueDate: null })
  })

  it('stores a pulled to-do with all fields and moves the last sync time', async () => {
    pulled = [remote()]
    expect(await todoSyncManager.syncAll()).toEqual({ status: 'succeeded' })
    expect(mocks.todos.get('a')).toMatchObject({ ...planned, createdAt: late, updatedAt: late, version: 2, executed: false })
    expect(lastSync()).toBeTruthy()
  })

  it('applies a newer version once, with a cleared date, and keeps the creation time', async () => {
    mocks.todos.set('a', planned)
    pulled = [remote({ title: 'New title', dueDate: null })]
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toMatchObject({ title: 'New title', dueDate: undefined, createdAt: early, version: 2 })
    const stored = mocks.todos.get('a')
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toBe(stored)
  })

  it('reads the nested form of a push answer', async () => {
    mocks.todos.set('a', planned)
    const { id, version, updatedAt, ...payload } = remote({ title: 'Cloud title' })
    pushed = { synced: [], conflicts: [{ id, version, updatedAt, deleted: false, source: 'client', payload }] }
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toMatchObject({ title: 'Cloud title', autoExecute: true, messageId: 'm1', version: 2 })
  })

  it('keeps an execution of either side', async () => {
    mocks.todos.set('a', { ...planned, executed: true, executedAt: early, executionError: 'offline' })
    pulled = [remote({ title: 'Edited elsewhere' })]
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toMatchObject({ title: 'Edited elsewhere', executed: true, executedAt: early, executionError: 'offline' })

    // An edit on this device is newer than the execution on the other one.
    mocks.todos.set('a', { ...planned, title: 'Edited here', updatedAt: new Date('2026-12-22T01:00:00Z') })
    pulled = [remote({ executed: true, executedAt: late.toISOString() })]
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toMatchObject({ title: 'Edited here', executed: true, executedAt: late })
  })

  it('does not let an older cloud copy replace a newer edit', async () => {
    const edited = { ...planned, title: 'Edited here', version: 0, updatedAt: new Date('2026-12-22T01:00:00Z') }
    mocks.todos.set('a', edited)
    pulled = [remote({ title: 'Older' })]
    await todoSyncManager.syncAll()
    expect(mocks.todos.get('a')).toBe(edited)
  })

  it('reports a failed pull and keeps the last sync time', async () => {
    mocks.request.mockRejectedValue(new Error('offline'))
    expect(await todoSyncManager.syncAll()).toEqual({ status: 'failed' })
    expect(lastSync()).toBeUndefined()
  })
})
