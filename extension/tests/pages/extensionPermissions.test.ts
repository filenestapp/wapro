import { describe, it, expect } from 'vitest'

type ExtensionPermissionSet = {
  pages: Record<string, boolean>
  operations: Record<string, boolean>
}

const defaultExtensionPages: Record<string, boolean> = {
  dashboard: true, contacts: true, 'bulk-message': true,
  'message-templates': true, 'media-library': true, 'call-logs': true,
  'stats-history': true, 'message-stats': true, 'knowledge-base': true,
  todolist: true, workflow: true, 'ai-analysis': true,
  credentials: true, plugins: true, settings: true,
}

const defaultExtensionOperations: Record<string, boolean> = {
  'contacts:sync': true, 'contacts:create': true, 'contacts:update': true, 'contacts:delete': true,
  'bulk-message:send': true, 'bulk-message:create': true,
  'message-templates:create': true, 'message-templates:update': true, 'message-templates:delete': true,
  'media-library:upload': true, 'media-library:delete': true,
  'call-logs:delete': true, 'analytics:export': true,
  'knowledge-base:create': true, 'knowledge-base:update': true, 'knowledge-base:delete': true,
  'todolist:create': true, 'todolist:update': true, 'todolist:delete': true,
  'workflow:create': true, 'workflow:update': true, 'workflow:delete': true,
  'ai-analysis:run': true, 'settings:update': true, 'credentials:update': true,
  'plugins:create': true, 'plugins:update': true, 'plugins:delete': true,
  smartReply: true, translate: true, screenshot: true, quickReply: true,
  contactSettings: true, email: true, messageFunctions: true,
}

const normalizeExtensionPermissions = (permissions?: Partial<ExtensionPermissionSet> | null): ExtensionPermissionSet => ({
  pages: { ...defaultExtensionPages, ...(permissions?.pages || {}) },
  operations: { ...defaultExtensionOperations, ...(permissions?.operations || {}) },
})

describe('defaultExtensionPages', () => {
  it('has expected page keys', () => {
    expect(Object.keys(defaultExtensionPages).length).toBeGreaterThan(10)
    expect(defaultExtensionPages['dashboard']).toBe(true)
    expect(defaultExtensionPages['contacts']).toBe(true)
    expect(defaultExtensionPages['bulk-message']).toBe(true)
    expect(defaultExtensionPages['settings']).toBe(true)
  })

  it('all defaults are true', () => {
    Object.values(defaultExtensionPages).forEach(val => {
      expect(val).toBe(true)
    })
  })
})

describe('defaultExtensionOperations', () => {
  it('has expected operation keys', () => {
    expect(defaultExtensionOperations['contacts:create']).toBe(true)
    expect(defaultExtensionOperations['bulk-message:send']).toBe(true)
    expect(defaultExtensionOperations['workflow:create']).toBe(true)
  })

  it('all defaults are true', () => {
    Object.values(defaultExtensionOperations).forEach(val => {
      expect(val).toBe(true)
    })
  })
})

describe('normalizeExtensionPermissions', () => {
  it('returns defaults for null', () => {
    const result = normalizeExtensionPermissions(null)
    expect(result.pages.dashboard).toBe(true)
    expect(result.operations['contacts:create']).toBe(true)
  })

  it('returns defaults for undefined', () => {
    const result = normalizeExtensionPermissions(undefined)
    expect(result.pages.dashboard).toBe(true)
  })

  it('returns defaults for empty object', () => {
    const result = normalizeExtensionPermissions({})
    expect(result.pages.dashboard).toBe(true)
  })

  it('overrides specific pages', () => {
    const result = normalizeExtensionPermissions({
      pages: { dashboard: false, contacts: false },
    })
    expect(result.pages.dashboard).toBe(false)
    expect(result.pages.contacts).toBe(false)
    expect(result.pages['bulk-message']).toBe(true)
  })

  it('overrides specific operations', () => {
    const result = normalizeExtensionPermissions({
      operations: { 'bulk-message:send': false },
    })
    expect(result.operations['bulk-message:send']).toBe(false)
    expect(result.operations['contacts:create']).toBe(true)
  })

  it('allows adding new page keys', () => {
    const result = normalizeExtensionPermissions({
      pages: { 'custom-page': true },
    })
    expect(result.pages['custom-page']).toBe(true)
  })

  it('merges both pages and operations', () => {
    const result = normalizeExtensionPermissions({
      pages: { dashboard: false },
      operations: { 'contacts:delete': false },
    })
    expect(result.pages.dashboard).toBe(false)
    expect(result.operations['contacts:delete']).toBe(false)
    expect(result.pages.contacts).toBe(true)
    expect(result.operations['contacts:create']).toBe(true)
  })

  it('preserves all default keys when partial override', () => {
    const result = normalizeExtensionPermissions({
      pages: { dashboard: false },
    })
    const pageKeys = Object.keys(result.pages)
    expect(pageKeys.length).toBe(Object.keys(defaultExtensionPages).length)
  })
})
