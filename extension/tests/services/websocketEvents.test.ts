import { describe, it, expect } from 'vitest'

const normalizeTaskPayload = (data: any) => {
  const raw = data?.task || data?.todo || data
  if (!raw || typeof raw !== 'object') return null

  const contactIds = Array.isArray(raw.contactIds)
    ? raw.contactIds.map((item: any) => String(item).trim()).filter(Boolean)
    : []

  const normalized = {
    id: raw.id || raw.todoId || undefined,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    completed: raw.completed === true,
    dueDate: raw.dueDate || null,
    contactIds,
    autoExecute: raw.autoExecute === true,
    executionConfig: raw.executionConfig,
    messageId: raw.messageId || undefined,
    executed: raw.executed === true,
    executedAt: raw.executedAt || undefined,
    executionError: raw.executionError || undefined,
  }

  if (!normalized.title) return null
  return normalized
}

describe('normalizeTaskPayload', () => {
  it('normalizes valid task data', () => {
    const data = { task: { id: 't1', title: 'My Task', completed: false } }
    const result = normalizeTaskPayload(data)
    expect(result).not.toBeNull()
    expect(result!.id).toBe('t1')
    expect(result!.title).toBe('My Task')
    expect(result!.completed).toBe(false)
  })

  it('reads from data.todo alias', () => {
    const data = { todo: { id: 't2', title: 'Todo Item', completed: true } }
    const result = normalizeTaskPayload(data)
    expect(result!.title).toBe('Todo Item')
    expect(result!.completed).toBe(true)
  })

  it('reads from data directly when no task/todo key', () => {
    const data = { id: 't3', title: 'Direct', completed: false }
    const result = normalizeTaskPayload(data)
    expect(result!.title).toBe('Direct')
  })

  it('returns null for null data', () => {
    expect(normalizeTaskPayload(null)).toBeNull()
  })

  it('returns null for undefined data', () => {
    expect(normalizeTaskPayload(undefined)).toBeNull()
  })

  it('returns null for string data', () => {
    expect(normalizeTaskPayload('not an object')).toBeNull()
  })

  it('returns null for empty title', () => {
    const data = { task: { id: 't4', title: '' } }
    expect(normalizeTaskPayload(data)).toBeNull()
  })

  it('returns null for whitespace-only title', () => {
    const data = { task: { id: 't5', title: '   ' } }
    expect(normalizeTaskPayload(data)).toBeNull()
  })

  it('returns null for missing title', () => {
    const data = { task: { id: 't6' } }
    expect(normalizeTaskPayload(data)).toBeNull()
  })

  it('trims title', () => {
    const data = { task: { id: 't7', title: '  Trimmed Title  ' } }
    expect(normalizeTaskPayload(data)!.title).toBe('Trimmed Title')
  })

  it('normalizes contactIds array', () => {
    const data = { task: { title: 'T', contactIds: ['a', 'b', 'c'] } }
    expect(normalizeTaskPayload(data)!.contactIds).toEqual(['a', 'b', 'c'])
  })

  it('filters empty contactIds', () => {
    const data = { task: { title: 'T', contactIds: ['a', '', '  ', 'b'] } }
    expect(normalizeTaskPayload(data)!.contactIds).toEqual(['a', 'b'])
  })

  it('defaults contactIds to empty array when not provided', () => {
    const data = { task: { title: 'T' } }
    expect(normalizeTaskPayload(data)!.contactIds).toEqual([])
  })

  it('defaults contactIds to empty array for non-array', () => {
    const data = { task: { title: 'T', contactIds: 'not-array' } }
    expect(normalizeTaskPayload(data)!.contactIds).toEqual([])
  })

  it('preserves dueDate', () => {
    const data = { task: { title: 'T', dueDate: '2025-12-31' } }
    expect(normalizeTaskPayload(data)!.dueDate).toBe('2025-12-31')
  })

  it('defaults dueDate to null', () => {
    const data = { task: { title: 'T' } }
    expect(normalizeTaskPayload(data)!.dueDate).toBeNull()
  })

  it('handles completed as boolean', () => {
    expect(normalizeTaskPayload({ task: { title: 'T', completed: true } })!.completed).toBe(true)
    expect(normalizeTaskPayload({ task: { title: 'T', completed: false } })!.completed).toBe(false)
    expect(normalizeTaskPayload({ task: { title: 'T' } })!.completed).toBe(false)
  })

  it('uses todoId as id fallback', () => {
    const data = { task: { todoId: 'td1', title: 'T' } }
    expect(normalizeTaskPayload(data)!.id).toBe('td1')
  })

  it('preserves executionConfig', () => {
    const config = { type: 'webhook', url: 'http://x.com' }
    const data = { task: { title: 'T', executionConfig: config } }
    expect(normalizeTaskPayload(data)!.executionConfig).toEqual(config)
  })

  it('preserves autoExecute as strict boolean', () => {
    expect(normalizeTaskPayload({ task: { title: 'T', autoExecute: true } })!.autoExecute).toBe(true)
    expect(normalizeTaskPayload({ task: { title: 'T', autoExecute: 'yes' } })!.autoExecute).toBe(false)
  })

  it('preserves executed fields', () => {
    const data = { task: { title: 'T', executed: true, executedAt: '2025-01-01', executionError: 'err' } }
    const result = normalizeTaskPayload(data)!
    expect(result.executed).toBe(true)
    expect(result.executedAt).toBe('2025-01-01')
    expect(result.executionError).toBe('err')
  })
})
