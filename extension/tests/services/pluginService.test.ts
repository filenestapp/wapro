import { describe, it, expect } from 'vitest'

const toCreatePayload = (data: Record<string, any>): Record<string, any> => ({
  name: data.name,
  icon: data.icon || 'Puzzle',
  webhookUrl: data.webhookUrl,
  credentialId: data.credentialId,
  scope: data.scope || 'all',
  position: data.position || 'right-of-name',
  enabled: data.enabled ?? true,
})

const toUpdatePayload = (data: Record<string, any>): Record<string, any> => {
  const payload: Record<string, any> = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.icon !== undefined) payload.icon = data.icon
  if (data.webhookUrl !== undefined) payload.webhookUrl = data.webhookUrl
  if (data.credentialId !== undefined) payload.credentialId = data.credentialId
  if (data.scope !== undefined) payload.scope = data.scope
  if (data.position !== undefined) payload.position = data.position
  if (data.enabled !== undefined) payload.enabled = data.enabled
  return payload
}

describe('toCreatePayload', () => {
  it('maps all fields from form data', () => {
    const data = {
      name: 'My Plugin',
      icon: 'Zap',
      webhookUrl: 'https://example.com/hook',
      credentialId: 'cred_1',
      scope: 'contacts',
      position: 'left',
      enabled: false,
    }
    const result = toCreatePayload(data)
    expect(result.name).toBe('My Plugin')
    expect(result.icon).toBe('Zap')
    expect(result.webhookUrl).toBe('https://example.com/hook')
    expect(result.credentialId).toBe('cred_1')
    expect(result.scope).toBe('contacts')
    expect(result.position).toBe('left')
    expect(result.enabled).toBe(false)
  })

  it('defaults icon to Puzzle', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '' })
    expect(result.icon).toBe('Puzzle')
  })

  it('defaults scope to all', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '' })
    expect(result.scope).toBe('all')
  })

  it('defaults position to right-of-name', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '' })
    expect(result.position).toBe('right-of-name')
  })

  it('defaults enabled to true', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '' })
    expect(result.enabled).toBe(true)
  })

  it('allows enabled false via nullish coalescing', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '', enabled: false })
    expect(result.enabled).toBe(false)
  })

  it('preserves explicit enabled true', () => {
    const result = toCreatePayload({ name: 'P', webhookUrl: '', credentialId: '', enabled: true })
    expect(result.enabled).toBe(true)
  })
})

describe('toUpdatePayload', () => {
  it('returns empty object for empty input', () => {
    expect(toUpdatePayload({})).toEqual({})
  })

  it('includes only defined fields', () => {
    const result = toUpdatePayload({ name: 'New Name', scope: 'admin' })
    expect(result.name).toBe('New Name')
    expect(result.scope).toBe('admin')
    expect(result.icon).toBeUndefined()
    expect(result.webhookUrl).toBeUndefined()
  })

  it('includes enabled when explicitly set to false', () => {
    const result = toUpdatePayload({ enabled: false })
    expect(result.enabled).toBe(false)
  })

  it('includes enabled when explicitly set to true', () => {
    const result = toUpdatePayload({ enabled: true })
    expect(result.enabled).toBe(true)
  })

  it('excludes fields set to undefined', () => {
    const result = toUpdatePayload({ name: undefined, scope: 'all' })
    expect(result.name).toBeUndefined()
    expect(result.scope).toBe('all')
  })

  it('includes all fields when all are defined', () => {
    const data = {
      name: 'n', icon: 'i', webhookUrl: 'u', credentialId: 'c',
      scope: 's', position: 'p', enabled: true,
    }
    const result = toUpdatePayload(data)
    expect(Object.keys(result)).toHaveLength(7)
  })
})
