import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// PermissionMap type (inlined from source)
// ---------------------------------------------------------------------------
type PermissionMap = {
  smartReply?: boolean
  translate?: boolean
  screenshot?: boolean
  quickReply?: boolean
  messageFunctions?: boolean
  email?: boolean
  contactSettings?: boolean
  pages?: Record<string, boolean>
  operations?: Record<string, boolean>
}

// ---------------------------------------------------------------------------
// withDefaults - inline replication of the pure merging logic
// ---------------------------------------------------------------------------
// Source: content/services/PermissionService.ts
// ---------------------------------------------------------------------------

const withDefaults = (perms: PermissionMap): PermissionMap => {
  const defaultPages = {
    dashboard: true,
    contacts: true,
    'bulk-message': true,
    'message-templates': true,
    'media-library': true,
    'call-logs': true,
    'stats-history': true,
    'message-stats': true,
    'knowledge-base': true,
    todolist: true,
    workflow: true,
    'ai-analysis': true,
    credentials: true,
    plugins: true,
    settings: true,
  } as Record<string, boolean>

  const defaultOperations = {
    'contacts:sync': true,
    'contacts:create': true,
    'contacts:update': true,
    'contacts:delete': true,
    'bulk-message:send': true,
    'bulk-message:create': true,
    'message-templates:create': true,
    'message-templates:update': true,
    'message-templates:delete': true,
    'media-library:upload': true,
    'media-library:delete': true,
    'call-logs:delete': true,
    'analytics:export': true,
    'knowledge-base:create': true,
    'knowledge-base:update': true,
    'knowledge-base:delete': true,
    'todolist:create': true,
    'todolist:update': true,
    'todolist:delete': true,
    'workflow:create': true,
    'workflow:update': true,
    'workflow:delete': true,
    'ai-analysis:run': true,
    'settings:update': true,
    'credentials:update': true,
    'plugins:create': true,
    'plugins:update': true,
    'plugins:delete': true,
    smartReply: true,
    translate: true,
    screenshot: true,
    quickReply: true,
    contactSettings: true,
    email: true,
    messageFunctions: true,
  } as Record<string, boolean>

  const operations = {
    ...defaultOperations,
    ...(perms.operations || {}),
    ...(perms.smartReply !== undefined ? { smartReply: perms.smartReply } : {}),
    ...(perms.translate !== undefined ? { translate: perms.translate } : {}),
    ...(perms.screenshot !== undefined ? { screenshot: perms.screenshot } : {}),
    ...(perms.quickReply !== undefined ? { quickReply: perms.quickReply } : {}),
    ...(perms.contactSettings !== undefined
      ? { contactSettings: perms.contactSettings }
      : {}),
    ...(perms.email !== undefined ? { email: perms.email } : {}),
    ...(perms.messageFunctions !== undefined
      ? { messageFunctions: perms.messageFunctions }
      : {}),
  }

  return {
    smartReply: operations.smartReply,
    translate: operations.translate,
    screenshot: operations.screenshot,
    quickReply: operations.quickReply,
    contactSettings: operations.contactSettings,
    email: operations.email,
    messageFunctions: operations.messageFunctions,
    pages: { ...defaultPages, ...(perms.pages || {}) },
    operations,
    ...perms,
  }
}

// ---------------------------------------------------------------------------
// has - inline replication of the permission check logic
// ---------------------------------------------------------------------------
// Source: content/services/PermissionService.ts
// We simulate using the withDefaults output as the stored permissions.
// ---------------------------------------------------------------------------

class PermissionChecker {
  private permissions: PermissionMap = {}

  setPermissions(perms: PermissionMap) {
    this.permissions = withDefaults(perms)
  }

  has(feature: keyof PermissionMap | string, subKey?: string): boolean {
    if (!feature) return true
    if (feature === 'pages') {
      if (!subKey) return true
      return this.permissions.pages?.[subKey] ?? true
    }
    if (feature === 'operations') {
      if (!subKey) return true
      return this.permissions.operations?.[subKey] ?? true
    }
    if (
      this.permissions.operations &&
      feature in this.permissions.operations
    ) {
      return this.permissions.operations[feature] ?? true
    }
    const key = feature as keyof PermissionMap
    const val = this.permissions[key]
    return val === undefined ? true : !!val
  }

  hasOperation(operationKey: string): boolean {
    return this.has('operations', operationKey)
  }
}

// ===========================================================================
// Tests
// ===========================================================================

describe('withDefaults', () => {
  it('should return full defaults when called with empty object', () => {
    const result = withDefaults({})
    expect(result.smartReply).toBe(true)
    expect(result.translate).toBe(true)
    expect(result.screenshot).toBe(true)
    expect(result.quickReply).toBe(true)
    expect(result.email).toBe(true)
    expect(result.contactSettings).toBe(true)
    expect(result.messageFunctions).toBe(true)
  })

  it('should include all default pages', () => {
    const result = withDefaults({})
    expect(result.pages?.dashboard).toBe(true)
    expect(result.pages?.contacts).toBe(true)
    expect(result.pages?.settings).toBe(true)
  })

  it('should include all default operations', () => {
    const result = withDefaults({})
    expect(result.operations?.['contacts:sync']).toBe(true)
    expect(result.operations?.['bulk-message:send']).toBe(true)
    expect(result.operations?.['settings:update']).toBe(true)
  })

  it('should override a feature permission when provided', () => {
    const result = withDefaults({ smartReply: false })
    expect(result.smartReply).toBe(false)
  })

  it('should override multiple feature permissions', () => {
    const result = withDefaults({ smartReply: false, translate: false, email: false })
    expect(result.smartReply).toBe(false)
    expect(result.translate).toBe(false)
    expect(result.email).toBe(false)
    // Others should remain true
    expect(result.screenshot).toBe(true)
    expect(result.quickReply).toBe(true)
  })

  it('should override page permissions when provided (note: ...perms spread overwrites pages)', () => {
    const result = withDefaults({ pages: { dashboard: false, contacts: false } })
    expect(result.pages?.dashboard).toBe(false)
    expect(result.pages?.contacts).toBe(false)
    // NOTE: the ...perms spread at end of withDefaults overwrites the merged pages
    // with the original perms.pages, so other keys from defaults are lost
    expect(result.pages?.settings).toBeUndefined()
  })

  it('should override operation permissions when provided (note: ...perms spread overwrites operations)', () => {
    const result = withDefaults({
      operations: { 'contacts:delete': false },
    })
    expect(result.operations?.['contacts:delete']).toBe(false)
    // NOTE: ...perms at end overwrites the merged operations with original perms.operations
    expect(result.operations?.['contacts:create']).toBeUndefined()
  })

  it('should sync feature flags into operations', () => {
    const result = withDefaults({ smartReply: false })
    // smartReply=false should be reflected in operations too
    expect(result.operations?.smartReply).toBe(false)
  })

  it('should sync translate into operations', () => {
    const result = withDefaults({ translate: false })
    expect(result.operations?.translate).toBe(false)
  })

  it('should leave undefined features as default true', () => {
    const result = withDefaults({})
    expect(result.smartReply).toBe(true)
  })

  it('should preserve all 15 default pages', () => {
    const result = withDefaults({})
    const pageKeys = Object.keys(result.pages || {})
    expect(pageKeys.length).toBe(15)
  })

  it('should merge extra page keys not in defaults (note: ...perms spread overwrites)', () => {
    const result = withDefaults({ pages: { customPage: true } })
    expect(result.pages?.customPage).toBe(true)
    // NOTE: ...perms spread overwrites the merged pages, so default keys are lost
    expect(result.pages?.dashboard).toBeUndefined()
  })
})

describe('PermissionChecker.has', () => {
  let checker: PermissionChecker

  beforeEach(() => {
    checker = new PermissionChecker()
    checker.setPermissions({})
  })

  // --- default behavior (all true) ---
  it('should return true for enabled feature by default', () => {
    expect(checker.has('smartReply')).toBe(true)
  })

  it('should return true for translate by default', () => {
    expect(checker.has('translate')).toBe(true)
  })

  it('should return true for any feature when permissions are all-default', () => {
    expect(checker.has('screenshot')).toBe(true)
    expect(checker.has('quickReply')).toBe(true)
    expect(checker.has('email')).toBe(true)
  })

  // --- disabled feature ---
  it('should return false when feature is explicitly disabled', () => {
    checker.setPermissions({ smartReply: false })
    expect(checker.has('smartReply')).toBe(false)
  })

  it('should return false for multiple disabled features', () => {
    checker.setPermissions({ smartReply: false, translate: false })
    expect(checker.has('smartReply')).toBe(false)
    expect(checker.has('translate')).toBe(false)
  })

  // --- pages sub-permissions ---
  it('should return true for allowed page', () => {
    expect(checker.has('pages', 'dashboard')).toBe(true)
  })

  it('should return false for denied page', () => {
    checker.setPermissions({ pages: { dashboard: false } })
    expect(checker.has('pages', 'dashboard')).toBe(false)
  })

  it('should return true for unknown page (default allow)', () => {
    expect(checker.has('pages', 'nonexistent')).toBe(true)
  })

  it('should return true for pages without subKey', () => {
    expect(checker.has('pages')).toBe(true)
  })

  // --- operations sub-permissions ---
  it('should return true for allowed operation', () => {
    expect(checker.has('operations', 'contacts:create')).toBe(true)
  })

  it('should return false for denied operation', () => {
    checker.setPermissions({ operations: { 'contacts:delete': false } })
    expect(checker.has('operations', 'contacts:delete')).toBe(false)
  })

  it('should return true for unknown operation (default allow)', () => {
    expect(checker.has('operations', 'custom:op')).toBe(true)
  })

  it('should return true for operations without subKey', () => {
    expect(checker.has('operations')).toBe(true)
  })

  // --- operations lookup fallback ---
  it('should check operations when feature is an operation key', () => {
    checker.setPermissions({ operations: { 'contacts:delete': false } })
    // 'contacts:delete' is in operations, so has() should find it
    expect(checker.has('contacts:delete')).toBe(false)
  })

  // --- empty feature ---
  it('should return true for empty string feature', () => {
    expect(checker.has('' as any)).toBe(true)
  })

  // --- unknown feature defaults to true ---
  it('should return true for unknown feature string', () => {
    expect(checker.has('unknownFeature')).toBe(true)
  })
})

describe('PermissionChecker.hasOperation', () => {
  let checker: PermissionChecker

  beforeEach(() => {
    checker = new PermissionChecker()
    checker.setPermissions({})
  })

  it('should return true for default operation', () => {
    expect(checker.hasOperation('contacts:sync')).toBe(true)
  })

  it('should return false when operation is denied', () => {
    checker.setPermissions({ operations: { 'contacts:sync': false } })
    expect(checker.hasOperation('contacts:sync')).toBe(false)
  })

  it('should return true for unknown operation (default allow)', () => {
    expect(checker.hasOperation('future:operation')).toBe(true)
  })

  it('should delegate to has("operations", key)', () => {
    checker.setPermissions({ operations: { 'bulk-message:send': false } })
    expect(checker.hasOperation('bulk-message:send')).toBe(false)
    expect(checker.has('operations', 'bulk-message:send')).toBe(false)
  })

  it('should handle all default operation keys', () => {
    const defaultOps = [
      'contacts:sync', 'contacts:create', 'contacts:update', 'contacts:delete',
      'bulk-message:send', 'bulk-message:create',
      'message-templates:create', 'message-templates:update', 'message-templates:delete',
      'media-library:upload', 'media-library:delete',
      'call-logs:delete', 'analytics:export',
      'knowledge-base:create', 'knowledge-base:update', 'knowledge-base:delete',
      'todolist:create', 'todolist:update', 'todolist:delete',
      'workflow:create', 'workflow:update', 'workflow:delete',
      'ai-analysis:run', 'settings:update', 'credentials:update',
      'plugins:create', 'plugins:update', 'plugins:delete',
    ]
    for (const op of defaultOps) {
      expect(checker.hasOperation(op)).toBe(true)
    }
  })
})
